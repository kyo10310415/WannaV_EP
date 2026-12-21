const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../src/config/database');
const User = require('../src/models/User');
const { createTables } = require('../src/models/schema');
const notifications = require('../src/utils/notification');

test('隔離DBで本人の案内と初クリアを保存し、再受験・削除・DB再起動後も獲得実績を保持', {
  skip: !process.env.PGLITE_TEST_MODULE,
}, async t => {
  const { PGlite } = require(process.env.PGLITE_TEST_MODULE);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'wannav-journey-'));
  let pg = new PGlite(directory);
  const original = { query: db.query, connect: db.pool.connect, celebrate: notifications.celebrateCompletion };
  const originalEnv = { ...process.env };
  const secret = 'isolated-student-journey-test';
  process.env.JWT_SECRET = secret;
  process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'false';
  notifications.celebrateCompletion = async () => {};

  // A test database instance has one connection, so serialize checked-out clients.
  let tail = Promise.resolve();
  async function checkout() {
    const previous = tail;
    let release;
    tail = new Promise(resolve => { release = resolve; });
    await previous;
    return { query: (sql, params) => pg.query(sql, params), release };
  }
  db.pool.connect = checkout;
  db.query = async (sql, params) => {
    const client = await checkout();
    try { return await client.query(sql, params); } finally { client.release(); }
  };

  const app = express();
  app.use(express.json());
  app.use('/api/student-journey', require('../src/routes/studentJourney'));
  app.use('/api/lessons', require('../src/routes/lessons'));
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.query = original.query;
    db.pool.connect = original.connect;
    notifications.celebrateCompletion = original.celebrate;
    process.env = originalEnv;
    await pg.close();
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
  });
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port + '/api';
  const token = (id, role = '生徒', claims = {}) => jwt.sign({ id, role, ...claims }, secret);
  const get = (route, session, body) => fetch(origin + route, {
    method: body ? 'POST' : 'GET',
    headers: { ...(session ? { Authorization: 'Bearer ' + session } : {}), 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const state = async (session, query = '') => {
    const reply = await get('/student-journey/state' + query, session);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get('cache-control'), 'private, no-store');
    return reply.json();
  };
  const guide = async (session, body) => {
    const response = await get('/student-journey/guide', session, body);
    assert.equal(response.status, 200);
    return (await response.json()).guide;
  };

  await createTables();
  await pg.exec(`
    INSERT INTO users (id, email, password, name, role, last_login)
      VALUES (1, 'a@example.test', 'fixture', '新規', '生徒', NULL),
        (2, 'b@example.test', 'fixture', '既存', '生徒', NOW()),
        (3, 'c@example.test', 'fixture', '管理者', '管理者', NOW());
    INSERT INTO courses (id, title, sequential_unlock, is_special_content)
      VALUES (1, '通常', true, false), (2, '特別', false, true), (3, '自由', false, false);
    INSERT INTO lessons (id, course_id, title, order_index)
      VALUES (1, 1, '小テスト', 1), (2, 1, '手動完了', 2), (3, 2, 'スペシャル', 1),
        (4, 3, '自由教材', 1), (5, 3, '既存の手動完了', 2), (6, 3, '旧誤記録', 3),
        (7, 3, 'レベルアップ', 4);
    INSERT INTO quiz_questions (lesson_id, question, options, correct_answer)
      VALUES (1, '問題', '["正解","不正解"]', 0), (6, '問題', '["正解","不正解"]', 0);
    INSERT INTO user_progress (user_id, lesson_id, completed, completed_at)
      VALUES (2, 5, true, NOW()), (2, 3, true, NOW()), (2, 6, true, NOW());
  `);
  await createTables();
  await createTables();
  await User.updateLastLogin(1);
  await User.updateLastLogin(1);
  const a = token(1), b = token(2);
  assert.equal((await get('/student-journey/state')).status, 401);
  assert.equal((await get('/student-journey/state', token(3, '管理者'))).status, 403);
  assert.equal((await get('/student-journey/state', token(1, '生徒', { passwordChangeRequired: true }))).status, 403);
  assert.equal((await get('/student-journey/state?lessonId=2147483648', a)).status, 400);
  assert.equal((await get('/student-journey/guide', a, { action: 'step', step: 2 })).status, 400);

  assert.equal((await state(a)).isNew, true);
  const existing = await state(b);
  assert.equal(existing.isNew, false);
  assert.equal(existing.earned.xp, 100);
  assert.equal(existing.pending, null);
  assert.deepEqual(await guide(a, { action: 'start', userId: 2, xp: 900 }), { status: 'started', step: 0 });
  assert.deepEqual(await guide(a, { action: 'step', step: 1 }), { status: 'started', step: 1 });
  assert.deepEqual(await guide(a, { action: 'complete' }), { status: 'completed', step: 1 });
  assert.deepEqual(await guide(a, { action: 'skip' }), { status: 'completed', step: 1 });
  assert.deepEqual((await state(b)).guide, { status: 'not_started', step: 0 });
  assert.deepEqual(await guide(b, { action: 'skip' }), { status: 'skipped', step: 0 });

  assert.equal((await get('/lessons/2/manual-complete', a, {})).status, 403);
  assert.equal((await get('/lessons/1/manual-complete', a, {})).status, 409);
  assert.equal((await (await get('/lessons/1/quiz', a, { answers: [1] })).json()).passed, false);
  assert.equal((await state(a)).earned.xp, 0);
  assert.equal((await (await get('/lessons/1/quiz', a, { answers: [0] })).json()).passed, true);
  const { earned, pending, next } = await state(a);
  assert.deepEqual(earned, { count: 1, xp: 100, level: 1, badges: [{ goal: 1, title: 'はじめの一歩' }] });
  assert.equal(next.id, 2);
  assert.equal(pending.retry, true);
  assert.equal((await state(a, '?lessonId=4')).pending, null);
  assert.equal((await get('/student-journey/result-shown', b, { id: pending.id })).status, 204);
  assert.equal((await state(a)).pending.id, pending.id);
  assert.equal((await get('/student-journey/result-shown', a, { id: pending.id })).status, 204);
  assert.equal((await state(a)).pending, null);

  const completions = await Promise.all([2, 2, 4, 4, 3, 5, 2].map(id => get('/lessons/' + id + '/manual-complete', a, {})));
  assert.ok(completions.every(response => response.status === 200));
  assert.equal((await state(a)).earned.xp, 400);
  assert.equal((await get('/lessons/7/manual-complete', a, {})).status, 200);
  const levelUp = (await state(a, '?lessonId=7')).pending;
  assert.deepEqual([levelUp.levelBefore, levelUp.levelAfter], [1, 2]);
  assert.deepEqual(levelUp.badges, [{ goal: 5, title: 'ステップアップ' }]);
  assert.equal((await (await get('/lessons/1/quiz', a, { answers: [1] })).json()).passed, false);
  await db.query('DELETE FROM lessons WHERE id IN (1, 4, 5)');
  await pg.close();
  pg = new PGlite(directory);
  await createTables();
  const persisted = await state(token(1, '生徒', { newSession: true }));
  assert.equal(persisted.earned.xp, 500);
  assert.deepEqual(persisted.earned.badges.map(badge => badge.title), ['はじめの一歩', '配信のたまご', 'ステップアップ']);
  assert.deepEqual(persisted.guide, { status: 'completed', step: 1 });
  assert.deepEqual((await state(b)).guide, { status: 'skipped', step: 0 });
  assert.equal((await state(b)).earned.xp, 100);
});
