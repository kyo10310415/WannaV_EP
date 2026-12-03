const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const journey=require('../public/js/student-journey');
test('称号は現在の完了件数で判定し、未達・再描画・完了取消を正しく反映する',()=>{
  const lessons=Array.from({length:5},()=>Object.freeze({completed:true}));
  const badges=journey.milestones(lessons);
  assert.deepEqual(badges.map(x=>x.earned),[true,true,true,false]);
  assert.deepEqual(badges.map(x=>x.current),[1,3,5,5]);
  assert.deepEqual(journey.milestones(lessons),badges);
  assert.equal(journey.milestones([{completed:false,watch_percent:100}])[0].earned,false);
  assert.equal(journey.milestones([]).every(x=>!x.earned),true);
});
test('マップは元の教材ID・解禁判定を使用し、一覧を隠さず最初から開く',()=>{
  const code=fs.readFileSync(require.resolve('../public/js/student-journey'),'utf8');
  assert.match(code,/items\.get\(card\.getAttribute\('data-lesson-id'\)\)/);
  assert.match(code,/map\.hidden=false/);
  assert.match(code,/item && item\.can_access===true\?'a':'div'/);
  assert.doesNotMatch(code,/container\.hidden|\.completed\s*=(?!=)|\.can_access\s*=(?!=)/);
});
test('経験値は現在の完了件数だけに対応し、閲覧・再描画では増えない',()=>{
  const items=Object.freeze([Object.freeze({completed:true}),Object.freeze({completed:false,watch_percent:100})]);
  assert.deepEqual(journey.growth(items),{completed:1,xp:100,level:1,toNext:400,percent:20});
  assert.deepEqual(journey.growth(items),journey.growth(items));
  assert.equal(journey.growth(Array.from({length:5},()=>({completed:true}))).level,2);
  assert.equal(journey.growth([]).xp,0);
});
test('学習状態は既存のアクセス・完了・視聴・受験記録だけから表示する',()=>{
  assert.equal(journey.state({completed:true,can_access:false}).key,'locked');
  assert.match(journey.state({completed:true,can_access:false}).label,/完了記録あり/);
  assert.equal(journey.state({completed:true,can_access:true}).key,'done');
  assert.equal(journey.state({watch_percent:12,can_access:true}).key,'active');
  assert.equal(journey.state({can_access:true},{quiz_attempts:1}).key,'active');
  assert.equal(journey.state({last_watched_at:'2026-10-16',can_access:true}).key,'opened');
  assert.equal(journey.state({can_access:true}).key,'new');
});
test('再開先は閲覧可能・未完了だけ。元の順番・進捗を書き換えない',()=>{
  const lessons=Object.freeze([Object.freeze({id:1,can_access:false,last_watched_at:'2026-10-20'}),
    Object.freeze({id:2,can_access:true,completed:true}),Object.freeze({id:3,can_access:true,last_watched_at:'2026-10-10'}),
    Object.freeze({id:4,can_access:true,last_watched_at:'2026-10-16'})]);
  assert.equal(journey.recommendation(lessons).lesson.id,4);
  assert.equal(journey.recommendation([{id:1,can_access:true},{id:2,can_access:true}]).lesson.id,1);
  assert.equal(journey.recommendation([{id:1,can_access:false}]).lesson,null);
  assert.equal(journey.recommendation([]).lesson,null);
});
function dom() {
  const hosts={};
  function node(tag='div') {return {tag,children:[],hidden:true,className:'',textContent:'',attributes:{},style:{},
    append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;},setAttribute(k,v){this.attributes[k]=v;},querySelector(){return null;},querySelectorAll(){return [];}};}
  for(const id of ['student-journey-home','lessons-container']) hosts[id]=node();
  const classes=[];const document={body:{classList:{add:name=>classes.push(name)}},createElement:node,getElementById:id=>hosts[id] || null};
  const context={window:{},document};vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/student-journey'),'utf8'),context);
  return {api:context.window.StudentJourney,document,hosts,classes};
}
test('生徒以外のDOMとスタイルは触らず、例外・未着手・全完了でも既存操作を妨げない',()=>{
  const {api,document,hosts,classes}=dom();
  for(const role of ['管理者','クルー','セールス']) api.dashboard({role},[],{});
  assert.equal(classes.length,0);assert.equal(hosts['student-journey-home'].hidden,true);
  api.dashboard({role:'生徒'},[],{});assert.match(hosts['student-journey-home'].children[0].children[2].textContent,/まだありません/);
  api.dashboard({role:'生徒'},[{id:1,title:'教材',completed:true,can_access:true}],{stats:{completed_lessons:1},courseStats:[{course_title:'コース',total_lessons:1,completed_lessons:1}]});
  assert.match(hosts['student-journey-home'].children[0].children[2].textContent,/すべて完了/);
  const count=hosts['student-journey-home'].children.length;
  api.dashboard({role:'生徒'},[{id:1,title:'教材',completed:true,can_access:true}],{stats:{completed_lessons:1},courseStats:[{course_title:'コース',total_lessons:1,completed_lessons:1}]});
  assert.equal(hosts['student-journey-home'].children.length,count);
  document.getElementById=()=>{throw new Error('render failure');};assert.doesNotThrow(()=>api.dashboard({role:'生徒'},[],{}));
});
test('追加表示は書き込み・効果音・新API・永続化を持たず、既存完了後にだけ結果を受け取る',()=>{
  const code=fs.readFileSync(require.resolve('../public/js/student-journey'),'utf8');
  assert.doesNotMatch(code,/fetch\(|localStorage|sessionStorage|new Audio|\.play\(|XMLHttpRequest/);
  const lesson=fs.readFileSync(require.resolve('../views/lesson.html'),'utf8');
  assert.match(lesson,/response\.ok && typeof result\.passed==='boolean'/);
  const css=fs.readFileSync(require.resolve('../public/css/student-journey.css'),'utf8');
  assert.match(css,/prefers-reduced-motion/);assert.match(css,/focus-visible/);
});
test('生徒の選択肢はEnter/Spaceで元のクリックだけを呼び、イベントを重複登録しない',()=>{
  const {api,document}=dom();let count=0,handler,selected=false,bindings=0;
  const option={dataset:{},attributes:{},classList:{contains:()=>selected},setAttribute(k,v){this.attributes[k]=v;},
    addEventListener(name,fn){bindings++;handler=fn;},click(){count++;}};
  document.querySelectorAll=()=>[option];
  api.quiz({role:'管理者'});assert.equal(bindings,0);
  api.quiz({role:'生徒'});api.quiz({role:'生徒'});assert.equal(bindings,1);assert.equal(option.tabIndex,0);
  handler({key:'Enter',preventDefault(){}});handler({key:' ',preventDefault(){}});handler({key:'Escape',preventDefault(){}});assert.equal(count,2);
  selected=true;api.quiz({role:'生徒'});assert.equal(option.attributes['aria-pressed'],'true');
});

test('画像ホームも既存の再開先だけへ進み、空・全完了・不正IDは一覧へ戻す',()=>{
  const {api,hosts}=dom();
  function quest(){const scene=hosts['student-journey-home'].children.find(x=>x.className==='game-home');return scene.children.find(x=>x.className==='game-actions').children[0];}
  api.dashboard({role:'生徒'},[{id:1,can_access:false},{id:2,can_access:true,last_watched_at:'2026-11-17'}],{});
  assert.equal(quest().href,'/lesson/2');
  for(const lessons of [[],[{id:1,can_access:false}],[{id:1,can_access:true,completed:true}],[{id:'oops',can_access:true}]]){
    api.dashboard({role:'生徒'},lessons,{});assert.equal(quest().href,'/dashboard#lessons-container');
  }
});

test('ホーム周辺はミッション・イベント・マイページに絞り、ツールと実績は下部ナビへ集約する',()=>{
 const {api,hosts}=dom();api.dashboard({role:'生徒'},[],{});
 const scene=hosts['student-journey-home'].children.find(x=>x.className==='game-home');
 const menu=scene.children.find(x=>x.className==='game-menu');
 assert.deepEqual(Array.from(menu.children,x=>x.href),['#journey-mission','#portal-links','#studio-profile']);
});
