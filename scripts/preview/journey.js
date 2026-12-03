const path=require('node:path');
const {JourneyStore,summary,goals,userKey}=require('./journey-store');
function install(app,express,{appRoot,root,mode,db,reset=false}){
 if(process.env.APP_ENV!=='local-preview'||process.env.NODE_ENV!=='test')throw Error('Journey preview requires isolated harness');
 const file=path.join(root,mode+'-journey-state.json');
 if(reset){const fs=require('node:fs');if(fs.existsSync(file)){if(fs.lstatSync(file).isSymbolicLink())throw Error('Unsafe journey reset');fs.unlinkSync(file);}}
 const store=new JourneyStore(file),{auth,checkRole}=require(path.join(appRoot,'src/middleware/auth'));
 const User=require(path.join(appRoot,'src/models/User')),Lesson=require(path.join(appRoot,'src/models/Lesson'));
 async function rows(id){return (await db.query(`SELECT l.id,l.title,l.created_at,up.quiz_failed_attempts FROM user_progress up JOIN lessons l ON l.id=up.lesson_id LEFT JOIN courses c ON c.id=l.course_id WHERE up.user_id=$1 AND up.completed=true AND COALESCE(c.is_special_content,false)=false ORDER BY up.completed_at,l.id`,[id])).rows;}
 async function ensure(req){const identity=await User.findById(req.user.id);const state=await store.ensure(identity,await rows(identity.id));identity.journeyKey=userKey(identity);return {identity,state};}
 async function view(req,state){const lessons=await Lesson.getWithProgress(req.user.id,false,false),available=lessons.filter(x=>x.can_access===true&&x.completed!==true);
  const recent=available.filter(x=>Number.isFinite(Date.parse(x.last_watched_at))).sort((a,b)=>Date.parse(b.last_watched_at)-Date.parse(a.last_watched_at))[0];
  // Same server access contract as the existing lesson list. No alternative unlock rules.
  const next=recent||available[0]||null,earned=summary(state);
  const days=(await db.query("SELECT activity_date::text AS date FROM portal_active_days WHERE user_id=$1 AND activity_date > ($2::timestamptz AT TIME ZONE 'Asia/Tokyo')::date ORDER BY activity_date",[req.user.id,state.createdAt])).rows;
  return {guide:state.guide,isNew:state.isNew,earned,goals,pending:Object.values(state.receipts).filter(x=>!x.shown).slice(-1)[0]||null,next:next?{id:Number(next.id),title:next.title,resuming:!!recent,duration:next.content_type==='video'?Number(next.duration)||null:null}:null,lessonState:!lessons.length?'empty':lessons.every(x=>x.completed===true)?'complete':next?'available':'locked',events:Object.values(state.events),returnDays:days.map(x=>x.date),navigator:{label:'学習ナビゲーター',choices:1}};
 }
 const router=express.Router();router.use(express.json({limit:'4kb'}),auth,checkRole('生徒'));
 router.get('/state',async(req,res)=>{try{const {state}=await ensure(req);res.json(await view(req,state));}catch(_){res.status(503).json({error:'追加の案内を取得できません。通常の学習は利用できます。'});}});
 router.post('/guide',async(req,res)=>{try{const {identity}=await ensure(req),{action,step}=req.body||{};if(!['start','step','complete','skip'].includes(action)||action==='step'&&![0,1].includes(step))return res.sendStatus(400);res.json(await view(req,await store.guide(identity.journeyKey,action,step)));}catch(_){res.sendStatus(503);}});
 router.post('/result-shown',async(req,res)=>{try{const {identity}=await ensure(req);if(typeof req.body?.id!=='string'||!/^lesson:[1-9]\d*:[a-f0-9]{12}$/.test(req.body.id))return res.sendStatus(400);res.json(await view(req,await store.shown(identity.journeyKey,req.body.id)));}catch(_){res.sendStatus(503);}});
 router.post('/action',async(req,res)=>{try{const {identity}=await ensure(req),{kind,lessonId,from}=req.body||{};if(!['mission','guide','next'].includes(kind)||!Number.isSafeInteger(lessonId)||lessonId<1)return res.sendStatus(400);const lessons=await Lesson.getWithProgress(req.user.id,false,false),target=lessons.find(x=>Number(x.id)===lessonId&&x.can_access===true&&x.completed!==true);if(!target)return res.sendStatus(409);if(kind==='next'&&(!Number.isSafeInteger(from)||!Object.values(store.data.users[identity.journeyKey].earned).some(x=>x.lessonId===from)))return res.sendStatus(400);const name=kind==='next'?'next_lesson_opened':'mission_learning_started',key=kind==='next'?`next:${from}:${lessonId}`:`mission:${lessonId}`;await store.record(identity.journeyKey,name,key,{lessonId,source:kind});res.json({ok:true});}catch(_){res.sendStatus(503);}});
 app.use('/api/preview-journey',router);
 app.use('/api/lessons',(req,res,next)=>{
  if(req.method!=='POST'||!/^\/[1-9]\d*\/(quiz|manual-complete)$/.test(req.path))return next();
  auth(req,res,async()=>{if(req.user.role!=='生徒')return next();let identity;
   try{({identity}=await ensure(req));}catch(_){return next();}
   const json=res.json.bind(res);res.json=function(data){res.json=json;const success=res.statusCode<400&&(data?.passed===true||req.path.endsWith('/manual-complete')&&data?.success===true);if(!success)return json(data);
    // Learning has already committed. Ledger failures must not change its response.
    rows(req.user.id).then(list=>store.award(identity.journeyKey,list)).catch(()=>{console.warn('Preview achievement save failed; learning completion preserved');}).then(()=>{if(!res.destroyed&&!res.writableEnded)json(data);}).catch(()=>{});return res;
   };next();
  });
 });
 return store;
}
module.exports={install};
