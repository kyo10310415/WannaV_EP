const test=require('node:test');
const assert=require('node:assert/strict');
const db=require('../src/config/database');
const source=require('../src/config/centralDatabase');
const service=require('../src/services/centralStudentSync');
test('approved number changes preserve the same login account, profile and progress', {skip:!process.env.PGLITE_TEST_MODULE}, async t=>{
  const {PGlite}=require(process.env.PGLITE_TEST_MODULE);
  const pg=new PGlite();
  t.after(()=>pg.close());
  process.env.CENTRAL_STUDENT_SYNC_ENABLED='true';
  process.env.CENTRAL_REVIEWED_RENUMBER='OLD:NEW';
  t.mock.method(db,'query',(sql,params)=>pg.query(sql,params));
  t.mock.method(db.pool,'connect',async()=>({query:db.query,release(){}}));
  await require('../src/models/schema').createTables();
  const rows=[{student_id:'OLD',name:'本人',notion_page_id:'page1',status:'アクティブ',contract_plan:'エントリープラン'}];
  t.mock.method(source,'snapshot',async()=>({students:rows,reservations:[],tutors:[]}));
  await service.synchronize();
  await pg.exec("INSERT INTO lessons(title) VALUES('教材'); INSERT INTO user_progress(user_id, lesson_id, watch_percent) SELECT id,1,75 FROM users WHERE username='OLD'");
  const history=async()=> (await db.query("SELECT u.id,u.password,sp.id AS profile,p.* FROM users u JOIN student_profiles sp ON sp.user_id=u.id JOIN user_progress p ON p.user_id=u.id")).rows;
  const before=await history();
  assert.equal(before.length,1);
  rows.push({...rows[0],student_id:'NEW',name:'別人'});
  assert.equal((await service.synchronize()).heldStudents,2);
  rows[1].name=rows[0].name;
  for(let run=0;run<2;run++){
    const result=await service.synchronize();
    assert.equal(result.accountsCreated,0);
    assert.equal(result.heldStudents,0);
    assert.deepEqual(await history(),before);
    assert.deepEqual((await db.query("SELECT username FROM users WHERE role='生徒'")).rows,[{username:'NEW'}]);
    assert.deepEqual((await db.query('SELECT student_id FROM wannav_learning_activity')).rows,[{student_id:'NEW'}]);
  }
});
