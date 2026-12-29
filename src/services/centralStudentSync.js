const source = require('../config/centralDatabase');
const db = require('../config/database');
const NotionStudent = require('../models/NotionStudent');
const { TARGET_CONTRACT_PLANS } = require('../config/contractPlans');
const {CentralSyncError,classify} = require('../utils/centralSyncError');
let active;
const syncStatus = {running:false,startedAt:null,lastError:null};
const numberKey = value => String(value || '').trim().toLowerCase();
const normalizedPage = value => {
  const id = numberKey(value);
  return id.startsWith('central:') ? id : id.replace(/-/g, '');
};
function normalizeStartDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const match = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:Z|([+-])(\d{2})(?::?(\d{2}))?)?)?$/.exec(text);
  if (!match) throw new CentralSyncError('INVALID_DATE','student_mapping');
  if (match[5] !== undefined && (Number(match[5]) > 23 || Number(match[6]) > 59
      || Number(match[7] || 0) > 59 || Number(match[9] || 0) > 14
      || Number(match[10] || 0) > 59 || (Number(match[9]) === 14 && Number(match[10] || 0) !== 0)))
    throw new CentralSyncError('INVALID_DATE','student_mapping');
  // A lesson start date is a calendar date, not an instant: do not shift it through UTC.
  const result = `${match[1]}-${match[3].padStart(2,'0')}-${match[4].padStart(2,'0')}`;
  const date = new Date(result);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== result)
    throw new CentralSyncError('INVALID_DATE','student_mapping');
  return result;
}
function dateDiagnostics(rows) {
  const formats = {};
  for (const row of rows) {
    try { normalizeStartDate(row.lesson_start_date); continue; } catch (error) {
      if (error.code !== 'INVALID_DATE') throw error;
    }
    const value = String(row.lesson_start_date ?? '').trim();
    const format = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.test(value) ? 'INVALID_CALENDAR_DATE'
      : /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value) ? 'DATE_WITH_TIME'
      : /^\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2}/.test(value) ? 'SLASH_DATE_WITH_TIME'
      : /^\d{4}年\d{1,2}月\d{1,2}日$/.test(value) ? 'JAPANESE_DATE'
      : /^\d{4}[-/]\d{1,2}$/.test(value) ? 'YEAR_MONTH_ONLY'
      : /^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(value) ? 'DAY_OR_MONTH_FIRST'
      : /^-?infinity$/i.test(value) ? 'INFINITY' : 'OTHER';
    formats[format] = (formats[format] || 0) + 1;
  }
  return formats;
}

function studentIndex(existing) {
  const pages = new Map(), numbers = new Map();
  function add(index,key,row) {
    if (!key) return;
    if (!index.has(key)) index.set(key,[]);
    index.get(key).push(row);
  }
  for (const row of existing) {
    add(pages,normalizedPage(row.notion_page_id),row);
    add(numbers,numberKey(row.student_number),row);
  }
  return row => {
    const notionMatches = pages.get(normalizedPage(row.notion_page_id)) || [];
    const numberMatches = numbers.get(numberKey(row.student_id)) || [];
    return {notionMatches,numberMatches,matches:[...new Set([...notionMatches,...numberMatches])]};
  };
}
function identityDiagnostics(rows, existing) {
  const findMatches = studentIndex(existing);
  const types = {};
  let affectedStudents = 0;
  for (const row of rows) {
    if (!String(row.student_id || '').trim() || !row.name) continue;
    const {notionMatches,numberMatches,matches} = findMatches(row);
    if (matches.length <= 1) continue;
    affectedStudents++;
    const categories = [];
    if (notionMatches.length > 1) categories.push('NOTION_ID_DUPLICATE');
    if (numberMatches.length > 1) categories.push('STUDENT_NUMBER_DUPLICATE');
    if (notionMatches.length === 1 && numberMatches.length === 1 && notionMatches[0] !== numberMatches[0])
      categories.push('NOTION_NUMBER_CONFLICT');
    if (!categories.length) categories.push('MULTIPLE_MATCHES');
    for (const category of categories) types[category] = (types[category] || 0) + 1;
  }
  return {affectedStudents,types};
}
function partitionStudents(rows, existing) {
  // Claim both source and resolved identities before writing anything. Row order must not select a winner.
  const findMatches = studentIndex(existing);
  const owners = new Map(), held = new Set();
  const candidates = rows.map((row,index) => {
    const number = String(row.student_id || '').trim();
    if (!number || !row.name) throw new CentralSyncError('INVALID_STUDENT','student_mapping');
    normalizeStartDate(row.lesson_start_date);
    const {matches} = findMatches(row);
    if (matches.length > 1) held.add(index);
    const keys = new Set(['number:'+numberKey(number)]);
    if (row.notion_page_id) keys.add('page:'+normalizedPage(row.notion_page_id));
    if (!matches.length && !row.notion_page_id) keys.add('page:'+normalizedPage('central:'+number));
    for (const match of matches) {
      keys.add('page:'+normalizedPage(match.notion_page_id));
      if (match.student_number) keys.add('number:'+numberKey(match.student_number));
    }
    for (const key of keys) {
      if (owners.has(key)) {
        held.add(owners.get(key));
        held.add(index);
      } else owners.set(key,index);
    }
    return {row,number,matches};
  });
  const ready = [], heldNumbers = [], heldPages = new Set(), protectedNumbers = new Set();
  let heldTargets = 0;
  candidates.forEach(({row,number,matches},index) => {
    if (!held.has(index)) { ready.push(row); return; }
    heldNumbers.push(number);
    if (TARGET_CONTRACT_PLANS.includes(row.contract_plan)) heldTargets++;
    protectedNumbers.add(numberKey(number));
    for (const match of matches) {
      heldPages.add(match.notion_page_id);
      if (match.student_number) protectedNumbers.add(numberKey(match.student_number));
    }
  });
  return {entries:mapStudents(ready,existing),heldNumbers,heldPages:[...heldPages],protectedNumbers,heldTargets};
}

// Curated mapping is the only place to add future source fields. Never copy payment or credentials.
function mapStudents(rows, existing) {
  const findMatches = studentIndex(existing);
  const seen = new Set(), pages = new Set();
  return rows.map(row => {
    const number = String(row.student_id || '').trim();
    if (!number || seen.has(number.toLowerCase()) || !row.name) throw new CentralSyncError('INVALID_STUDENT','student_mapping');
    seen.add(number.toLowerCase());
    const {matches} = findMatches(row);
    if (matches.length > 1) throw new CentralSyncError('AMBIGUOUS_STUDENT','student_mapping');
    const notionPageId = matches[0]?.notion_page_id || row.notion_page_id || `central:${number}`;
    const pageKey = normalizedPage(notionPageId);
    if (pages.has(pageKey)) throw new CentralSyncError('DUPLICATE_PAGE','student_mapping');
    pages.add(pageKey);
    const lessonStartMonth = normalizeStartDate(row.lesson_start_date);
    return { notionPageId, studentName:row.name, studentNumber:number, loginId:number,
      nameFurigana:matches[0]?.name_furigana || null, notionUrl:row.notion_url || null,
      status:row.status || null, contractPlan:row.contract_plan || null, lessonStartMonth,
      xUsername:row.x_account_id?.trim().replace(/^@/,'') || null, youtubeChannelId:row.youtube_channel_id?.trim() || null,
      rawData:{source:'central',studentId:number,homeroomTutor:row.homeroom_tutor || null,textType:row.text_type || null} };
  });
}

// Apply only an explicitly reviewed pair. All other collisions still go through partitionStudents.
async function reviewedSnapshot(snapshot, pair = process.env.CENTRAL_REVIEWED_RENUMBER) {
  if (!pair) return snapshot;
  const [oldId,newId,extra] = pair.split(':');
  const {students,reservations} = snapshot;
  const aliases = students.filter(s=>s.student_id===oldId);
  if (!aliases.length) return snapshot;
  const targets = students.filter(s=>s.student_id===newId);
  const page = normalizedPage(aliases[0].notion_page_id);
  if (extra!==undefined || !newId || oldId===newId || aliases.length!==1 || targets.length!==1 ||
      !page || normalizedPage(targets[0].notion_page_id)!==page || aliases[0].name!==targets[0].name ||
      students.filter(s=>normalizedPage(s.notion_page_id)===page).length!==2) return snapshot;
  const account = await db.query(`SELECT n.student_number, n.notion_page_id, u.username, n.login_id
    FROM notion_students n JOIN student_profiles sp ON sp.notion_page_id=n.notion_page_id
    JOIN users u ON u.id=sp.user_id AND u.role='生徒'
    WHERE n.student_number IN ($1,$2) AND NOT n.login_id_overridden
      AND NOT EXISTS (SELECT 1 FROM users x WHERE x.id<>u.id
        AND (lower(x.username)=lower($2) OR lower(x.email)=lower($2)))`,[oldId,newId]);
  const row = account.rows[0];
  if (account.rows.length!==1 || normalizedPage(row.notion_page_id)!==page ||
      row.login_id!==row.student_number || row.username!==row.student_number) return snapshot;
  return {...snapshot, students:students.filter(s=>s.student_id!==oldId),
    reservations:reservations.filter(r=>r.student_id!==oldId)};
}

async function run() {
  let stage='source_snapshot';
  syncStatus.running=true;syncStatus.startedAt=new Date().toISOString();syncStatus.lastError=null;
  console.info('Central student sync started');
  try {
    const {students,tutors,reservations} = await reviewedSnapshot(await source.snapshot());
    // Empty/invalid snapshot is not a deletion instruction; preserve the previous cache.
    if (!students.length) throw new CentralSyncError('EMPTY_STUDENTS','source_validation');
    const invalidDateFormats = dateDiagnostics(students);
    if (Object.keys(invalidDateFormats).length) {
      console.warn('Central student start date diagnostics', {formats:invalidDateFormats});
      throw new CentralSyncError('INVALID_DATE','student_mapping');
    }
    const events = new Set();
    for (const reservation of reservations) {
      if (!reservation.calendar_event_id || !reservation.student_id || !reservation.lesson_date || events.has(reservation.calendar_event_id)) throw new CentralSyncError('INVALID_RESERVATION','source_validation');
      events.add(reservation.calendar_event_id);
    }
    stage='local_students_read';
    const existing = (await db.query('SELECT notion_page_id,student_number,name_furigana FROM notion_students')).rows;
    const identityConflicts = identityDiagnostics(students,existing);
    if (identityConflicts.affectedStudents) console.warn('Central student identity diagnostics',identityConflicts);
    const {entries,heldNumbers,heldPages,protectedNumbers,heldTargets} = partitionStudents(students,existing);
    const heldKeys = [...protectedNumbers];
    const updatedReservations = reservations.filter(row=>!protectedNumbers.has(numberKey(row.student_id)));
    stage='student_accounts_save';
    const summary = await NotionStudent.upsertMany(entries, { targetPlansOnly:true, allowNameMatch:false });
    stage='account_recheck';
    const pageIds = entries.map(e=>e.notionPageId);
    const gaps = await NotionStudent.missingAccounts(pageIds);
    for (const row of gaps) {
      const result = await NotionStudent.provisionAccount({
        notionPageId:row.notion_page_id, loginId:row.login_id, studentName:row.student_name, allowNameMatch:false
      });
      if (result.status === 'created') summary.accountsCreated++;
      if (result.status === 'linked') summary.accountsLinked++;
      if (result.status !== 'skipped') summary.accountsSkipped--;
    }
    const missingAccounts = gaps.length ? (await NotionStudent.missingAccounts(pageIds)).length : 0;
    stage='local_cache_connect';
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      stage='student_cache_save';
      const payload = entries.map(entry => ({student_id:entry.studentNumber,notion_page_id:entry.notionPageId,
        tutor_name:entry.rawData.homeroomTutor}));
      await client.query('DELETE FROM central_students WHERE NOT (student_id=ANY($1::text[])) AND NOT (LOWER(TRIM(student_id))=ANY($2::text[]))',[entries.map(e=>e.studentNumber),heldKeys]);
      await client.query(`INSERT INTO central_students (student_id,notion_page_id,tutor_name,synced_at)
        SELECT student_id,notion_page_id,tutor_name,CURRENT_TIMESTAMP FROM jsonb_to_recordset($1::jsonb)
        AS x(student_id text,notion_page_id text,tutor_name text)
        ON CONFLICT(student_id) DO UPDATE SET notion_page_id=EXCLUDED.notion_page_id,tutor_name=EXCLUDED.tutor_name,synced_at=CURRENT_TIMESTAMP`,[JSON.stringify(payload)]);
      stage='tutor_assignment';
      const staff = (await client.query("SELECT id,email FROM users WHERE role IN ('クルー','管理者','セールス')")).rows;
      const assignments = entries.map(entry => {
        const name=entry.rawData.homeroomTutor;
        const emails = new Set(tutors.filter(t=> name && [t.notion_name,t.name,t.tutor_name].includes(name)).map(t=>t.email?.toLowerCase()).filter(Boolean));
        const matched=staff.filter(user=>emails.has(user.email.toLowerCase()));
        return {notion_page_id:entry.notionPageId,tutor_id:matched.length === 1 ? matched[0].id : null};
      });
      await client.query(`UPDATE student_profiles sp SET assigned_tutor_id=x.tutor_id
        FROM jsonb_to_recordset($1::jsonb) AS x(notion_page_id text,tutor_id integer)
        WHERE sp.notion_page_id=x.notion_page_id`,[JSON.stringify(assignments)]);
      await client.query(`UPDATE notion_students SET status='同期対象外'
        WHERE NOT (notion_page_id=ANY($1::text[])) AND COALESCE(raw_data->>'source','')<>'notion_pending'`,[entries.map(e=>e.notionPageId).concat(heldPages)]);
      // Reservation cache replacement is atomic. No operation touches source lessons or portal lesson_schedules.
      stage='reservation_cache_save';
      await client.query('DELETE FROM central_reservations WHERE NOT (LOWER(TRIM(student_id))=ANY($1::text[]))',[heldKeys]);
      for (let start=0;start<updatedReservations.length;start+=200) {
        await client.query(`INSERT INTO central_reservations(event_id,student_id,tutor_name,lesson_date,lesson_time,title)
          SELECT calendar_event_id,student_id,tutor_name,lesson_date,lesson_time,title FROM jsonb_to_recordset($1::jsonb)
          AS x(calendar_event_id text,student_id text,tutor_name text,lesson_date text,lesson_time text,title text)
          ON CONFLICT(event_id) DO NOTHING`,
        [JSON.stringify(updatedReservations.slice(start,start+200))]);
      }
      stage='sync_state_save';
      await client.query(`INSERT INTO central_sync_state(id,last_success,student_count,reservation_count,held_count,held_targets)
        VALUES(1,CURRENT_TIMESTAMP,$1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET last_success=CURRENT_TIMESTAMP,
        student_count=EXCLUDED.student_count,reservation_count=EXCLUDED.reservation_count,
        held_count=EXCLUDED.held_count,held_targets=EXCLUDED.held_targets`,
        [students.length,reservations.length,heldNumbers.length,heldTargets]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK').catch(()=>{});throw classify(error,stage); }
    finally {client.release();}
    const result={synced:summary.upserted,...summary,reservations:updatedReservations.length,heldStudents:heldNumbers.length,heldTargets,missingAccounts};
    console.info('Central student sync completed',JSON.stringify(result));
    return {...result,timestamp:new Date()};
  } catch (error) {
    const safe=classify(error,stage);
    syncStatus.lastError={code:safe.code,stage:safe.stage,message:safe.message,at:new Date().toISOString()};
    console.error('Central student sync failed', syncStatus.lastError);
    throw safe;
  } finally {syncStatus.running=false;}
}
function synchronize() {
  if (!source.enabled()) return Promise.reject(new Error('中央管理DB連携は無効です'));
  if (!active) active=require('../utils/studentSyncQueue')(run).finally(()=>{active=null;});
  return active;
}
module.exports = {synchronize,mapStudents,partitionStudents,dateDiagnostics,identityDiagnostics,getStatus:()=>({...syncStatus,lastError:syncStatus.lastError ? {...syncStatus.lastError} : null})};
