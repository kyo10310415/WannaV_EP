const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {JourneyStore,summary,userKey}=require('../scripts/preview/journey-store');
const row=(id,extra={})=>({id,title:'教材'+id,created_at:'2026-01-01T00:00:00Z',...extra});
function temporary(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'wannav-journey-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return path.join(root,'state.json');}
test('初回案内は明示した新規cohortだけに表示し、途中・完了・スキップを保存する',async t=>{
 const file=temporary(t),store=new JourneyStore(file);
 assert.equal((await store.ensure({username:'demo_start'},[])).isNew,true);
 assert.equal((await store.ensure({username:'existing'},[])).isNew,false);
 await store.guide('demo_start','start');await store.guide('demo_start','step',1);
 const restarted=new JourneyStore(file);assert.deepEqual(restarted.data.users.demo_start.guide,{status:'started',step:1});
 await restarted.guide('demo_start','complete');await restarted.guide('demo_start','start');await restarted.guide('demo_start','skip');
 assert.equal(restarted.data.users.demo_start.guide.status,'completed');assert.equal(Object.values(restarted.data.users.demo_start.events).filter(x=>x.name==='onboarding_started').length,1);
 await restarted.guide('existing','start');await restarted.guide('existing','skip');assert.equal(restarted.data.users.existing.guide.status,'skipped');
});
test('既存完了は静かに初期化し、新規完了・二重提出・再受験・教材削除・再起動でも冪等',async t=>{
 const file=temporary(t),store=new JourneyStore(file);await store.ensure({username:'existing'},[row(1)]);
 assert.equal(Object.keys(store.data.users.existing.receipts).length,0);assert.equal(Object.keys(store.data.users.existing.events).length,0);
 await Promise.all(Array.from({length:12},()=>store.award('existing',[row(1),row(2,{quiz_failed_attempts:2})])));
 const state=store.data.users.existing;assert.equal(summary(state).xp,200);const receipt=Object.values(state.receipts)[0];assert.equal(receipt.retry,true);assert.equal(receipt.first,false);
 await store.award('existing',[]);assert.equal(summary(state).xp,200);assert.equal(summary(new JourneyStore(file).data.users.existing).xp,200);
 await store.shown('existing',receipt.id);await store.shown('existing',receipt.id);assert.equal(Object.values(store.data.users.existing.events).filter(x=>x.name==='achievement_result_shown').length,1);
});
test('初達成・称号・レベルアップを実際の初クリア件数だけから付与する',async t=>{
 const store=new JourneyStore(temporary(t));await store.ensure({username:'new'},[]);
 await store.award('new',[row(1)]);let user=store.data.users.new;assert.equal(Object.values(user.receipts)[0].first,true);assert.equal(summary(user).badges[0].title,'はじめの一歩');
 await store.award('new',[1,2,3,4,5].map(x=>row(x)));user=store.data.users.new;assert.equal(summary(user).xp,500);assert.equal(summary(user).level,2);assert.equal(Object.values(user.receipts).at(-1).levelAfter,2);
 await store.award('new',[row(5),row(1)]);assert.equal(summary(store.data.users.new).xp,500);
 await store.record('new','mission_learning_started','mission:1');await store.record('new','mission_learning_started','mission:1');assert.equal(Object.values(store.data.users.new.events).filter(x=>x.name==='mission_learning_started').length,1);
});
test('削除後に同じIDが再利用されても教材の作成時刻で区別する',async t=>{
 const store=new JourneyStore(temporary(t));await store.ensure({username:'new'},[]);await store.award('new',[row(8)]);await store.award('new',[row(8,{created_at:'2026-11-18T00:00:00Z'})]);assert.equal(summary(store.data.users.new).xp,200);
});
test('保存失敗では実績を半端に更新せず、既存ファイルも壊さない',async t=>{
 const file=temporary(t),store=new JourneyStore(file);await store.ensure({username:'new'},[]);const original=fs.readFileSync(file,'utf8');fs.mkdirSync(file+'.writing');await assert.rejects(store.award('new',[row(1)]));assert.equal(summary(store.data.users.new).xp,0);assert.equal(fs.readFileSync(file,'utf8'),original);
});
test('ログインID変更では保持し、別の作成日時で再利用したユーザーIDには混ざらない',async t=>{
 const store=new JourneyStore(temporary(t)),identity={id:7,username:'before',created_at:'2026-01-01T00:00:00Z'};
 await store.ensure(identity,[]);await store.award(userKey(identity),[row(1)]);
 assert.equal(summary(await store.ensure({...identity,username:'after'},[])).xp,100);
 assert.equal(summary(await store.ensure({...identity,username:'after',created_at:'2026-11-18T00:00:00Z'},[])).xp,0);
});
test('特殊なログインIDでもオブジェクトのプロトタイプへ書き込まない',async t=>{
 const store=new JourneyStore(temporary(t));await store.ensure({username:'__proto__'},[]);await store.award('__proto__',[row(1)]);assert.equal(summary(store.data.users.__proto__).xp,100);assert.equal(Object.prototype.earned,undefined);
});
test('追加案内の取得失敗・生徒以外では既存UIを変更せず学習を止めない',async()=>{
 const vm=require('node:vm');let requests=0,mutations=0;
 const context={window:{addEventListener(){}},document:{createElement(){mutations++;throw Error('Unexpected mutation');}},Image:class{},localStorage:{getItem:()=>null},fetch:async()=>{requests++;throw Error('Offline');}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/preview-journey'),'utf8'),context);
 await context.window.PreviewJourney.refresh({user:{role:'管理者'}});assert.equal(requests,0);
 await assert.doesNotReject(context.window.PreviewJourney.refresh({user:{role:'生徒'},kind:'dashboard'}));assert.equal(requests,1);assert.equal(mutations,0);
});
test('追加保存と初期化を本番用の起動経路から実行できない',()=>{
 const {execFileSync}=require('node:child_process');
 assert.throws(()=>execFileSync(process.execPath,['scripts/preview/start.js','--mode','candidate','--reset-journey'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,NODE_ENV:'production'},stdio:'pipe'}),error=>String(error.stderr).includes('Local preview cannot run in deployment/CI'));
});
test('CLIの初期化フラグが別チェックアウトのexpress()にも渡る',{timeout:2000},async()=>{
 const vm=require('node:vm');let resolveReset,rejectReset,appEntry;
 const appRoot=path.resolve(__dirname,'alternate-app');
 const reset=new Promise((resolve,reject)=>{resolveReset=resolve;rejectReset=reject;});
 const fakeExpress=()=>({use(){},get(){},listen(){}});
 function mockedRequire(name){
  name=name.replace(/\\/g,'/');
  if(mockedRequire.cache[name])return mockedRequire.cache[name].exports;
  if(name==='node:path'||name==='node:os')return require(name);
  if(name==='node:fs')return {existsSync:()=>false};
  if(name==='node:module')return {Module:{_initPaths(){}},createRequire(entry){
   appEntry=entry;
   return Object.assign(dependency=>mockedRequire('app:'+dependency),{resolve:dependency=>'app:'+dependency});
  }};
  if(name==='./safety')return {privateRoot:x=>x,isolatedEnvironment:()=>({APP_ENV:'local-preview',NODE_ENV:'test'}),blockOutbound(){}};
  if(name==='./fixtures')return {media(){},credentials:()=>[],seed:async()=>{},scenario:async()=>{}};
  if(name==='/mock-pglite')return {PGlite:class{}};
  if(name.endsWith('src/models/schema'))return {createTables:async()=>{}};
  if(name.endsWith('src/utils/notification')||name.endsWith('src/utils/googleDriveCharacters'))return {};
  if(name==='app:express')return fakeExpress;
  if(name==='./traffic')return {install(){}};
  if(name==='./journey')return {install(_app,_express,options){resolveReset(options.reset);}};
  if(name.endsWith('server.js'))return mockedRequire('app:express')();
  throw Error('Unexpected harness dependency: '+name);
 }
 mockedRequire.cache={};mockedRequire.resolve=x=>x;
 vm.runInNewContext(fs.readFileSync(require.resolve('../scripts/preview/start'),'utf8'),{require:mockedRequire,__dirname:path.resolve(__dirname,'../scripts/preview'),console:{log(){},error:(_label,message)=>rejectReset(Error(message))},process:{argv:['node','start.js','--app',appRoot,'--mode','candidate','--reset-journey'],env:{PGLITE_PREVIEW_MODULE:'/mock-pglite'},chdir(){},exit(){rejectReset(Error('Preview startup failed'));}}});
 assert.equal(await reset,true);
 assert.equal(appEntry,path.join(appRoot,'server.js'));
 assert.equal(typeof mockedRequire.cache['app:dotenv'].exports.config,'function');
});
