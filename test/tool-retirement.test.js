const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const db = require('../src/config/database');
const { legacyToolsEnabled } = require('../src/config/toolAvailability');
const router = require('../src/routes/tools');

function restoreEnv(t, keys) {
  const previous = new Map(keys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('旧ツールは日本時間の移行終了時刻ちょうどから無効になり、設定ミスでも有効にならない', t => {
  restoreEnv(t, ['TOOLS_LEGACY_END_AT']);
  delete process.env.TOOLS_LEGACY_END_AT;
  assert.equal(legacyToolsEnabled(), true);
  const cutoff = Date.parse('2027-02-01T00:00:00+09:00');
  process.env.TOOLS_LEGACY_END_AT = '2027-02-01T00:00:00+09:00';
  assert.equal(legacyToolsEnabled(cutoff - 1), true);
  assert.equal(legacyToolsEnabled(cutoff), false);
  assert.equal(legacyToolsEnabled(cutoff + 1), false);
  for (const invalid of ['2027-02-01', '2027-02-01T00:00:00Z', '2027-02-29T00:00:00+09:00']) {
    process.env.TOOLS_LEGACY_END_AT = invalid;
    assert.equal(legacyToolsEnabled(0), false);
  }
});

test('移行終了後は全6ツールの会話と添付を止め、利用履歴の管理者集計を維持する', async t => {
  restoreEnv(t, ['TOOLS_LEGACY_END_AT', 'JWT_SECRET', 'PAYMENT_ACCESS_CONTROL_ENABLED', 'TOOLS_FX_AUTO_ENABLED']);
  process.env.JWT_SECRET = 'isolated-legacy-tools-test';
  process.env.PAYMENT_ACCESS_CONTROL_ENABLED = 'false';
  process.env.TOOLS_FX_AUTO_ENABLED = 'false';

  const calls = t.mock.method(db, 'query', async sql => ({ rows: [] }));
  const app = express();
  const keys = ['vtube-studio', 'streaming-gear', 'kanau', 'youtube-analyst', 'youtube-game-strategy'];
  for (const key of keys) app.use('/api/tools/' + key, router.createToolRouter(key));
  app.use('/api/tools', router);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/tools';
  const request = (path, method = 'GET', role = '生徒') => fetch(base + path, {
    method,
    headers: role ? { Authorization: 'Bearer ' + jwt.sign({ id: 1, role }, process.env.JWT_SECRET) } : {},
  });

  process.env.TOOLS_LEGACY_END_AT = '2999-01-01T00:00:00+09:00';
  const during = await request('/catalog-status');
  assert.deepEqual(await during.json(), { legacyEnabled: true });
  assert.equal(during.headers.get('cache-control'), 'no-store');
  assert.equal((await request('/threads')).status, 200);

  process.env.TOOLS_LEGACY_END_AT = '2000-01-01T00:00:00+09:00';
  assert.deepEqual(await (await request('/catalog-status')).json(), { legacyEnabled: false });
  assert.equal((await request('/catalog-status', 'GET', null)).status, 401);
  const callCount = calls.mock.callCount();
  for (const prefix of ['', ...keys.map(key => '/' + key)]) {
    for (const [suffix, method] of [
      ['/config', 'GET'], ['/threads', 'GET'], ['/threads', 'POST'],
      ['/threads/test', 'GET'], ['/threads/test', 'DELETE'],
      ['/threads/test/messages', 'POST'], ['/attachments/test', 'GET'],
    ]) {
      const response = await request(prefix + suffix, method);
      assert.equal(response.status, 410, method + ' ' + prefix + suffix);
      assert.equal((await response.json()).code, 'LEGACY_TOOLS_ENDED');
    }
  }
  assert.ok(calls.mock.calls.slice(callCount).every(call => call.arguments[0].includes('staff_password_reset_nonce')));
  assert.equal((await request('/usage')).status, 403);
  assert.equal((await request('/usage', 'GET', '管理者')).status, 200);
});
