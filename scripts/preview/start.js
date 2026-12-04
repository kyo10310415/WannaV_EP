// Local-only harness. Never use this start command on a deployed service.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createRequire}=require('node:module');
const {privateRoot,isolatedEnvironment,blockOutbound}=require('./safety');
const fixtures=require('./fixtures');
async function main() {
  const args=process.argv.slice(2),option=name=>args.includes(name) ? args[args.indexOf(name)+1] : null;
  const appRoot=path.resolve(option('--app') || path.join(__dirname,'../..'));
  const appRequire=createRequire(path.join(appRoot,'server.js'));
  const mode=option('--mode') || 'candidate';if(!['candidate','baseline'].includes(mode)) throw new Error('Mode must be candidate or baseline');
  const scenario=option('--scenario') || 'standard';if(!['standard','empty','locked'].includes(scenario))throw Error('Unknown preview scenario');
  const resetJourney=args.includes('--reset-journey');
  const port=Number(option('--port') || (mode==='baseline'?3101:3102));if(!Number.isInteger(port) || port<1024 || port>65535) throw new Error('Invalid local port');
  if(process.env.RENDER || process.env.NODE_ENV==='production' || process.env.CI) throw new Error('Local preview cannot run in deployment/CI');
  const modulePath=process.env.PGLITE_PREVIEW_MODULE || path.join(os.tmpdir(),'wannav-pg-verification/node_modules/@electric-sql/pglite');
  const root=privateRoot(path.resolve(__dirname,'../../../..','wannav-local-preview'));
  const uploads=path.join(root,mode,'uploads');
  if(fs.existsSync(path.dirname(uploads)) && fs.lstatSync(path.dirname(uploads)).isSymbolicLink()) throw new Error('Preview directory must not be a link');
  if(fs.existsSync(uploads) && fs.lstatSync(uploads).isSymbolicLink()) throw new Error('Upload directory must not be a link');
  process.env=isolatedEnvironment(port,uploads);
  // Archived baseline sources reuse already installed dependencies, not a second install.
  process.env.NODE_PATH=path.resolve(__dirname,'../../node_modules');require('node:module').Module._initPaths();
  const {PGlite}=require(modulePath),pg=new PGlite();
  // Serialize client transactions on the embedded, single-connection test database.
  let tail=Promise.resolve();
  async function lock() {const previous=tail;let unlock;tail=new Promise(resolve=>{unlock=resolve;});await previous;return unlock;}
  const db={query:async(sql,params)=>{const unlock=await lock();try{return await pg.query(sql,params);}finally{unlock();}},pool:{connect:async()=>{
    const unlock=await lock();let released=false;return {query:(sql,params)=>pg.query(sql,params),release(){if(!released){released=true;unlock();}}};
  }}};
  const inject=(file,exports)=>{const id=require.resolve(file);require.cache[id]={id,filename:id,loaded:true,exports};};
  inject(path.join(appRoot,'src/config/database.js'),db);
  inject(appRequire.resolve('dotenv'),{config:()=>({parsed:{}})}); // Never read the target app's .env.
  inject(path.join(appRoot,'src/utils/scheduler.js'),{startAllSchedulers:()=>console.log('Preview: all scheduled/sync jobs disabled')});
  fixtures.media(uploads);const accounts=fixtures.credentials(root);
  await require(path.join(appRoot,'src/models/schema')).createTables();
  await fixtures.seed(appRoot,db,accounts,port);
  if(fs.existsSync(path.join(appRoot,'src/services/obsMaster.js')))require('./tools').install(appRoot,uploads);
  require(path.join(appRoot,'src/utils/notification')).sendDiscordNotification=async()=>{};
  const drive=require(path.join(appRoot,'src/utils/googleDriveCharacters'));
  const images=['女性','男性'].flatMap((category,index)=>[1,2].map(number=>({fileId:`preview-${index}-${number}`,fileName:`練習キャラクター${number}.png`,category,mimeType:'image/png'})));
  drive.getCatalogue=async()=>({images,byId:new Map(images.map(image=>[image.fileId,image]))});
  drive.getAllowedImage=async id=>images.find(image=>image.fileId===id) || null;
  drive.streamImage=drive.streamThumbnail=async id=>{const image=await drive.getAllowedImage(id);return image?{image,response:{headers:{'content-type':'image/png'},data:fs.createReadStream(path.join(uploads,'preview.png'))}}:null;};
  const express=appRequire('express');
  function previewExpress(...args) {
    const app=express(...args),origin=`http://127.0.0.1:${port}`;
    app.use((req,res,next)=>{
      if(req.headers.host!==`127.0.0.1:${port}` || (req.headers.origin && req.headers.origin!==origin) || req.headers['sec-fetch-site']==='cross-site') return res.sendStatus(403);
      res.set('X-Preview-Environment','isolated-local');res.set('Cache-Control','no-store');next();
    });
    if(mode==='candidate'){
      require('./traffic').install(app,{appRoot,root});
      require('./journey').install(app,express,{appRoot,root,mode:scenario==='standard'?mode:mode+'-'+scenario,db,reset:resetJourney});
    }
    app.get('/preview-material',(req,res)=>res.type('text/plain').send('テスト環境：外部リンク教材の代わりのローカルページです。'));
    app.use((req,res,next)=>{
      const sendFile=res.sendFile.bind(res);res.sendFile=(file,...rest)=>{
        if(path.extname(file)==='.html' && path.dirname(file)===path.join(appRoot,'views')) {
          const html=fs.readFileSync(file,'utf8').replace(/<body([^>]*)>/,`<body$1><div role="note" style="background:#763928;color:#fff;padding:10px 16px;text-align:center;font-size:16px;">テスト環境 / ${mode==='baseline'?'変更前':'変更後'} / ダミーデータのみ・AIはデモ応答・外部送信停止</div>`);
          const journey=mode==='candidate' ? html.replace('</head>','<link rel="stylesheet" href="/css/preview-journey.css"><script defer src="/js/preview-journey.js"></script></head>') : html;
          return res.type('html').send(journey);
        }
        return sendFile(file,...rest);
      };next();
    });
    const listen=app.listen.bind(app);app.listen=(ignoredPort,ignoredHost,callback)=>listen(port,'127.0.0.1',async()=>{
      await fixtures.scenario(db,scenario);
      console.log(`LOCAL_PREVIEW_READY ${origin} (${mode})`);
      console.log('DB=in-memory PGlite; production DB/storage/credentials=absent; network=loopback only');
      console.log(`Credentials file (do not share): ${path.join(root,'accounts.private.json')}`);
      callback?.();
    });return app;
  }
  Object.assign(previewExpress,express);inject(appRequire.resolve('express'),previewExpress);
  blockOutbound();process.chdir(appRoot);require(path.join(appRoot,'server.js'));
}
main().catch(error=>{console.error('Local preview startup failed:',error.message);process.exit(1);});
