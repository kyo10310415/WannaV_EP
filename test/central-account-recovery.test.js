const test = require('node:test');
const assert = require('node:assert/strict');
const service = require('../src/services/centralStudentSync');
const source = require('../src/config/centralDatabase');
const db = require('../src/config/database');
const Notion = require('../src/models/NotionStudent');
const StudentProfile = require('../src/models/StudentProfile');
const User = require('../src/models/User');
const student = (student_id, notion_page_id) => ({
  student_id, notion_page_id, name:'同姓同名', contract_plan:'スタンダードプラン', status:'アクティブ'
});

test('同一ページを指す中央生徒を順序や表記によらず全員保留し、既存候補も保護する', () => {
  const rows = [student('A','page-a'),student('B','PAGEA'),student('C','page-c'),student('D',null)];
  const existing = [{student_number:'C', notion_page_id:'page-a'}];
  for (const data of [rows, [...rows].reverse()]) {
    const result = service.partitionStudents(data,existing);
    assert.deepEqual(result.heldNumbers.sort(),['A','B','C']);
    assert.deepEqual(result.heldPages,['page-a']);
    assert.deepEqual(result.entries.map(e=>e.studentNumber),['D']);
  }
  const sameNumber = service.partitionStudents([student('X','1'),student(' x ','2'),student('Y','3')],[]);
  assert.deepEqual(sameNumber.entries.map(e=>e.studentNumber),['Y']);
  assert.equal(sameNumber.heldTargets,2);
});

test('重複ページを保留し手動IDを再利用、未作成を再試行。保留解除・競合・件数・再実行を検証',
  {skip:!process.env.PGLITE_TEST_MODULE}, async t => {
    const {PGlite} = require(process.env.PGLITE_TEST_MODULE);
    const pg = new PGlite();
    const enabled = process.env.CENTRAL_STUDENT_SYNC_ENABLED;
    process.env.CENTRAL_STUDENT_SYNC_ENABLED='true';
    t.after(async () => {
      if (enabled === undefined) delete process.env.CENTRAL_STUDENT_SYNC_ENABLED;
      else process.env.CENTRAL_STUDENT_SYNC_ENABLED=enabled;
      await pg.close();
    });
    t.mock.method(db,'query',(sql,params)=>pg.query(sql,params));
    t.mock.method(db.pool,'connect',async()=>({query:db.query,release(){}}));
    await require('../src/models/schema').createTables();
    const create = (name,role) => User.create(name,crypto.randomUUID(),'同姓同名',role);
    const manual = await create('MANUAL','生徒');
    await create('STAFF','管理者');
    const rows = [student('OLD','page-one')];
    const reservations = [{calendar_event_id:'old',student_id:'OLD',lesson_date:'2026-12-21'}];
    t.mock.method(source,'snapshot',async()=>({students:rows,reservations,tutors:[]}));
    await service.synchronize();
    const original = (await db.query("SELECT * FROM notion_students WHERE student_number='OLD'")).rows;
    rows[0].status='休会';
    rows.push(student('DUP','PAGEONE'),student('MANUAL','p2'),student('NEW','p3'),student('STAFF','p4'),
      {...student('OUT','p5'),contract_plan:'在籍プラン'});
    reservations[0].calendar_event_id='replacement';
    const provision = Notion.provisionAccount;
    let attempts = 0;
    t.mock.method(Notion,'provisionAccount',async args=>{
      if (args.loginId==='NEW' && ++attempts===1) return {status:'skipped',reason:'provision_error'};
      return provision.call(Notion,args);
    });
    const result = await service.synchronize();
    assert.equal(attempts,2);
    assert.equal(result.heldStudents,2);
    assert.equal(result.accountsLinked,1);
    assert.equal(result.accountsCreated,1);
    assert.equal(result.missingAccounts,1);
    assert.deepEqual((await Notion.missingAccounts()).map(x=>x.login_id),['STAFF']);
    assert.equal((await db.query("SELECT user_id FROM student_profiles WHERE notion_page_id='p2'")).rows[0].user_id,manual.id);
    assert.deepEqual((await db.query("SELECT * FROM notion_students WHERE student_number='OLD'")).rows,original);
    assert.deepEqual((await db.query('SELECT event_id FROM central_reservations')).rows,[{event_id:'old'}]);
    assert.deepEqual((await db.query('SELECT held_count,held_targets FROM central_sync_state')).rows,[{held_count:2,held_targets:2}]);
    assert.equal((await db.query("SELECT count(*)::int n FROM users WHERE username IN ('OUT','DUP')")).rows[0].n,0);
    rows[1].notion_page_id='page-two';
    rows[4].contract_plan='在籍プラン';
    const recovered = await service.synchronize();
    assert.equal(recovered.heldStudents,0);
    assert.equal(recovered.missingAccounts,0);
    assert.equal(recovered.accountsCreated,1);
    assert.equal((await service.synchronize()).accountsCreated,0);
    assert.deepEqual(await Notion.missingAccounts(),[]);
    assert.equal((await db.query("SELECT count(*)::int n FROM users WHERE role='生徒'")).rows[0].n,4);
  });

test('生徒管理は自動作成対象外でも作成済みの生徒だけを検索・集計できる',
  {skip:!process.env.PGLITE_TEST_MODULE}, async t => {
    const {PGlite} = require(process.env.PGLITE_TEST_MODULE);
    const pg = new PGlite();
    t.after(() => pg.close());
    t.mock.method(db,'query',(sql,params)=>pg.query(sql,params));
    t.mock.method(db.pool,'connect',async()=>({query:db.query,release(){}}));
    await require('../src/models/schema').createTables();
    await Notion.upsertMany([
      ['EXISTING','在籍プラン'], ['HIDDEN','在籍プラン'], ['NO-PLAN',null], ['AUTO','生徒プラン']
    ].map(([id,contractPlan])=>({
      studentNumber:id, notionPageId:id, loginId:id, studentName:id, contractPlan, status:'アクティブ'
    })), {targetPlansOnly:true, allowNameMatch:false});
    assert.deepEqual((await db.query('SELECT username FROM users')).rows,[{username:'AUTO'}]);
    for (const id of ['EXISTING','NO-PLAN']) {
      const user = await User.create('login-'+id,crypto.randomUUID(),id,'生徒');
      await db.query('INSERT INTO student_profiles(user_id,notion_page_id) VALUES($1,$2)',[user.id,id]);
    }
    const page = await StudentProfile.getDirectoryPage({search:'existing'});
    assert.equal(page.pagination.total,1);
    assert.equal(page.students[0].student_number,'EXISTING');
    assert.equal(page.students[0].contract_plan,'在籍プラン');
    assert.equal(page.students[0].has_account,true);
    assert.equal((await StudentProfile.getDirectoryPage({search:'HIDDEN'})).pagination.total,0);
    assert.equal((await StudentProfile.getDirectoryPage({search:'NO-PLAN'})).pagination.total,1);
    assert.equal((await StudentProfile.getDirectoryPage({tutorId:999})).pagination.total,0);
    const summary = await StudentProfile.getDirectorySummary();
    assert.equal(summary.total,3);
    assert.equal(summary.plan_counts['在籍プラン'],1);
    assert.equal((await StudentProfile.getDirectoryOptions({contractPlan:'在籍プラン'})).length,1);
    await db.query("UPDATE student_profiles SET notion_page_id='missing' WHERE notion_page_id='NO-PLAN'");
    const fallback = await StudentProfile.getDirectoryPage({search:'login-NO-PLAN'});
    assert.equal(fallback.pagination.total,1);
    assert.equal(fallback.students[0].record_source,'account');
  });
