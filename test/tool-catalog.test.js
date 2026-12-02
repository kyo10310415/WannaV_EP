const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('一覧カードから専用相談ページへ進み、既存チャットJSと履歴APIを維持する',()=>{
  const catalog=read('views/tools.html'),chat=read('views/obs-master.html'),server=read('server.js');
  assert.match(catalog,/href="\/tools\/obs-master"/);assert.match(catalog,/src="\/images\/tools\/obs-master.webp"/);
  assert.doesNotMatch(catalog,/id="chat-form"|src="\/js\/tools\.js(?:\?v=[\w-]+)?"/);assert.match(chat,/id="chat-form"/);assert.match(chat,/src="\/js\/tools\.js(?:\?v=[\w-]+)?"/);
  assert.match(chat,/href="\/tools"/);assert.match(server,/app.get\('\/tools\/obs-master'/);
  const image=fs.readFileSync(path.join(__dirname,'../public/images/tools/obs-master.webp'));
  assert.equal(image.toString('ascii',0,4),'RIFF');assert.equal(image.toString('ascii',8,12),'WEBP');
});
test('未ログイン・初回変更・不正権限・取得失敗ではカードを表示しない',async()=>{
  const code=fs.readFileSync(path.join(__dirname,'../public/js/tool-catalog.js'),'utf8');
  async function run(token,user,ok=true){const catalog={hidden:true,addEventListener(){}},status={textContent:''},location={href:'/tools'};let calls=0;
    vm.runInNewContext(code,{localStorage:{getItem:()=>token},window:{location},document:{getElementById:id=>id==='tool-catalog'?catalog:status},
      fetch:async()=>{calls++;return {ok,json:async()=>user};}});
    await new Promise(resolve=>setImmediate(resolve));return {catalog,status,location,calls};}
  const guest=await run(null,{});assert.equal(guest.location.href,'/');assert.equal(guest.calls,0);
  for(const role of ['生徒','管理者','クルー','セールス']) assert.equal((await run('test',{role})).catalog.hidden,false);
  assert.equal((await run('test',{role:'生徒',needsPasswordChange:true})).location.href,'/');
  assert.equal((await run('test',{role:'unknown'})).catalog.hidden,true);
  assert.equal((await run('test',{},false)).catalog.hidden,true);
});

test('6枚のカードで個別のプロンプトをコピーし、ChatGPTを直接開ける',async()=>{
  const catalog=read('views/tools.html');
  const cards=[...catalog.matchAll(/<article class="tool-catalog-card">([\s\S]*?)<\/article>/g)].map(match=>match[1]);
  assert.equal(cards.length,6);
  const listeners={};
  const status={textContent:''};
  const copied=[];
  let requests=0;
  const elements={
    'tool-catalog':{hidden:true,addEventListener:(event,handler)=>{listeners[event]=handler;}},
    'catalog-status':status,
    'tool-prompt-dialog':{open:false,showModal(){this.open=true;}},
    'tool-prompt-text':{value:'',focus(){this.focused=true;},select(){this.selected=true;}},
  };
  const navigator={clipboard:{writeText:async text=>{copied.push(text);}}};
  const context=vm.createContext({
    localStorage:{getItem:()=>'test'},document:{getElementById:id=>elements[id]},navigator,
    fetch:async()=>{requests++;return {ok:true,json:async()=>({role:'生徒'})};},
  });
  vm.runInContext(read('public/js/tool-chatgpt-prompts.js'),context);
  vm.runInContext(read('public/js/tool-catalog.js'),context);
  await new Promise(resolve=>setImmediate(resolve));
  const click=key=>listeners.click({target:{closest:()=>({dataset:{prompt:key},parentElement:{querySelector:()=>status}})}});
  for(const card of cards){
    const [,key]=card.match(/data-prompt="([^"]+)"/);
    const [,title]=card.match(/<h2 id="[^"]+">([^<]+)<\/h2>/);
    assert.ok(card.includes('href="/tools/'+key+'"'));
    assert.match(card,/href="https:\/\/chatgpt\.com\/" target="_blank" rel="noopener noreferrer"/);
    await click(key);
    assert.ok(copied.at(-1).includes(title));
    assert.match(copied.at(-1),/APIキー/);
    assert.equal(status.textContent,'コピーしました。');
  }
  assert.equal(new Set(copied).size,6);
  assert.equal(requests,1);

  navigator.clipboard.writeText=async()=>{throw new Error('Clipboard unavailable');};
  await click('kanau');
  assert.equal(status.textContent,'');
  assert.equal(elements['tool-prompt-dialog'].open,true);
  assert.equal(elements['tool-prompt-text'].value,copied[3]);
  assert.equal(elements['tool-prompt-text'].focused,true);
  assert.equal(elements['tool-prompt-text'].selected,true);
});
