const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const accounts=[['preview_admin','管理者','管理者'],['preview_crew','クルー','クルー'],['preview_sales','セールス','セールス'],
  ['demo_start','生徒','未着手・選択対象'],['demo_middle','生徒','学習途中'],['demo_failed','生徒','小テスト不合格'],
  ['demo_ready','生徒','初完了直前'],['demo_locked','生徒','次の教材ロック中'],['demo_complete','生徒','全件完了'],['demo_old','生徒','キャラクター対象外']];
function credentials(root) {
  const file=path.join(root,'accounts.private.json');
  if(fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw new Error('Credential file must not be a link');
  if(!fs.existsSync(file)) fs.writeFileSync(file,JSON.stringify(accounts.map(([username,role,state])=>({username,role,state,password:crypto.randomBytes(16).toString('base64url')})),null,2),{flag:'wx',mode:0o600});
  const result=JSON.parse(fs.readFileSync(file,'utf8'));
  if(result.length!==accounts.length || !accounts.every(([name],index)=>result[index].username===name && typeof result[index].password==='string' && result[index].password.length>=20)) throw new Error('Invalid preview credentials');
  return result;
}
function media(uploadDir) {
  fs.mkdirSync(uploadDir,{recursive:true});
  for(const name of ['preview.mp4','preview.png']) if(fs.existsSync(path.join(uploadDir,name)) && fs.lstatSync(path.join(uploadDir,name)).isSymbolicLink()) throw new Error('Media must not be linked');
  if(!fs.existsSync(path.join(uploadDir,'preview.mp4'))) execFileSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=480x270:rate=15','-t','8','-c:v','libx264','-pix_fmt','yuv420p',path.join(uploadDir,'preview.mp4')],{stdio:'pipe'});
  if(!fs.existsSync(path.join(uploadDir,'preview.png'))) execFileSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-f','lavfi','-i','color=c=0x457fa5:s=480x640','-frames:v','1',path.join(uploadDir,'preview.png')],{stdio:'pipe'});
}
async function seed(root,db,users,port) {
  const User=require(path.join(root,'src/models/User'));
  const Progress=require(path.join(root,'src/models/Progress'));
  const ids={};
  for(const account of users) {
    const user=await User.create(account.username,account.password,'体験：'+account.state,account.role);ids[account.username]=user.id;
    await db.query("UPDATE users SET password_changed_at=CURRENT_TIMESTAMP,created_at='2026-01-01T00:00:00Z' WHERE id=$1",[user.id]);
    if(account.role==='生徒') await db.query(`INSERT INTO student_profiles(user_id,status,contract_plan,lesson_start_date,assigned_tutor_id)
      VALUES($1,'アクティブ','スタンダードプラン',$2,$3)`,[user.id,account.username==='demo_old' ? '2026-09-01' : '2026-10-01',ids.preview_crew]);
  }
  await db.query("INSERT INTO courses(id,title,order_index,sequential_unlock,is_special_content) VALUES(1,'配信準備トレーニング',1,true,false),(2,'自由に学ぶ練習室',2,false,false),(3,'スペシャル練習室',3,false,true)");
  for(const [id,course,title,type,order] of [[1,1,'動画と小テストを体験','video',1],[2,1,'画像教材を確認する','image',2],[3,1,'外部リンク教材を確認する','link',3],[4,1,'小テストなし動画を完了する','video',4],[5,2,'自由に画像を確認する','image',1],[6,2,'自由に動画を視聴する','video',2],[7,3,'スペシャル画像教材','image',1]]) {
    await db.query(`INSERT INTO lessons(id,course_id,title,description,content_type,order_index,video_url,video_filename,image_url,image_filename,external_link_url,duration)
      VALUES($1,$2,$3,'テスト専用ダミー教材です。実際の講座内容ではありません。',$4,$5,$6,$7,$8,$9,$10,8)`,
      [id,course,title,type,order,type==='video'?'/uploads/preview.mp4':null,type==='video'?'preview.mp4':null,type==='image'?'/uploads/preview.png':null,type==='image'?'preview.png':null,type==='link'?`http://127.0.0.1:${port}/preview-material`:null]);
  }
  // Stable identities across preview restarts; custom lessons retain their real creation time.
  await db.query("UPDATE lessons SET created_at='2026-01-01T00:00:00Z'");
  for(let index=0;index<3;index++) await db.query('INSERT INTO quiz_questions(lesson_id,question,options,correct_answer,order_index) VALUES(1,$1,$2::jsonb,0,$3)',
    ['テスト問題'+(index+1)+'：正解はどれでしょう？',JSON.stringify(['正解の選択肢','練習用の不正解']),index]);
  await Progress.updateWatchPercent(ids.demo_middle,1,45);
  await Progress.updateWatchPercent(ids.demo_failed,1,100);await Progress.completeQuiz(ids.demo_failed,1,false);
  await Progress.updateWatchPercent(ids.demo_ready,1,100);
  await Progress.completeQuiz(ids.demo_complete,1,true);
  for(const id of [2,3,4,5,6,7]) await Progress.completeByWatching(ids.demo_complete,id);
  // Explicit IDs are fixtures only. Keep the normal admin creation flow usable afterward.
  for(const table of ['courses','lessons']) await db.query(`SELECT setval(pg_get_serial_sequence('${table}','id'),(SELECT MAX(id) FROM ${table}))`);
  return ids;
}
async function scenario(db,name){
 if(process.env.APP_ENV!=='local-preview')throw Error('Scenario fixtures require isolated preview');
 if(name==='standard')return;
 if(name==='empty'){await db.query('DELETE FROM lessons');return;}
 if(name==='locked'){
  // Legacy completion with a missing quiz pass: only pending successors remain locked.
  const user=(await db.query("SELECT id FROM users WHERE username='demo_locked'")).rows[0];
  for(const id of [1,5,6])await require('../../src/models/Progress').completeByWatching(user.id,id);
  await db.query('UPDATE user_progress SET quiz_passed=false WHERE user_id=$1 AND lesson_id=1',[user.id]);return;
 }
 throw Error('Unknown preview scenario');
}
module.exports={credentials,media,seed,scenario};
