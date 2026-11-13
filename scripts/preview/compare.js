// Mutates ONLY the two named local preview databases. Restart previews after this check.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../../../..','wannav-local-preview');
const accounts=JSON.parse(fs.readFileSync(path.join(root,'accounts.private.json'),'utf8'));
let checks=0;
const same=(a,b)=>{assert.deepEqual(a,b);checks++;};
async function endpoint(port,url,token,method='GET',body) {
  const response=await fetch(`http://127.0.0.1:${port}${url}`,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal(response.headers.get('x-preview-environment'),'isolated-local','Refuse to touch a non-preview server');
  return {status:response.status,data:await response.json()};
}
async function login(port,name) {
  const account=accounts.find(item=>item.username===name);const result=await endpoint(port,'/api/auth/login',null,'POST',{email:name,password:account.password});
  assert.equal(result.status,200);return result.data;
}
async function snapshot(port,token) {
  const [lessons,progress]=await Promise.all([endpoint(port,'/api/lessons',token),endpoint(port,'/api/progress',token)]);
  assert.equal(lessons.status,200);assert.equal(progress.status,200);
  return {lessons:lessons.data.map(l=>({id:l.id,course:l.course_id,order:l.order_index,access:l.can_access,completed:l.completed,quiz:l.quiz_passed,watch:l.watch_percent})),
    stats:progress.data.stats,courses:progress.data.courseStats,records:progress.data.progress.map(p=>({id:p.lesson_id,completed:p.completed,passed:p.quiz_passed,attempts:p.quiz_attempts,watch:p.watch_percent}))};
}
async function main() {
  for(const port of [3101,3102]) {
    const response=await fetch(`http://127.0.0.1:${port}/`);
    same(response.headers.get('x-preview-environment'),'isolated-local');
  }
  const tokens={3101:{},3102:{}};
  for(const account of accounts) {
    for(const port of [3101,3102]) tokens[port][account.username]=await login(port,account.username);
    same(await snapshot(3101,tokens[3101][account.username].token),await snapshot(3102,tokens[3102][account.username].token));
  }
  const pair=async(url,method='GET',body,name='demo_locked')=>{
    const results=[];for(const port of [3101,3102]) results.push(await endpoint(port,url,tokens[port][name].token,method,body));
    same(results[0],results[1]);return results[0];
  };
  same((await pair('/api/admin/users?scope=staff')).status,403);
  same((await pair('/api/lessons/2')).status,403);
  same((await pair('/api/lessons/2/media-url?kind=image')).status,403);
  same((await pair('/api/lessons/1/view','POST')).status,200);
  same((await pair('/api/lessons/1/watch-progress','POST',{percent:45,playbackActive:true})).status,200);
  same((await pair('/api/lessons/1/watch-progress','POST',{percent:95})).data.show_quiz,true);
  same((await pair('/api/lessons/1/quiz','POST',{answers:[1,1,1]})).data.passed,false);
  same((await pair('/api/lessons/2')).status,403);
  same((await pair('/api/lessons/1/quiz','POST',{answers:[0,0,0]})).data.passed,true);
  same((await pair('/api/lessons/1/manual-complete','POST')).status,409);
  // Detail includes timestamps, so compare access status only.
  for(const port of [3101,3102]) same((await endpoint(port,'/api/lessons/2',tokens[port].demo_locked.token)).status,200);
  for(const id of [2,3,4,5,6]) {
    if([4,6].includes(id)) same((await pair(`/api/lessons/${id}/watch-progress`,'POST',{percent:95})).data.ready_to_complete,true);
    same((await pair(`/api/lessons/${id}/manual-complete`,'POST')).status,200);
  }
  const before=await snapshot(3101,tokens[3101].demo_locked.token);
  same(Number(before.stats.completed_lessons),6);
  same(before,await snapshot(3102,tokens[3102].demo_locked.token));
  for(const port of [3101,3102]) same(before,await snapshot(port,tokens[port].demo_locked.token));
  // A genuine resubmission must retain the existing attempt-increment behavior.
  await pair('/api/lessons/1/quiz','POST',{answers:[0,0,0]});
  same(await snapshot(3101,tokens[3101].demo_locked.token),await snapshot(3102,tokens[3102].demo_locked.token));
  for(const port of [3101,3102]) {
    const learning=await endpoint(port,`/api/admin/users/${tokens[port].demo_locked.user.id}/analytics`,tokens[port].preview_admin.token);
    same(learning.data.learning.overall.video_views,1);
    same((await endpoint(port,'/api/characters/me',tokens[port].demo_old.token)).data.canSelect,false);
    same((await endpoint(port,'/api/characters/me',tokens[port].demo_start.token)).data.canSelect,true);
    const selected=await endpoint(port,'/api/characters/select',tokens[port].demo_locked.token,'POST',{fileId:'preview-0-1'});same(selected.status,201);
    same((await endpoint(port,'/api/characters/select',tokens[port].demo_start.token,'POST',{fileId:'preview-0-1'})).status,409);
    const id=selected.data.selection.id;
    same((await endpoint(port,`/api/characters/admin/${id}/confirm`,tokens[port].preview_admin.token,'PATCH')).status,200);
  }
  const report={passed:true,checks,baseline:'058073a',candidate:'local working tree',
    coverage:['all role/fixture initial learning states','quiz fail/pass/retry','image/link/video manual completion','sequential locks','no-quiz guard','repeat reads and view count','character eligibility/reservation/confirmation'],
    limitation:'HTTP/embedded PostgreSQL comparison, not a production DB, real Drive, Object Storage or real device test'};
  fs.writeFileSync(path.join(root,'comparison-report.json'),JSON.stringify(report,null,2));
  console.log(`Local baseline comparison passed: ${checks} checks. Dummy learning state changed; restart both previews to reset.`);
}
main().catch(error=>{console.error('Local comparison failed:',error.message);process.exitCode=1;});
