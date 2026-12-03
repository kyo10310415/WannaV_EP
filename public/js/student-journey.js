(function (root) {
  // Read-only presentation. Access, completion and grading remain server-owned.
  function state(lesson, record = {}) {
    if (lesson.can_access !== undefined && lesson.can_access !== true)
      return {key:'locked',label:lesson.completed ? '🔒 ロック中（完了記録あり）' : '🔒 ロック中'};
    if (lesson.completed === true) return {key:'done',label:'✅ 完了'};
    if (Number(lesson.watch_percent)>0 || Number(record.quiz_attempts)>0) return {key:'active',label:'▶ 学習中'};
    if (lesson.last_watched_at || record.last_watched_at) return {key:'opened',label:'📖 閲覧記録あり・未完了'};
    return {key:'new',label:'○ 未着手'};
  }
  function recommendation(lessons) {
    const available=lessons.filter(item=>item.can_access===true && item.completed!==true);
    const recent=available.filter(item=>Number.isFinite(Date.parse(item.last_watched_at)))
      .slice().sort((a,b)=>Date.parse(b.last_watched_at)-Date.parse(a.last_watched_at))[0];
    return {lesson:recent || available[0] || null,resuming:Boolean(recent)};
  }
  function el(tag,text,className) {
    const node=document.createElement(tag);if(text!==undefined) node.textContent=text;if(className) node.className=className;return node;
  }
  // XP is a view of current confirmed progress, never a second completion ledger.
  function growth(lessons) {
    const completed=lessons.filter(item=>item.completed===true).length;
    const xp=completed*100;
    return {completed,xp,level:Math.floor(xp/500)+1,toNext:500-xp%500,percent:xp%500/5};
  }
  function milestones(lessons) {
    const count=growth(lessons).completed;
    return [{icon:'🌱',title:'はじめの一歩',goal:1},{icon:'🎙',title:'配信のたまご',goal:3},
      {icon:'🚀',title:'ステップアップ',goal:5},{icon:'💎',title:'学びの探検家',goal:10}]
      .map(item=>({...item,current:Math.min(count,item.goal),earned:count>=item.goal}));
  }
  function missions(host,lessons) {
    const deck=el('section',undefined,'journey-missions');deck.setAttribute('aria-label','クエストと称号');
    const value=growth(lessons),next=milestones(lessons).find(item=>!item.earned && item.goal<=lessons.length);
    const title=value.completed>=10?'学びの探検家':value.completed>=5?'ステップアップ':value.completed>=3?'配信のたまご':value.completed?'はじめの一歩':'デビュー準備中';
    const quest=el('div',undefined,'journey-quest');quest.append(el('span','SIDE QUEST / あなたのペースでOK','journey-eyebrow'),el('h3',next ? next.title+'を目指そう！':'ここまでの冒険、ナイス！'),
      el('p',next ? 'レッスンを'+next.goal+'件クリアしよう。あと'+(next.goal-value.completed)+'件で称号の目標に到達！':'今取り組めるレッスンを、自分のペースで楽しもう。クリア済みの教材は何度でも復習してOK！'));
    const collection=el('div',undefined,'journey-collection');collection.append(el('span','TITLE COLLECTION / 称号コレクション','journey-eyebrow'),el('h3','いまの称号：'+title));
    const badges=el('div',undefined,'journey-trophies');
    for(const item of milestones(lessons)) {
      const trophy=el('div',undefined,'journey-trophy '+(item.earned?'is-earned':'is-upcoming'));
      trophy.append(el('span',item.earned?item.icon:'◇','journey-trophy-icon'),el('strong',item.title),el('small',item.goal>lessons.length
        ? '教材が増えたら挑戦！ / '+item.goal+'件目標'
        : (item.earned?'達成！ ':'あと'+(item.goal-item.current)+'件 · ')+item.current+'/'+item.goal+'レッスン'));
      badges.append(trophy);
    }
    collection.id='journey-titles';collection.append(badges,el('small','称号とXPは現在の通常レッスンの完了記録から表示するよ。教材追加・削除や再受験で記録が変わると再計算されるよ。'));
    quest.id='journey-mission';deck.append(quest,collection);host.append(deck);
  }
  function studio(host,lessons) {
    const value=growth(lessons);
    const room=el('section',undefined,'journey-studio');room.setAttribute('aria-label','あなたの配信スタジオ');
    const guide=el('div',undefined,'journey-guide');
    const scenery=el('div',undefined,'journey-scenery');scenery.setAttribute('aria-hidden','true');
    scenery.append(el('span',undefined,'journey-orbit journey-orbit-one'),el('span',undefined,'journey-orbit journey-orbit-two'),
      el('span','✦','journey-scene-star'),el('span',undefined,'journey-screen journey-screen-left'),el('span',undefined,'journey-screen journey-screen-right'));
    guide.append(scenery);
    const avatar=el('div','• •','journey-guide-avatar');avatar.setAttribute('aria-hidden','true');
    guide.append(avatar,el('span','STUDIO NAVI','journey-eyebrow'));
    const speech=el('div',undefined,'journey-guide-speech');
    speech.append(el('h3','おかえり！ キミの出番だよ。'),el('p',value.completed
      ? 'ここまでの積み重ね、ナイス！ 次はどんなスキルを手に入れよう？'
      : 'はじめまして、相棒！ ひとつずつ学んで、キミらしい配信スタイルを見つけよう。'));
    room.append(guide,speech);
    const level=el('div',undefined,'journey-level');
    level.append(el('span','LEARNING LEVEL','journey-eyebrow'),el('strong','Lv. '+value.level),el('span',value.xp+' XP · '+value.completed+'ステージ完了'));
    const meter=el('div',undefined,'journey-xp');meter.setAttribute('role','progressbar');meter.setAttribute('aria-label','次のレベルまでの学習経験値');meter.setAttribute('aria-valuemin','0');meter.setAttribute('aria-valuemax','500');meter.setAttribute('aria-valuenow',String(value.xp%500));
    const fill=el('span');fill.style.width=value.percent+'%';meter.append(fill);
    level.append(meter,el('small','次のレベルまで '+value.toNext+' XP！ 通常レッスン1件クリア＝100 XP。レベルは解禁・合否には影響しないよ。'));
    room.append(level);host.append(room);
  }
  function stageMap(user,lessons,container) {
    if(!student(user) || !container.querySelectorAll) return;
    container.querySelector('.journey-map-shell')?.remove();
    const sections=[...container.querySelectorAll('.course-section')];if(!sections.length) return;
    const cards=[...container.querySelectorAll('.lesson-card')];if(cards.length!==lessons.length) return;
    const items=new Map(lessons.map(item=>[String(item.id),item]));
    const shell=el('section',undefined,'journey-map-shell');shell.setAttribute('aria-label','学習ステージマップ');
    shell.append(el('h3','🪐 次のステージへ / 学習マップ'),el('p','光っているステージが次のおすすめ！ コースのルールはそのまま、好きな表示で進もう。'));
    const toggle=el('button','マップを閉じる','journey-map-toggle');toggle.type='button';toggle.setAttribute('aria-expanded','true');
    const map=el('div',undefined,'journey-map');map.hidden=false;map.id='journey-stage-map';toggle.setAttribute('aria-controls',map.id);
    toggle.addEventListener('click',()=>{map.hidden=!map.hidden;toggle.setAttribute('aria-expanded',String(!map.hidden));toggle.textContent=map.hidden?'マップを開く':'マップを閉じる';});
    const next=recommendation(lessons).lesson;
    for(const [index,section] of sections.entries()) {
      const chapter=el('div',undefined,'journey-chapter');
      chapter.append(el('span','CHAPTER '+String(index+1).padStart(2,'0'),'journey-eyebrow'),el('h4',section.querySelector('.course-section-title')?.textContent || 'コース'));
      const stages=el('ol',undefined,'journey-stages');
      for(const card of section.querySelectorAll('.lesson-card')) {
        const item=items.get(card.getAttribute('data-lesson-id'));
        const title=card.querySelector('.lesson-card-title')?.textContent || 'レッスン';
        const li=el('li');
        const value=item ? state(item) : {key:'locked',label:'🔒 ロック中'};
        const stage=el(item && item.can_access===true?'a':'div',undefined,'journey-stage journey-stage-'+value.key);
        if(item && item.can_access===true) stage.href='/lesson/'+Number(item.id);
        if(item && next && String(item.id)===String(next.id)) {stage.className+=' journey-stage-current';stage.setAttribute('aria-current','step');}
        const status=value.key==='done'?'★ CLEAR / 完了':value.key==='locked' ? value.label : value.key==='active'?'▶ PLAYING / 学習中':'▶ 挑戦できるよ';
        stage.append(el('span',value.key==='done'?'★':value.key==='locked'?'🔒':String(stages.children.length+1).padStart(2,'0'),'journey-stage-number'),el('strong',title),el('span',status));
        li.append(stage);stages.append(li);
      }
      chapter.append(stages);map.append(chapter);
    }
    shell.append(toggle,map);container.prepend(shell);
  }
  function student(user) {
    if (user?.role!=='生徒') return false;
    document.body.classList.add('student-journey-mode');window.StudentApp?.mount(user);return true;
  }
  function decorate(user,lessons,container,progress=[]) {
    if(!student(user)) return;
    const cards=[...container.querySelectorAll('.lesson-card')];
    if(cards.length!==lessons.length) return; // Never guess which lesson a card represents.
    const records=new Map(progress.map(record=>[String(record.lesson_id),record]));
    const byId=new Map(lessons.map(item=>[String(item.id),item]));
    const next=recommendation(lessons).lesson;
    cards.forEach((card,index)=>{
      card.querySelector('.journey-state')?.remove();
      const item=byId.get(card.getAttribute?.('data-lesson-id')) || lessons[index];
      const value=state(item,records.get(String(item.id)));
      if(value.key==='locked' && !item.completed && card.querySelector('.lesson-tag-locked')) return;
      if(value.key==='done' && card.querySelector('.thumb-badge-done')) return;
      const nextLabel=next && String(next.id)===String(item.id) ? '・次のクエスト' : '';
      card.append(el('span',value.label+nextLabel,'journey-state journey-state-'+value.key));
    });
  }
  function quiz(user) {
    if(!student(user)) return;
    for(const option of document.querySelectorAll('#quiz-container .quiz-option')) {
      option.tabIndex=0;option.setAttribute('role','button');option.setAttribute('aria-pressed',String(option.classList.contains('selected')));
      if(option.dataset.journeyKeyboard) continue;
      option.dataset.journeyKeyboard='bound';
      option.addEventListener('keydown',event=>{
        if(event.key==='Enter' || event.key===' ') {event.preventDefault();option.click();}
      });
    }
  }
  function gameHome(user,lessons,host) {
    const value=growth(lessons),next=recommendation(lessons);
    const scene=el('section',undefined,'game-home');scene.setAttribute('aria-label','配信スタジオ・ホーム');
    const hud=el('div',undefined,'game-hud');
    const profile=el('div',undefined,'game-profile');profile.append(el('span','W','game-emblem'),el('strong',user.name || 'クリエイター'),el('span','Lv. '+value.level,'game-level'));
    const progress=el('div',undefined,'game-progress');progress.append(el('span','学習クリア '+value.completed+' / '+lessons.length));
    const meter=el('progress');meter.max=lessons.length || 1;meter.value=value.completed;meter.setAttribute('aria-label','通常レッスンの完了数');progress.append(meter);
    hud.append(profile,progress);scene.append(hud);
    const character=el('img',undefined,'game-navigator');character.src='/images/student-studio/navigator.webp';character.alt='';character.decoding='async';character.setAttribute('aria-hidden','true');scene.append(character);
    const menu=el('nav',undefined,'game-menu');menu.setAttribute('aria-label','スタジオメニュー');
    for(const [art,label,href,cls] of [['mission','ミッション','#journey-mission','mission'],['events','イベント','#portal-links','events'],['profile','マイページ','#studio-profile','profile']]) {
      const link=el('a',undefined,'game-menu-link game-menu-'+cls);link.href=href;link.setAttribute('aria-label',label);
      const icon=el('span',undefined,'game-art');icon.setAttribute('data-art',art);icon.setAttribute('aria-hidden','true');link.append(icon,el('strong',label,'game-readable-label'));menu.append(link);
    }
    scene.append(menu);
    const speech=el('div',undefined,'game-speech');speech.append(el('small','STUDIO NAVIGATOR'),el('strong',value.completed?'おかえり！ 今日も一歩、進もう。':'ようこそ！ キミの物語をはじめよう。'),el('span','小さな「できた！」が、未来のキミをつくるよ。'));scene.append(speech);
    const actions=el('div',undefined,'game-actions');
    const valid=next.lesson && Number.isSafeInteger(Number(next.lesson.id)) && Number(next.lesson.id)>0;
    const quest=el('a',undefined,'game-quest');quest.href=valid?'/lesson/'+Number(next.lesson.id):'/dashboard#lessons-container';
    const questArt=el('img',undefined,'game-quest-lettering');questArt.src='/images/student-studio/quest-title.webp';questArt.alt='';questArt.setAttribute('aria-hidden','true');
    quest.append(questArt,el('strong',valid?(next.resuming?'続きから再開しよう':'レッスンをはじめる'):'レッスン一覧を開く','game-readable-label'),el('span',valid?next.lesson.title:!lessons.length?'教材の公開を待っていてね':lessons.every(item=>item.completed===true)?'全レッスンクリア！ 復習もできるよ':'解禁状況をチェックしよう'));actions.append(quest);
    const special=el('a',undefined,'game-special');special.href='/special-contents';special.setAttribute('aria-label','スペシャルコンテンツ');
    const specialArt=el('img');specialArt.src='/images/student-studio/special-banner.webp';specialArt.alt='';specialArt.setAttribute('aria-hidden','true');special.append(specialArt,el('strong','スペシャルコンテンツ','game-readable-label'));actions.append(special);scene.append(actions);host.append(scene);
  }
  function dashboard(user,lessons,data) {
    if(!student(user)) return;
    const host=document.getElementById('student-journey-home');host.replaceChildren();
    const {lesson,resuming}=recommendation(lessons);
    host.append(el('span','NEXT QUEST / 次のレッスン','journey-eyebrow'),el('h3','キミの配信、\n次のステージへ。'));
    if(lesson && Number.isSafeInteger(Number(lesson.id)) && Number(lesson.id)>0) {
      host.append(el('p',resuming ? '前回の続き、ここから遊ぼう！ 学びの冒険を再開しよう。' : 'まずはこのクエストから！ ひとつクリアして、できることを増やそう。'));
      const link=el('a',(resuming ? '▶ クエスト再開 / レッスン：' : '▶ クエスト開始 / レッスン：')+lesson.title,'journey-action');
      link.href='/lesson/'+Number(lesson.id);host.append(link);
    } else host.append(el('p',!lessons.length ? '公開中のレッスンはまだありません。' : lessons.every(item=>item.completed===true)
      ? '公開中のレッスンをすべて完了しています。気になる教材は一覧からいつでも復習できます。'
      : '今は再開できる未完了レッスンがありません。一覧のロック状態をご確認ください。'));
    const badges=el('div',undefined,'journey-achievements');
    if(Number(data.stats?.completed_lessons)>0) badges.append(el('span','🏅 1レッスン以上完了','journey-badge'));
    for(const course of data.courseStats || []) {
      if(Number(course.total_lessons)>0 && Number(course.completed_lessons)===Number(course.total_lessons))
        badges.append(el('span','🌟 '+course.course_title+'：全レッスン完了','journey-badge'));
    }
    if(badges.children.length) {host.append(badges,el('small','実績は現在の確定済み進捗を表示しています。教材追加や再受験後は記録に合わせて更新されます。'));}
    host.hidden=false;
    const copy=el('div',undefined,'journey-hero-copy');copy.append(...host.children);host.replaceChildren(copy);
    studio(host,lessons);const shortcuts=el('nav',undefined,'app-shortcuts');shortcuts.setAttribute('aria-label','学習ショートカット');for(const [title,href,detail]of [['学習を進める','/dashboard#lessons-container','コース・レッスン'],['制作をサポート','/tools','6つのAIツール'],['もっと広げる','/special-contents','スペシャルコンテンツ']]){const link=el('a');link.href=href;link.append(el('strong',title),el('small',detail),el('span','↗'));shortcuts.append(link);}host.append(shortcuts);
    missions(host,lessons);gameHome(user,lessons,host);
    const main=document.querySelector?.('.dashboard-main');if(main) main.prepend(host);
    const heading=document.getElementById('lessons-container')?.parentElement?.querySelector('h2');
    document.getElementById('lessons-container')?.parentElement?.setAttribute?.('data-app-learning','');
    if(heading?.tagName==='H2') heading.textContent='🎮 クエストボード / コース別レッスン';
    decorate(user,lessons,document.getElementById('lessons-container'),data.progress || []);
    stageMap(user,lessons,document.getElementById('lessons-container'));
    if(typeof location!=='undefined'&&['#lessons-container','#journey-titles'].includes(location.hash))(document.querySelector?.('.studio-page-shell') || document.getElementById(location.hash.slice(1)))?.scrollIntoView?.({block:'start'});
    api.previewContext={kind:'dashboard',user,lessons};root?.PreviewJourney?.refresh(api.previewContext);
  }
  function lesson(user,item,questions,confirmed) {
    if(!student(user)) return;
    const completed=typeof confirmed==='boolean' ? confirmed : item.completed===true;
    const back=document.getElementById('lesson-back-link');if(back && !item.is_special_content) back.textContent='🎮 クエストボードへ';
    let host=document.getElementById('student-journey-lesson');
    if(!host) {host=el('section',undefined,'journey-lesson');host.id='student-journey-lesson';host.setAttribute('aria-label','学習の道のり');document.getElementById('video-container').before(host);}
    host.replaceChildren(el('h2','🎮 クエストに挑戦！ / レッスン'),el('p',questions.length
      ? '教材を見る → 小テスト → レッスン完了' : '教材を見る → 完了を記録'));
    host.append(el('p',completed ? '★ クリア済み！ 気になるところは何度でも復習してOK。'
      : questions.length ? '今回のゴールは小テスト合格！ 教材をチェックしたら、小テストで腕試ししよう。'
      : '教材をチェックしたら、完了ボタンでクリアを記録しよう！'));
    let note=document.getElementById('journey-completion-note');
    if(!note) {note=el('p',undefined,'journey-completion-note');note.id='journey-completion-note';document.getElementById('completion-section').append(note);}
    note.textContent=completed ? '🎉 QUEST CLEAR！ ナイスチャレンジ！ できることが、またひとつ増えたね。ダッシュボードから次の冒険へ！' : '';
    api.previewContext={kind:'lesson',user,item,questions,confirmed};root?.PreviewJourney?.refresh(api.previewContext);
  }
  function safe(fn) {return (...args)=>{try{return fn(...args);}catch(_){/* Additions must never interrupt the existing lesson flow. */}};}
  const api={state,recommendation,growth,milestones,dashboard:safe(dashboard),decorate:safe(decorate),lesson:safe(lesson),quiz:safe(quiz)};
  if(typeof module!=='undefined') module.exports=api;
  if(root) root.StudentJourney=api;
})(typeof window!=='undefined' ? window : null);
