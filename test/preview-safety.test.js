const test=require('node:test'),assert=require('node:assert/strict');
const {isolatedEnvironment,blockOutbound}=require('../scripts/preview/safety');
test('ローカル起動は本番の接続・資格情報を継承しない',()=>{
  const old=process.env.GOOGLE_SERVICE_ACCOUNT_JSON;process.env.GOOGLE_SERVICE_ACCOUNT_JSON='never-forward';
  try {
    const env=isolatedEnvironment(3102,'dummy-local-path');
    assert.equal(env.GOOGLE_SERVICE_ACCOUNT_JSON,undefined);assert.equal(env.CENTRAL_STUDENT_SYNC_ENABLED,'false');
    assert.match(env.DATABASE_URL,/@127\.0\.0\.1:1\/preview_in_memory_only$/);assert.equal(env.OBJECT_STORAGE_ENABLED,'false');
    assert.notEqual(env.JWT_SECRET,isolatedEnvironment(3102,'dummy-local-path').JWT_SECRET);
  } finally {if(old===undefined)delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;else process.env.GOOGLE_SERVICE_ACCOUNT_JSON=old;}
});
test('ローカル起動の外部HTTP・fetchは送信前に拒否する',()=>{
  const http=require('node:http'),https=require('node:https');
  const originals={request:http.request,get:http.get,httpsRequest:https.request,httpsGet:https.get,fetch:global.fetch};
  try {
    blockOutbound();assert.throws(()=>http.request('http://example.com'),/disabled/);
    assert.throws(()=>https.get('https://example.com'),/disabled/);
    assert.throws(()=>global.fetch('https://example.com'),/disabled/);
  } finally {http.request=originals.request;http.get=originals.get;https.request=originals.httpsRequest;https.get=originals.httpsGet;global.fetch=originals.fetch;}
});
