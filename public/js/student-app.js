(() => {
 const icons={home:'⌂',learn:'▷',tools:'✧',special:'◇',titles:'☆'};
 function node(tag,text,cls){const el=document.createElement(tag);if(text)el.textContent=text;if(cls)el.className=cls;return el;}
 function screenInfo(){
  const path=location.pathname,hash=location.hash;
  if(path==='/tools')return {key:'roster',art:'tools',title:'サポートラウンジ',detail:'AIツール / 頼れるパートナーを選ぼう',speech:'制作も配信も、ひとりで悩まなくて大丈夫。相談したい相手を選んでね。'};
  if(path.startsWith('/tools/'))return {key:'chat',art:'tools',title:document.title.split(' - ')[0],detail:'相談ルーム / 一緒に解決のヒントを探そう',speech:'相談の続きはそのまま入力してOK。別の話題なら「新しい相談」からはじめよう。'};
  if(path.startsWith('/lesson/'))return {key:'lesson',art:'learn',title:'クエストに挑戦',detail:'レッスン / 動画・教材・小テスト',speech:'あせらず、ひとつずつ。教材を確認して、今回のゴールに挑戦しよう！'};
  if(path==='/special-contents')return {key:'special',art:'special',title:'スペシャルルーム',detail:'スペシャルコンテンツ / 活動のヒントを発見',speech:'気になるテーマを見つけたら、さっそくのぞいてみよう。'};
  if(hash==='#journey-titles')return {key:'titles',art:'titles',title:'称号コレクション',detail:'実績 / キミが積み重ねた学びの証',speech:'クリアしたレッスンが、キミの成長の証。今までの一歩を振り返ろう！'};
  if(hash==='#studio-profile')return {key:'profile',art:'profile',title:'マイスタジオ',detail:'マイページ / 予約・キャラクター・成長の記録',speech:'今月の予定や活動の記録はここでチェック。キミのペースで進もう。'};
  if(hash==='#portal-links')return {key:'events',art:'events',title:'イベントゲート',detail:'イベント / ぶっちゃけVtuber・クラスレッスン',speech:'みんなと学ぶ時間も楽しもう！ 参加先のリンクはこちら。'};
  if(hash==='#journey-mission')return {key:'missions',art:'mission',title:'ミッションボード',detail:'学習の目標 / 小さな達成を重ねよう',speech:'新しい必須課題はないよ。いつものレッスンで、自分のペースで目指そう。'};
  return {key:'learn',art:'learn',title:'クエストボード',detail:'コース・レッスン / 次のステージを選ぼう',speech:'挑戦できるステージから進もう。クリアした教材は、いつでも復習できるよ。'};
 }
 function screenShell(){
  const container=document.querySelector('.container');if(!container || !container.before)return ()=>{};
  const shell=node('div',null,'studio-page-shell');
  const companion=node('aside',null,'studio-companion');companion.setAttribute('aria-label','ナビゲーターのヒント');
  const portrait=node('div',null,'studio-companion-portrait'),image=node('img');image.src='/images/student-studio/navigator.webp';image.alt='';image.loading='lazy';image.decoding='async';image.setAttribute('aria-hidden','true');portrait.append(image);
  const speech=node('div',null,'studio-companion-speech'),hint=node('p');speech.append(node('small','STUDIO NAVIGATOR'),hint);companion.append(portrait,speech);
  const heading=node('header',null,'studio-screen-heading'),emblem=node('span',null,'game-art studio-screen-emblem');emblem.setAttribute('aria-hidden','true');
  const copy=node('div',null,'studio-screen-copy'),title=node('h1'),detail=node('p');copy.append(title,detail);
  const back=node('a','ホームへ','studio-screen-back');back.href='/dashboard';heading.append(emblem,copy,back);
  container.before(shell);shell.append(companion,heading,container);
  for(const [index,image] of [...(container.querySelectorAll?.('.tool-catalog-card img') || [])].entries()){image.loading=index===0?'eager':'lazy';image.decoding='async';}
  return ()=>{const info=screenInfo();shell.setAttribute('data-studio-view',info.key);document.body.setAttribute('data-studio-view',info.key);emblem.setAttribute('data-art',info.art);title.textContent=info.title;detail.textContent=info.detail;hint.textContent=info.speech;};
 }
 function mount(user){
  if(user?.role!=='生徒'||document.getElementById('student-app-nav'))return;
  document.body.classList.add('student-app-mode');
  const header=node('header',null,'app-topbar');const brand=node('a',null,'app-brand');brand.href='/dashboard';brand.append(node('span','W','app-brand-mark'),node('span','WannaV','app-brand-name'));const caption=node('span',location.pathname.startsWith('/tools')?'CREATOR TOOLS':location.pathname.startsWith('/lesson/')?'LEARNING STUDIO':'YOUR CREATOR STUDIO','app-top-caption');header.append(brand,caption);const logout=document.querySelector('.header button[onclick="logout()"]');if(logout){logout.classList.add('app-logout');header.append(logout);}document.body.prepend(header);
  const nav=node('nav',null,'app-bottom-nav');nav.id='student-app-nav';nav.setAttribute('aria-label','生徒メインナビゲーション');
  const items=[['home','ホーム','/dashboard'],['learn','学ぶ','/dashboard#lessons-container'],['tools','ツール','/tools'],['special','特別室','/special-contents'],['titles','実績','/dashboard#journey-titles']];
  for(const [key,label,href]of items){const a=node('a',null,'app-nav-item');a.href=href;const icon=node('span',icons[key],'app-nav-icon');icon.setAttribute('aria-hidden','true');a.append(icon,node('span',label));const active=key==='tools'?location.pathname.startsWith('/tools'):key==='special'?location.pathname==='/special-contents':key==='learn'?location.pathname.startsWith('/lesson/')||(location.pathname==='/dashboard'&&location.hash==='#lessons-container'):key==='titles'?location.hash==='#journey-titles':location.pathname==='/dashboard'&&!location.hash;if(active){a.classList.add('is-current');a.setAttribute('aria-current','page');}nav.append(a);}
  for(const [index,key] of ['home','learn','tools','special','titles'].entries()){const art=node('span',null,'game-nav-art game-art');art.setAttribute('data-art',key);art.setAttribute('aria-hidden','true');nav.children[index].append(art);}
  document.body.append(nav);
  const description=document.querySelector('.tool-intro>p:not([id])');if(description){const about=node('details',null,'tool-about'),summary=node('summary','このツールについて');description.before(about);about.append(summary,description);}
  const updateScreen=screenShell();
  function updateTabs(){const tab=location.hash==='#lessons-container'?'learn':location.hash==='#journey-titles'?'titles':location.hash==='#portal-links'?'events':location.hash==='#journey-mission'?'missions':location.hash==='#studio-profile'?'profile':'home';document.body.setAttribute('data-app-tab',tab);document.body.setAttribute('data-app-screen',location.pathname==='/dashboard'?'dashboard':'other');updateScreen();for(const link of nav.children){const selected=location.pathname==='/dashboard'?link.href.endsWith(tab==='learn'?'#lessons-container':tab==='titles'?'#journey-titles':'/dashboard'):location.pathname.startsWith('/tools')?link.href.endsWith('/tools'):location.pathname==='/special-contents'?link.href.endsWith('/special-contents'):location.pathname.startsWith('/lesson/')?link.href.endsWith('#lessons-container'):false;link.classList.toggle('is-current',selected);if(selected)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}}
  updateTabs();window.addEventListener?.('hashchange',()=>{updateTabs();const target=document.querySelector('.studio-page-shell') || document.getElementById(location.hash.slice(1));target?.scrollIntoView?.({block:'start'});});
 }
 window.StudentApp={mount(user){try{mount(user);}catch(_){const logout=document.querySelector?.('.app-topbar .app-logout'),original=document.querySelector?.('.header .header-content');if(logout&&original)original.append(logout);document.querySelector?.('.app-topbar')?.remove?.();document.getElementById('student-app-nav')?.remove?.();document.body.classList.remove?.('student-app-mode');}}};
})();
