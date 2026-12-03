// Preview-only achievement ledger. It never decides lesson access, grading or completion.
const fs=require('node:fs'),crypto=require('node:crypto');
const goals=[{goal:1,title:'はじめの一歩'},{goal:3,title:'配信のたまご'},{goal:5,title:'ステップアップ'},{goal:10,title:'学びの探検家'}];
function userKey(identity){return identity.id&&identity.created_at?String(identity.id)+'@'+new Date(identity.created_at).toISOString():identity.username;}
function summary(user){const count=Object.keys(user.earned).length;return {count,xp:count*100,level:Math.floor(count/5)+1,badges:goals.filter(x=>count>=x.goal)};}
function reconcile(user,rows,{silent=false,now=new Date().toISOString()}={}){
 const receipts=[];
 for(const row of rows){const key=row.created_at?String(row.id)+'@'+new Date(row.created_at).toISOString():String(row.id);if(user.earned[key])continue;
  const before=summary(user);user.earned[key]={lessonId:Number(row.id),title:row.title,at:now,baseline:silent};const after=summary(user);
  if(!silent){const receipt={id:'lesson:'+row.id+':'+crypto.createHash('sha256').update(key).digest('hex').slice(0,12),lessonId:Number(row.id),title:row.title,xp:100,levelBefore:before.level,levelAfter:after.level,badges:after.badges.filter(x=>!before.badges.some(b=>b.goal===x.goal)),first:before.count===0,retry:Number(row.quiz_failed_attempts)>0,at:now,shown:false};user.receipts[receipt.id]=receipt;receipts.push(receipt);
   if(receipt.first)event(user,'first_learning_completed','first-learning',now,{lessonId:receipt.lessonId});
  }
 }
 return receipts;
}
function event(user,name,key,at,detail={}){if(user.events[key])return false;user.events[key]={name,at,...detail};return true;}
class JourneyStore{
 constructor(file,{clock=()=>new Date().toISOString()}={}){this.file=file;this.clock=clock;this.tail=Promise.resolve();if(fs.existsSync(file)&&fs.lstatSync(file).isSymbolicLink())throw Error('Preview journey file must not be a link');this.data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{version:1,users:{}};if(this.data.version!==1||!this.data.users)throw Error('Unsupported preview journey store');}
 transaction(fn){const run=this.tail.then(async()=>{const draft=structuredClone(this.data),result=await fn(draft,this.clock());const tmp=this.file+'.writing';fs.writeFileSync(tmp,JSON.stringify(draft,null,2),{mode:0o600});fs.renameSync(tmp,this.file);this.data=draft;return structuredClone(result);});this.tail=run.catch(()=>{});return run;}
 ensure(identity,rows){return this.transaction((data,now)=>{const key=userKey(identity);let user=Object.hasOwn(data.users,key)?data.users[key]:null;
  // Adopt the earlier preview format without dropping its recorded achievements.
  if(!user&&key!==identity.username&&Object.hasOwn(data.users,identity.username)&&!data.users[identity.username].identity){user=data.users[identity.username];delete data.users[identity.username];Object.defineProperty(data.users,key,{value:user,writable:true,enumerable:true,configurable:true});}
  if(!user){user={createdAt:now,isNew:identity.username==='demo_start',guide:{status:'not_started',step:0},earned:{},receipts:{},events:{}};Object.defineProperty(data.users,key,{value:user,writable:true,enumerable:true,configurable:true});reconcile(user,rows,{silent:true,now});}user.identity=key;return user;});}
 award(username,rows){return this.transaction((data,now)=>{const user=data.users[username];if(!user)throw Error('Journey not initialized');reconcile(user,rows,{now});return user;});}
 guide(username,action,step){return this.transaction((data,now)=>{const user=data.users[username];if(!user)throw Error('Journey not initialized');const guide=user.guide;
  if(['completed','skipped'].includes(guide.status))return user;
  if(action==='start'){guide.status='started';event(user,'onboarding_started','guide:start',now);}
  if(action==='step'&&guide.status==='started')guide.step=Math.max(guide.step,Math.min(1,step));
  if(['complete','skip'].includes(action)){guide.status=action==='complete'?'completed':'skipped';event(user,action==='complete'?'onboarding_completed':'onboarding_skipped','guide:outcome',now);}
  return user;
 });}
 record(username,name,key,detail={}){return this.transaction((data,now)=>{const user=data.users[username];if(!user)throw Error('Journey not initialized');event(user,name,key,now,detail);return user;});}
 shown(username,id){return this.transaction((data,now)=>{const user=data.users[username],receipt=user?.receipts[id];if(!receipt)return user;if(!receipt.shown){receipt.shown=true;event(user,'achievement_result_shown','result:'+id,now,{lessonId:receipt.lessonId});}return user;});}
}
module.exports={JourneyStore,summary,reconcile,goals,event,userKey};
