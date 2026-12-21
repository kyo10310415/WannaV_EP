// Optional isolated PostgreSQL (PGlite) verification. Never connects to production.
// PGLITE_TEST_MODULE points to an externally installed @electric-sql/pglite.
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/config/database');
const AppUsage = require('../src/models/AppUsage');
const Progress = require('../src/models/Progress');
const StudentPayment = require('../src/models/StudentPayment');
const CharacterSelection = require('../src/models/CharacterSelection');
const ImportantMessage = require('../src/models/ImportantMessage');
const { LearningAnalytics } = require('../src/models/LearningAnalytics');
const { createTables } = require('../src/models/schema');
const sheet = require('../src/utils/paymentSheet');

test('isolated PostgreSQL migration, visits, learning, payment and authorization', {
  skip: !process.env.PGLITE_TEST_MODULE
}, async t => {
  const { PGlite } = require(process.env.PGLITE_TEST_MODULE);
  const pg = new PGlite();
  const originalQuery = db.query;
  const originalConnect = db.pool.connect;
  const oldEnv = { ...process.env };
  let now = null;
  const query = (sql, params) => pg.query(now ? sql.replaceAll('statement_timestamp()', "TIMESTAMPTZ '" + now + "'") : sql, params);
  db.query = query;
  db.pool.connect = async () => ({ query, release() {} });
  process.env.PORTAL_SESSION_INACTIVITY_MINUTES = '60';
  process.env.GOOGLE_PAYMENT_SPREADSHEET_ID = 'test-only';
  process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'true';
  try {
    await t.test('冪等マイグレーションを2回適用', async () => {
      await createTables();
      await createTables();
    });
    await query(`INSERT INTO users(id,email,password,name,username,role,password_changed_at)
      VALUES (1,'student@test','x','生徒','LOGIN-OVERRIDE','生徒',NOW()),
      (2,'staff@test','x','管理','staff','管理者',NOW()),
      (3,'missing@test','x','未紐付け','ST-03','生徒',NOW())`);
    await query(`INSERT INTO student_profiles(user_id,status,contract_plan)
      VALUES (1,'アクティブ','エントリープラン'), (3,'レッスン準備中','生徒プラン')`);
    await t.test('重要メッセージの期間・利用者別抑制・日本時間の日付境界・更新版', async () => {
      await query('BEGIN');
      const originalQuery = db.query;
      try {
        const first = await ImportantMessage.save({
          body: 'メンテナンス予告', url: 'https://example.test/info',
          startsAt: new Date('2026-09-30T00:00:00Z'), endsAt: new Date('2026-10-03T00:00:00Z')
        });
        assert.equal(first.revision, 1);
        db.query = (sql, params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-09-29T14:50:00Z'"), params);
        assert.equal(await ImportantMessage.getVisibleFor(1), null);
        db.query = (sql, params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-09-30T14:50:00Z'"), params);
        assert.equal((await ImportantMessage.getVisibleFor(1)).body, 'メンテナンス予告');
        assert.equal(await ImportantMessage.dismissToday(1, 1), true);
        assert.equal(await ImportantMessage.dismissToday(1, 1), true);
        assert.equal(await ImportantMessage.getVisibleFor(1), null);
        assert.ok(await ImportantMessage.getVisibleFor(3));
        db.query = (sql, params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-09-30T15:10:00Z'"), params);
        assert.ok(await ImportantMessage.getVisibleFor(1)); // 00:10 JST next day.
        assert.equal(await ImportantMessage.dismissToday(1, 1), true);
        const updated = await ImportantMessage.save({
          body: '更新した予告', url: null,
          startsAt: new Date('2026-09-30T00:00:00Z'), endsAt: new Date('2026-10-03T00:00:00Z')
        });
        assert.equal(updated.revision, 2);
        assert.equal((await ImportantMessage.getVisibleFor(1)).body, '更新した予告');
        assert.equal(await ImportantMessage.dismissToday(1, 1), false); // Old version cannot hide update.
        db.query = (sql, params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-10-03T00:00:00Z'"), params);
        assert.equal(await ImportantMessage.getVisibleFor(1), null);
        await ImportantMessage.remove();
        assert.equal(await ImportantMessage.getCurrent(), null);
      } finally { db.query = originalQuery; await query('ROLLBACK'); }
    });
    await t.test('重要メッセージ設定は管理者のみ、表示・当日抑制は認証利用者ごと', async () => {
      const express = require('express');
      const jwt = require('jsonwebtoken');
      const app = express();
      app.use(express.json());
      app.use('/api/admin', require('../src/routes/admin'));
      app.use('/api/portal', require('../src/routes/portal'));
      const priorSecret = process.env.JWT_SECRET;
      const priorFlag = process.env.PAYMENT_ACCESS_CONTROL_ENABLED;
      process.env.JWT_SECRET = 'isolated-message-test-secret';
      process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'false';
      const admin = jwt.sign({ id: 2, role: '管理者' }, process.env.JWT_SECRET);
      const student = jwt.sign({ id: 1, role: '生徒' }, process.env.JWT_SECRET);
      const other = jwt.sign({ id: 3, role: '生徒' }, process.env.JWT_SECRET);
      const server = app.listen(0, '127.0.0.1');
      await new Promise(resolve => server.once('listening', resolve));
      const base = 'http://127.0.0.1:' + server.address().port;
      const call = (route, token, method = 'GET', body) => fetch(base + route, {
        method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      try {
        const now = Date.now();
        const local = date => new Date(date + 9 * 3600000).toISOString().slice(0, 16);
        const settings = { body: 'メンテナンス予定', url: 'https://example.test/info',
          startsAt: local(now - 3600000), endsAt: local(now + 3600000) };
        assert.equal((await call('/api/admin/important-message', student)).status, 403);
        assert.equal((await call('/api/admin/important-message', student, 'PUT', settings)).status, 403);
        assert.equal((await call('/api/admin/important-message', admin, 'PUT',
          { ...settings, url: 'javascript:alert(1)' })).status, 400);
        assert.equal((await call('/api/admin/important-message', admin, 'PUT',
          { ...settings, startsAt: '2026-02-30T12:00' })).status, 400);
        const saved = await call('/api/admin/important-message', admin, 'PUT', settings);
        assert.equal(saved.status, 200);
        assert.equal((await saved.json()).message.body, 'メンテナンス予定');
        const visible = await call('/api/portal/important-message', student);
        assert.equal(visible.headers.get('cache-control'), 'no-store');
        assert.equal((await visible.json()).message.body, 'メンテナンス予定');
        assert.equal((await call('/api/portal/important-message/dismiss', student, 'POST', { revision: 1 })).status, 200);
        assert.equal((await (await call('/api/portal/important-message', student)).json()).message, null);
        assert.ok((await (await call('/api/portal/important-message', other)).json()).message);
        assert.equal((await call('/api/admin/important-message', admin, 'DELETE')).status, 200);
        assert.equal((await (await call('/api/portal/important-message', other)).json()).message, null);
      } finally {
        await new Promise(resolve => server.close(resolve));
        if (priorSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = priorSecret;
        process.env.PAYMENT_ACCESS_CONTROL_ENABLED = priorFlag;
      }
    });
    await t.test('2026年9月以前の生徒は選択不可、10月以降・開始日未設定は従来通り', async () => {
      await query('BEGIN');
      try {
        await query("UPDATE student_profiles SET lesson_start_date='2026-09-30' WHERE user_id=1");
        assert.equal(await CharacterSelection.canStudentSelect(1), false);
        await query("UPDATE student_profiles SET lesson_start_date='2026-10-01' WHERE user_id=1");
        assert.equal(await CharacterSelection.canStudentSelect(1), true);
        await query("INSERT INTO notion_students(notion_page_id,lesson_start_month) VALUES('character-cutoff','2026-09-01')");
        await query("UPDATE student_profiles SET notion_page_id='character-cutoff' WHERE user_id=1");
        assert.equal(await CharacterSelection.canStudentSelect(1), true); // Concrete start date takes priority.
        await query('UPDATE student_profiles SET lesson_start_date=NULL WHERE user_id=1');
        assert.equal(await CharacterSelection.canStudentSelect(1), false); // Notion month fallback.
        await query('UPDATE student_profiles SET notion_page_id=NULL WHERE user_id=1');
        assert.equal(await CharacterSelection.canStudentSelect(1), true);

        await query("UPDATE student_profiles SET lesson_start_date='2026-09-30' WHERE user_id=1");
        const express = require('express');
        const jwt = require('jsonwebtoken');
        const app = express();
        app.use(express.json());
        app.use('/api/characters', require('../src/routes/characters'));
        const previousSecret = process.env.JWT_SECRET;
        const previousFlag = process.env.PAYMENT_ACCESS_CONTROL_ENABLED;
        process.env.JWT_SECRET = 'isolated-character-cutoff-key';
        process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'false';
        const token = jwt.sign({ id: 1, role: '生徒' }, process.env.JWT_SECRET);
        const server = app.listen(0, '127.0.0.1');
        await new Promise(resolve => server.once('listening', resolve));
        const base = 'http://127.0.0.1:' + server.address().port + '/api/characters';
        const headers = { Authorization: 'Bearer ' + token };
        try {
          const own = await fetch(base + '/me', { headers });
          assert.equal(own.status, 200);
          assert.equal((await own.json()).canSelect, false);
          assert.equal((await fetch(base + '/available', { headers })).status, 403);
          assert.equal((await fetch(base + '/select', {
            method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileId: 'unavailable-file' })
          })).status, 403);
        } finally {
          await new Promise(resolve => server.close(resolve));
          if (previousSecret === undefined) delete process.env.JWT_SECRET;
          else process.env.JWT_SECRET = previousSecret;
          process.env.PAYMENT_ACCESS_CONTROL_ENABLED = previousFlag;
        }
      } finally { await query('ROLLBACK'); }
    });
    await t.test('廃止データを削除し、共通プロフィール・他機能のログを保持する', async () => {
      await pg.exec(`CREATE TABLE handover_info(id INTEGER); INSERT INTO handover_info VALUES(1);
        CREATE TABLE extension_reviews(id INTEGER); INSERT INTO extension_reviews VALUES(1);
        ALTER TABLE student_profiles ADD COLUMN handover_completed BOOLEAN;
        ALTER TABLE student_profiles ADD COLUMN handover_completed_at TIMESTAMP;
        UPDATE student_profiles SET lesson_start_date='2026-09-20' WHERE user_id=1;
        INSERT INTO activity_logs(action) VALUES('handover_upsert'),('extension_review_start'),('keep_test');`);
      await createTables();
      await createTables();
      assert.equal((await query("SELECT to_regclass('handover_info') AS table_name")).rows[0].table_name, null);
      assert.equal((await query("SELECT to_regclass('extension_reviews') AS table_name")).rows[0].table_name, null);
      assert.deepEqual((await query('SELECT action FROM activity_logs')).rows.map(r => r.action), ['keep_test']);
      assert.equal((await query('SELECT lesson_start_date::text FROM student_profiles WHERE user_id=1')).rows[0].lesson_start_date, '2026-09-20');
      assert.equal((await query("SELECT COUNT(*)::integer AS n FROM information_schema.columns WHERE table_name='student_profiles' AND column_name LIKE 'handover_completed%'")).rows[0].n, 0);
      const StudentProfile = require('../src/models/StudentProfile');
      await StudentProfile.getDirectoryPage();
      await StudentProfile.getAll();
      await StudentProfile.getExpiringStudents();
    });
    await t.test('進捗対象はアクティブ・準備中かつ永久会員以外、一覧と集計が一致', async () => {
      await query('BEGIN');
      try {
        for (const [status, plan, count] of [['アクティブ','永久会員',1], ['休会','生徒プラン',1],
          ['レッスン準備中','PROプラン',2], ['アクティブ',null,2]]) {
          await query('UPDATE student_profiles SET status=$1, contract_plan=$2 WHERE user_id=1', [status, plan]);
          assert.equal((await Progress.getAllUsersProgress()).length, count);
          assert.equal((await Progress.getAllUsersProgressSummary()).total_students, count);
        }
        await query("INSERT INTO notion_students(notion_page_id,student_name,status,contract_plan) VALUES('filter-test','優先','休会','エントリープラン')");
        await query("UPDATE student_profiles SET notion_page_id='filter-test',status='アクティブ' WHERE user_id=1");
        assert.equal((await Progress.getAllUsersProgressSummary()).total_students, 1);
        await query("UPDATE notion_students SET status='アクティブ',contract_plan='永久会員' WHERE notion_page_id='filter-test'");
        assert.equal((await Progress.getAllUsersProgress()).length, 1);
        await query(`INSERT INTO app_usage_daily(user_id,usage_date,open_count,last_opened_at)
          VALUES(1,(NOW() AT TIME ZONE 'Asia/Tokyo')::date,99,NOW())`);
        await query(`INSERT INTO portal_active_days(user_id,activity_date)
          VALUES(1,(NOW() AT TIME ZONE 'Asia/Tokyo')::date)`);
        const summary = await Progress.getAllUsersProgressSummary();
        assert.equal(summary.daily_usage_count, 0);
        assert.equal(summary.monthly_usage_count, 0);
        assert.equal(summary.daily_active_students, 0);
        assert.equal(summary.monthly_active_student_days, 0);
      } finally { await query('ROLLBACK'); }
    });
    await t.test('初回1回・同時イベント20回でも重複しない・スタッフ対象外', async () => {
      now = '2026-09-22T01:00:00Z';
      assert.equal((await AppUsage.recordOpen(1)).recorded, true);
      const duplicates = await Promise.all(Array.from({ length: 20 }, () => AppUsage.recordOpen(1)));
      assert.equal(duplicates.filter(r => r.recorded).length, 0);
      assert.equal(await AppUsage.recordOpen(2), null);
    });
    await t.test('最後の利用から60分で区切り、同日複数SessionでもActive Dayは1日', async () => {
      now = '2026-09-22T01:59:59Z';
      assert.equal((await AppUsage.recordOpen(1)).recorded, false);
      now = '2026-09-22T02:59:58Z';
      assert.equal((await AppUsage.recordOpen(1)).recorded, false);
      now = '2026-09-22T03:59:58Z';
      assert.equal((await AppUsage.recordOpen(1)).recorded, true);
      assert.equal((await query('SELECT COUNT(*)::integer AS count FROM portal_active_days')).rows[0].count, 1);
    });
    await t.test('月跨ぎの同一Sessionでも翌日のActive Dayを記録し、月別集計は混ざらない', async () => {
      now = '2026-09-30T14:50:00Z'; // 23:50 JST
      assert.equal((await AppUsage.recordOpen(1)).recorded, true);
      now = '2026-09-30T15:10:00Z'; // 00:10 JST, same session
      assert.equal((await AppUsage.recordOpen(1)).recorded, false);
      await Promise.all(Array.from({ length: 20 }, () => AppUsage.recordOpen(1)));
      const days = (await query('SELECT activity_date::text FROM portal_active_days ORDER BY activity_date')).rows;
      assert.deepEqual(days.map(d => d.activity_date), ['2026-09-22', '2026-09-30', '2026-10-01']);
      assert.equal((await query("SELECT COUNT(*)::integer AS count FROM app_usage_daily WHERE usage_date='2026-10-01'")).rows[0].count, 0);
      const realQuery = db.query;
      db.query = (sql, params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-09-30T15:10:00Z'"), params);
      try {
        const student = (await Progress.getAllUsersProgress()).find(u => u.id === 1);
        assert.equal(student.active_today, true);
        assert.equal(student.monthly_active_days, 1);
        assert.equal(student.daily_usage_count, 0);
        const summary = await Progress.getAllUsersProgressSummary();
        assert.equal(summary.daily_active_students, 1);
        assert.equal(summary.monthly_active_student_days, 1);
      } finally { db.query = realQuery; }
      now = null;
    });
    await t.test('端末の最終利用と直近30日を日本時間で集計し、同じ区分の重複を除く', async () => {
      await query('BEGIN');
      const originalQuery = db.query;
      try {
        now = '2026-11-03T14:59:00Z'; // The day before the 30-day window, JST.
        assert.equal(await AppUsage.recordDevice(1, 'unknown'), true);
        now = '2026-11-03T15:00:00Z';
        assert.equal(await AppUsage.recordDevice(3, 'tablet'), true);
        assert.equal(await AppUsage.recordDevice(2, 'desktop'), false);
        assert.equal((await query("SELECT COUNT(*)::integer AS n FROM portal_active_days WHERE activity_date='2026-11-04'")).rows[0].n, 0);
        now = '2026-12-02T14:55:00Z';
        assert.equal((await AppUsage.recordOpen(1, 'phone')).recorded, true);
        now = '2026-12-02T15:00:00Z';
        assert.equal((await AppUsage.recordOpen(1, 'phone')).recorded, false);
        await Promise.all([AppUsage.recordDevice(3, 'desktop'), AppUsage.recordDevice(3, 'desktop')]);
        now = '2026-12-02T15:01:00Z';
        await AppUsage.recordActivity(1, 'tablet');
        await AppUsage.recordDevice(3, 'unknown');
        now = '2026-12-02T15:02:00Z';
        assert.equal((await AppUsage.recordOpen(1, 'tablet')).recorded, false);
        now = '2026-12-02T15:01:00Z';
        await AppUsage.recordDevice(1, 'tablet');
        assert.equal((await query("SELECT last_used_at FROM portal_device_days WHERE user_id=1 AND device_type='tablet'")).rows[0].last_used_at.toISOString(), '2026-12-02T15:02:00.000Z');
        now = '2026-12-03T15:00:00Z'; // Tomorrow, JST.
        await AppUsage.recordDevice(3, 'phone');
        db.query = (sql, params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-12-02T15:05:00Z'"), params);
        assert.equal((await Progress.getAllUsersProgress({ search: 'LOGIN-OVERRIDE' }))[0].last_device_type, 'tablet');
        assert.deepEqual((await Progress.getAllUsersProgressSummary()).device_users_30d, {
          phone: 1, tablet: 2, desktop: 1, unknown: 1
        });
        await query("UPDATE student_profiles SET status='休会' WHERE user_id=3");
        assert.deepEqual((await Progress.getAllUsersProgressSummary()).device_users_30d, {
          phone: 1, tablet: 1, desktop: 0, unknown: 0
        });
      } finally {
        now = null;
        db.query = originalQuery;
        await query('ROLLBACK');
      }
    });
    await t.test('旧利用記録を持つ生徒の移行直後は重複しない', async () => {
      await query(`INSERT INTO app_usage_daily(user_id, usage_date, open_count, last_opened_at)
        VALUES (3, (NOW() AT TIME ZONE 'Asia/Tokyo')::date, 8, NOW())`);
      assert.equal((await AppUsage.recordOpen(3)).recorded, false);
    });
    await t.test('70分の継続再生・同時イベント・日跨ぎは1Session、60分無操作は新Session', async () => {
      await query('BEGIN');
      try {
        now = '2026-11-01T11:00:00Z'; // 20:00 JST
        assert.equal((await AppUsage.recordOpen(1)).recorded, true);
        now = '2026-11-01T11:30:00Z';
        await AppUsage.recordActivity(1);
        now = '2026-11-01T12:00:00Z';
        await AppUsage.recordActivity(1);
        now = '2026-11-01T12:10:00Z';
        const mixed = await Promise.all([AppUsage.recordActivity(1), AppUsage.recordOpen(1), AppUsage.recordOpen(1)]);
        assert.equal(mixed[1].recorded, false);
        assert.equal(mixed[2].recorded, false);
        assert.equal((await query("SELECT open_count FROM app_usage_daily WHERE user_id=1 AND usage_date='2026-11-01'")).rows[0].open_count, 1);
        now = '2026-11-01T13:11:00Z';
        await AppUsage.recordActivity(1); // Stale playback cannot revive an expired session.
        assert.equal((await AppUsage.recordOpen(1)).recorded, true);
        now = '2026-11-01T14:50:00Z';
        await AppUsage.recordOpen(1);
        now = '2026-11-01T15:10:00Z';
        await Promise.all([AppUsage.recordActivity(1), AppUsage.recordActivity(1), AppUsage.recordActivity(2)]);
        assert.equal((await query("SELECT COUNT(*)::integer AS n FROM portal_active_days WHERE activity_date='2026-11-02'")).rows[0].n, 1);
        assert.equal((await query("SELECT COUNT(*)::integer AS n FROM app_usage_daily WHERE usage_date='2026-11-02'")).rows[0].n, 0);
      } finally { now = null; await query('ROLLBACK'); }
    });
    await pg.exec(`INSERT INTO courses(id,title,order_index,sequential_unlock) VALUES (1,'対象',1,true);
      INSERT INTO lessons(id,course_id,title,order_index,content_type) VALUES
        (1,1,'動画',1,'video'), (2,1,'クイズなし',2,'link');
      INSERT INTO quiz_questions(lesson_id,question,options,correct_answer)
        VALUES (1,'問題','["a","b","c"]',0)`);
    await t.test('再生とクイズを分離・不合格→合格・教材解放・クイズなし完了', async () => {
      await Progress.recordView(1, 1);
      await Progress.recordView(1, 1);
      await Progress.updateWatchPercent(1, 1, 96);
      assert.equal(await Progress.canAccessLesson(1, 2), false);
      await Progress.completeQuiz(1, 1, false);
      assert.equal(await Progress.canAccessLesson(1, 2), false);
      const passed = await Progress.completeQuiz(1, 1, true);
      assert.equal(passed.quiz_attempts, 2);
      assert.equal(passed.quiz_failed_attempts, 1);
      assert.equal(passed.watch_percent, 96);
      assert.equal(passed.view_count, 2);
      assert.equal(await Progress.canAccessLesson(1, 2), true);
      assert.equal((await Progress.completeByWatching(1, 2)).completed, true);
      const detail = await LearningAnalytics.forStudent(1);
      assert.equal(detail.overall.quiz_attempts, 2);
      assert.equal(detail.overall.quiz_attempt_pass_rate, 50);
      const old = await Progress.completeQuiz(3, 1, false);
      await query('UPDATE user_progress SET quiz_failed_attempts=NULL WHERE user_id=3');
      const legacy = await Progress.completeQuiz(3, 1, true);
      assert.equal(old.quiz_attempts, 1);
      assert.equal(legacy.quiz_failed_attempts, null);
    });
    await t.test('完了済みレッスンの途中へ差し込むと後続の完了済みレッスンも一時的にロックする', async () => {
      await query('BEGIN');
      const connect = db.pool.connect;
      // PGlite shares the outer fixture transaction, unlike a separate pg pool client.
      const savepointSql = { BEGIN: 'SAVEPOINT completion', COMMIT: 'RELEASE SAVEPOINT completion',
        ROLLBACK: 'ROLLBACK TO SAVEPOINT completion' };
      db.pool.connect = async () => ({
        query: (sql, params) => query(savepointSql[sql] || sql, params),
        release() {},
      });
      try {
        await query("INSERT INTO lessons(id,course_id,title,order_index,content_type) VALUES (4,1,'後続',3,'link')");
        await Progress.completeByWatching(1, 4);
        assert.equal(await Progress.canAccessLesson(1, 4), true);

        // 同順位はID順。新しい教材を1番目と2番目の間に差し込む。
        await query("INSERT INTO lessons(id,course_id,title,order_index,content_type) VALUES (3,1,'差し込み',1,'link')");
        assert.equal(await Progress.canAccessLesson(1, 3), true);
        assert.equal(await Progress.canAccessLesson(1, 2), false);
        assert.equal(await Progress.canAccessLesson(1, 4), false);
        const rows = await require('../src/models/Lesson').getWithProgress(1);
        assert.deepEqual(rows.map(row => row.id), [1, 3, 2, 4]);
        assert.deepEqual(rows.map(row => row.can_access), [true, true, false, false]);
        const analytics = await LearningAnalytics.forStudent(1);
        assert.deepEqual(analytics.courses[0].lessons.map(lesson => lesson.can_access),
          [true, true, false, false]);

        await Progress.completeByWatching(1, 3);
        assert.equal(await Progress.canAccessLesson(1, 2), true);
        assert.equal(await Progress.canAccessLesson(1, 4), true);
        assert.deepEqual((await require('../src/models/Lesson').getWithProgress(1))
          .map(row => row.can_access), [true, true, true, true]);

        // 並べ替え後も新しい順序で全前提を評価し、完了済みの後続履歴は消さない。
        await query('DELETE FROM user_progress WHERE user_id = 1 AND lesson_id = 3');
        await query('UPDATE lessons SET order_index = 2 WHERE id = 3');
        assert.equal(await Progress.canAccessLesson(1, 2), true);
        assert.equal(await Progress.canAccessLesson(1, 3), true);
        assert.equal(await Progress.canAccessLesson(1, 4), false);
        assert.deepEqual((await require('../src/models/Lesson').getWithProgress(1))
          .map(row => row.can_access), [true, true, true, false]);
        await Progress.completeByWatching(1, 3);
        assert.equal(await Progress.canAccessLesson(1, 4), true);
      } finally {
        db.pool.connect = connect;
        await query('ROLLBACK');
      }
    });
    await t.test('管理者だけが順次解禁を無視でき、生徒・セールス・クルーは画面用APIと直接アクセスでロックされる', async () => {
      const express = require('express');
      const jwt = require('jsonwebtoken');
      const app = express();
      app.use(express.json());
      app.use('/api/lessons', require('../src/routes/lessons'));
      const priorSecret = process.env.JWT_SECRET;
      const priorFlag = process.env.PAYMENT_ACCESS_CONTROL_ENABLED;
      process.env.JWT_SECRET = 'isolated-lesson-access-test-secret';
      process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'false';
      await query('BEGIN');
      const server = app.listen(0, '127.0.0.1');
      await new Promise(resolve => server.once('listening', resolve));
      const base = 'http://127.0.0.1:' + server.address().port;
      const call = (path, id, role, method = 'GET') => fetch(base + '/api/lessons' + path, {
        method, headers: { Authorization: 'Bearer ' + jwt.sign({ id, role }, process.env.JWT_SECRET) }
      });
      try {
        await query("INSERT INTO lessons(id,course_id,title,order_index,content_type) VALUES (3,1,'差し込み',1,'link')");
        const studentList = await (await call('/', 1, '生徒')).json();
        assert.deepEqual(studentList.map(lesson => lesson.can_access), [true, true, false]);
        assert.equal((await call('/2', 1, '生徒')).status, 403);
        for (const role of ['セールス', 'クルー']) {
          const list = await (await call('/', 2, role)).json();
          assert.deepEqual(list.map(lesson => lesson.can_access), [true, false, false]);
          assert.equal((await call('/2', 2, role)).status, 403);
          assert.equal((await call('/2/manual-complete', 2, role, 'POST')).status, 403);
          assert.equal((await call('/2/quiz', 2, role, 'POST')).status, 403);
        }
        const adminList = await (await call('/', 2, '管理者')).json();
        assert.deepEqual(adminList.map(lesson => lesson.can_access), [true, true, true]);
        assert.equal((await call('/2', 2, '管理者')).status, 200);
        await query('UPDATE courses SET is_special_content = true WHERE id = 1');
        assert.deepEqual((await (await call('/special', 1, '生徒')).json())
          .map(lesson => lesson.can_access), [true, true, false]);
        assert.deepEqual((await (await call('/special', 2, '管理者')).json())
          .map(lesson => lesson.can_access), [true, true, true]);
        await query("INSERT INTO courses(id,title,order_index,sequential_unlock) VALUES (2,'全公開',2,false)");
        await query("INSERT INTO lessons(id,course_id,title,order_index,content_type) VALUES (4,2,'公開1',1,'link'), (5,2,'公開2',2,'link')");
        assert.deepEqual((await (await call('/', 1, '生徒')).json())
          .map(lesson => lesson.can_access), [true, true]);
      } finally {
        await new Promise(resolve => server.close(resolve));
        await query('ROLLBACK');
        if (priorSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = priorSecret;
        process.env.PAYMENT_ACCESS_CONTROL_ENABLED = priorFlag;
      }
    });
    await t.test('既存の日次・月次集計SQLとページングを維持', async () => {
      const users = await Progress.getAllUsersProgress({ limit: 1, offset: 0 });
      assert.equal(users.length, 1);
      const summary = await Progress.getAllUsersProgressSummary();
      assert.equal(summary.total_students, 2);
      const total = (await query(`SELECT SUM(open_count)::integer AS total FROM app_usage_daily
        WHERE usage_date >= DATE_TRUNC('month', NOW() AT TIME ZONE 'Asia/Tokyo')::date`)).rows[0].total;
      assert.equal(summary.monthly_usage_count, total);
      const daily = (await query(`SELECT SUM(open_count)::integer AS total FROM app_usage_daily
        WHERE usage_date = (NOW() AT TIME ZONE 'Asia/Tokyo')::date`)).rows[0].total;
      assert.equal(summary.daily_usage_count, daily || 0);
    });
    await t.test('利用人数は生徒単位・日本時間の当月で集計し移行率の母集団を揃える', async () => {
      await query('BEGIN');
      const originalQuery = db.query;
      try {
        await query(`INSERT INTO users(id,email,password,name,username,role,last_login)
          VALUES (801,'usage1@test','x','対象1','usage1','生徒',NOW()),
          (802,'usage2@test','x','対象2','usage2','生徒',NOW()),
          (803,'usage3@test','x','未ログイン','usage3','生徒',NULL),
          (804,'usage4@test','x','永久','usage4','生徒',NOW()),
          (805,'usage5@test','x','休会','usage5','生徒',NOW()),
          (806,'usage6@test','x','管理','usage6','管理者',NOW()),
          (807,'usage7@test','x','Notion優先','usage7','生徒',NOW())`);
        await query(`UPDATE student_profiles SET status='休会'`);
        await query(`INSERT INTO notion_students(notion_page_id,student_name,status,contract_plan)
          VALUES ('usage-page','Notion優先','休会','生徒プラン')`);
        await query(`INSERT INTO student_profiles(user_id,status,contract_plan,notion_page_id)
          VALUES (801,'アクティブ','スタンダードプラン',NULL),
          (802,'レッスン準備中','生徒プラン',NULL),
          (803,'アクティブ','エントリープラン',NULL),
          (804,'アクティブ','永久会員',NULL),
          (805,'休会','生徒プラン',NULL),
          (806,'アクティブ','生徒プラン',NULL),
          (807,'アクティブ','生徒プラン','usage-page')`);
        await query(`INSERT INTO portal_active_days(user_id,activity_date)
          VALUES (801,'2026-11-01'),(801,'2026-11-02'),(801,'2026-11-30'),
          (802,'2026-10-31'),(802,'2026-12-01'),
          (804,'2026-11-01'),(805,'2026-11-01'),(806,'2026-11-01'),(807,'2026-11-01')`);
        db.query = (sql,params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-10-31T15:00:00Z'"),params);
        const firstDay = await Progress.getAllUsersProgressSummary();
        assert.equal(firstDay.total_students,3);
        assert.equal(firstDay.monthly_active_students,1);
        assert.equal(firstDay.monthly_active_student_days,1);
        assert.equal(firstDay.portal_users,2);
        assert.equal(Number(firstDay.portal_adoption_rate),66.7);
        db.query = (sql,params) => query(sql.replaceAll('CURRENT_TIMESTAMP', "TIMESTAMPTZ '2026-11-30T14:59:59Z'"),params);
        const lastDay = await Progress.getAllUsersProgressSummary();
        assert.equal(lastDay.monthly_active_students,1);
        assert.equal(lastDay.monthly_active_student_days,3);
        await query(`UPDATE student_profiles SET status='休会'`);
        const empty = await Progress.getAllUsersProgressSummary();
        assert.equal(empty.total_students,0);
        assert.equal(empty.monthly_active_students,0);
        assert.equal(empty.portal_users,0);
        assert.equal(Number(empty.portal_adoption_rate),0);
      } finally {
        db.query = originalQuery;
        await query('ROLLBACK');
      }
    });
    await pg.exec(`INSERT INTO notion_students(notion_page_id, student_number, student_name,lesson_start_month)
      VALUES ('page-1',' ST-01 ','別表記','2020-01-01');
      INSERT INTO student_profiles(user_id,notion_page_id,lesson_start_date)
      VALUES (1,'page-1','2020-01-02') ON CONFLICT(user_id) DO UPDATE SET
        notion_page_id=EXCLUDED.notion_page_id, lesson_start_date=EXCLUDED.lesson_start_date`);
    const paymentRows = status => {
      const header = Array(19).fill('');
      header[18] = sheet.previousMonth().slice(0, 7).replace('-', '/');
      const row = Array(19).fill('');
      row[3] = ' ST-01 '; row[18] = status;
      return [header, row];
    };
    await t.test('初回同期前は全員拒否しない・Notion番号と具体的開始日優先', async () => {
      assert.equal((await StudentPayment.getAccess(1, '生徒')).allowed, true);
      const result = await StudentPayment.synchronize(async () => paymentRows('支払い完了'));
      assert.equal(result.updated, 1);
      assert.ok(result.issues.some(i => i.code === 'missing_student_number'));
      const detail = await StudentPayment.getDetail(1);
      assert.equal(detail.student_number, 'ST-01');
      assert.equal(detail.lesson_start_date, '2020-01-02');
      assert.equal(detail.is_paid, true);
      assert.equal(detail.access.allowed, true);
    });
    await t.test('開始日9/20を開始月9/1より優先・当日の支払い判定・NULL時fallback', async () => {
      const originalDate = sheet.japanDate;
      await query('BEGIN');
      try {
        await query("UPDATE student_profiles SET lesson_start_date='2026-09-20' WHERE user_id=1");
        await query("UPDATE notion_students SET lesson_start_month='2026-09-01' WHERE notion_page_id='page-1'");
        await query('UPDATE student_payment_status SET is_paid=false WHERE user_id=1');
        sheet.japanDate = () => '2026-09-19';
        const before = await StudentPayment.getDetail(1);
        assert.equal(before.lesson_start_date, '2026-09-20');
        assert.deepEqual(before.access, { allowed: true, reason: 'before_start' });
        sheet.japanDate = () => '2026-09-20';
        assert.deepEqual((await StudentPayment.getDetail(1)).access, { allowed: false, reason: 'payment_required' });
        await query('UPDATE student_payment_status SET is_paid=true WHERE user_id=1');
        assert.deepEqual((await StudentPayment.getDetail(1)).access, { allowed: true, reason: 'paid' });
        await query('UPDATE student_profiles SET lesson_start_date=NULL WHERE user_id=1');
        assert.equal((await StudentPayment.getDetail(1)).lesson_start_date, '2026-09-01');
      } finally { sheet.japanDate = originalDate; await query('ROLLBACK'); }
    });
    await t.test('API障害・列不明・重複でも既存正常データを維持', async () => {
      const before = (await query('SELECT * FROM student_payment_status')).rows;
      await assert.rejects(StudentPayment.synchronize(async () => { throw new Error('network'); }), /payment_sync_failed/);
      await assert.rejects(StudentPayment.synchronize(async () => [['bad']]), /missing_month_header/);
      const duplicate = paymentRows('未払い（遅れ）'); duplicate.push([...duplicate[1]]);
      await StudentPayment.synchronize(async () => duplicate);
      assert.deepEqual((await query('SELECT * FROM student_payment_status')).rows, before);
      assert.equal((await StudentPayment.getDetail(1)).issue, 'duplicate');
      assert.equal((await StudentPayment.getAccess(1, '生徒')).allowed, true);
    });
    await t.test('支払い未完了を同期後に拒否・見つからない番号はnot_found', async () => {
      await StudentPayment.synchronize(async () => paymentRows('未払い（遅れ）'));
      assert.equal((await StudentPayment.getAccess(1, '生徒')).allowed, false);
      const absent = paymentRows('支払い完了'); absent[1][3] = 'OTHER';
      await StudentPayment.synchronize(async () => absent);
      assert.equal((await StudentPayment.getDetail(1)).issue, 'not_found');
    });
    await t.test('直接API・メディアは拒否、スタッフとflag=falseは許可', async () => {
      const express = require('express');
      const jwt = require('jsonwebtoken');
      const app = express();
      app.use(express.json());
      for (const route of ['lessons', 'progress', 'portal', 'usage', 'characters', 'students', 'admin']) {
        app.use('/api/' + route, require('../src/routes/' + route));
      }
      app.get('/uploads/test', require('../src/middleware/portalAccess').protectMedia, (req, res) => res.sendStatus(200));
      process.env.JWT_SECRET = 'isolated-verification-key';
      const token = jwt.sign({ id: 1, role: '生徒' }, process.env.JWT_SECRET);
      const staff = jwt.sign({ id: 2, role: '管理者' }, process.env.JWT_SECRET);
      const server = app.listen(0, '127.0.0.1');
      await new Promise(resolve => server.once('listening', resolve));
      const base = 'http://127.0.0.1:' + server.address().port;
      try {
        for (const path of ['/api/lessons', '/api/progress', '/api/portal/links', '/api/characters/me',
          '/api/students/1/schedule/week']) {
          const response = await fetch(base + path, { headers: { Authorization: 'Bearer ' + token } });
          assert.equal(response.status, 403, path);
          assert.equal((await response.json()).code, 'PAYMENT_REQUIRED');
        }
        assert.equal((await fetch(base + '/uploads/test')).status, 401);
        assert.equal((await fetch(base + '/uploads/test', { headers: { Cookie: 'portal_media=' + token } })).status, 403);
        const recordDevice = (path, jwtToken) => fetch(base + '/api/usage/' + path, {
          method: 'POST', headers: { Authorization: 'Bearer ' + jwtToken, 'User-Agent': 'Mozilla/5.0 (iPhone) Mobile' }
        });
        assert.equal((await recordDevice('open', token)).status, 403);
        assert.equal((await recordDevice('device', token)).status, 403);
        assert.equal((await fetch(base + '/api/portal/links', { headers: { Authorization: 'Bearer ' + staff } })).status, 200);
        process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'false';
        assert.equal((await fetch(base + '/api/portal/links', { headers: { Authorization: 'Bearer ' + token } })).status, 200);
        assert.equal((await recordDevice('device', staff)).status, 403);
        assert.equal((await recordDevice('device', token)).status, 204);
        const getProgress = jwtToken => fetch(base + '/api/admin/users/progress', { headers: { Authorization: 'Bearer ' + jwtToken } });
        assert.equal((await getProgress(token)).status, 403);
        const progress = await (await getProgress(staff)).json();
        assert.equal(progress.users.find(student => student.id === 1).last_device_type, 'phone');
        assert.equal(progress.summary.device_users_30d.phone, 1);
        const sales = jwt.sign({ id: 2, role: 'セールス' }, process.env.JWT_SECRET);
        const salesProgress = await (await getProgress(sales)).json();
        assert.ok(salesProgress.users.every(student => !Object.hasOwn(student, 'last_device_type')));
        assert.ok(!Object.hasOwn(salesProgress.summary, 'device_users_30d'));
        const savedActivity = AppUsage.recordActivity;
        const activityCalls = [];
        AppUsage.recordActivity = async id => activityCalls.push(id);
        try {
          const sendProgress = (body, jwtToken = token, id = 1) => fetch(base + '/api/lessons/' + id + '/watch-progress', {
            method: 'POST', headers: { Authorization: 'Bearer ' + jwtToken, 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          assert.equal((await sendProgress({ percent: 50, playbackActive: true })).status, 200);
          assert.deepEqual(activityCalls, [1]);
          for (const value of [false, undefined, 'true']) {
            assert.equal((await sendProgress({ percent: 55, playbackActive: value })).status, 200);
          }
          assert.equal((await sendProgress({ percent: 60, playbackActive: true }, staff)).status, 200);
          assert.equal((await sendProgress({ percent: 60, playbackActive: true }, token, 2)).status, 200); // Link, not video
          assert.equal((await sendProgress({ percent: 'bad', playbackActive: true })).status, 400);
          assert.deepEqual(activityCalls, [1]);
        } finally { AppUsage.recordActivity = savedActivity; }
      } finally { await new Promise(resolve => server.close(resolve)); }
    });
  } finally {
    db.query = originalQuery;
    db.pool.connect = originalConnect;
    for (const key of Object.keys(process.env)) if (!(key in oldEnv)) delete process.env[key];
    Object.assign(process.env, oldEnv);
    await pg.close();
  }
});
