const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function setup(role){const nodes=[];const make=(tag)=>({tag,children:[],attributes:{},classList:{add(){},toggle(){}},append(...v){this.children.push(...v)},setAttribute(k,v){this.attributes[k]=v},removeAttribute(k){delete this.attributes[k]}});const body=make('body');body.classList={add(value){nodes.push(value)}};body.prepend=node=>body.children.unshift(node);const document={body,createElement:make,querySelector:()=>null,getElementById:id=>body.children.find(x=>x.id===id)};const context={document,window:{},location:{pathname:'/dashboard',hash:''}};vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/student-app'),'utf8'),context);context.window.StudentApp.mount({role});return {body,context,nodes};}
test('アプリUIは生徒限定で、スタッフには追加DOMを作らない',()=>{for(const role of ['管理者','クルー','セールス']){const h=setup(role);assert.equal(h.body.children.length,0);assert.equal(h.nodes.length,0);}});
test('下部ナビは既存の画面・アンカーだけを使い、重複しない',()=>{const h=setup('生徒');const nav=h.body.children.find(x=>x.id==='student-app-nav');assert.deepEqual(nav.children.map(x=>x.href),['/dashboard','/dashboard#lessons-container','/tools','/special-contents','/dashboard#journey-titles']);assert.equal(nav.children[0].attributes['aria-current'],'page');h.context.window.StudentApp.mount({role:'生徒'});assert.equal(h.body.children.length,2);});
test('新しい外枠は保存・通信・学習判定を行わず、各ツールで認証後だけ適用する',()=>{const code=fs.readFileSync(require.resolve('../public/js/student-app'),'utf8');assert.doesNotMatch(code,/fetch\(|localStorage|sessionStorage|\.can_access\s*=|\.completed\s*=/);for(const name of ['tools','obs-master','vtube-studio-master','streaming-gear','kanau','youtube-analyst','youtube-game-strategy']){const html=fs.readFileSync(require.resolve('../views/'+name+'.html'),'utf8');assert.match(html,/student-app.css/);assert.match(html,/student-app.js/);}});

test('外枠の描画エラーは既存の画面処理へ伝播しない',()=>{const h=setup('管理者');h.context.document.createElement=()=>{throw new Error('render failure')};assert.doesNotThrow(()=>h.context.window.StudentApp.mount({role:'生徒'}));});

test('ホーム内の既存情報メニューは専用表示へ切り替わりホームへ戻れる',()=>{
 const h=setup('生徒');let onHash;
 h.context.window.addEventListener=(event,fn)=>{if(event==='hashchange')onHash=fn;};
 // Recreate the shell so the test can exercise the actual hash handler.
 h.body.children=[];h.context.window.StudentApp.mount({role:'生徒'});
 for(const [hash,tab] of [['#studio-profile','profile'],['#portal-links','events'],['#journey-mission','missions'],['#lessons-container','learn'],['#journey-titles','titles'],['','home']]){
  h.context.location.hash=hash;onHash();assert.equal(h.body.attributes['data-app-tab'],tab);assert.equal(h.body.attributes['data-app-screen'],'dashboard');
 }
});

test('ゲーム画面は既存のコンテナと操作ノードを移動して使い、複製や置き換えをしない',()=>{
 const h=setup('管理者');let wrapper;
 const input={id:'tool-text',value:'入力中の相談'};
 const container={children:[input],before(node){wrapper=node;}};
 h.context.document.title='OBSマスター - WannaV ポータル';
 h.context.document.querySelector=selector=>selector==='.container'?container:null;
 h.context.location.pathname='/tools/obs-master';
 h.context.window.StudentApp.mount({role:'生徒'});
 assert.equal(wrapper.attributes['data-studio-view'],'chat');
 assert.equal(wrapper.children[2],container);assert.equal(container.children[0],input);assert.equal(input.value,'入力中の相談');
 assert.equal(wrapper.children[1].children[1].children[0].textContent,'OBSマスター');
});
