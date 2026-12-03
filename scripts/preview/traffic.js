// Test-only byte counter and original-asset comparison. No API bodies or credentials recorded.
const fs=require('node:fs'),path=require('node:path');
function install(app,{appRoot,root}){
 if(process.env.APP_ENV!=='local-preview')throw Error('Traffic comparison requires preview');
 const runs=new Map(),sources=new Set(['/css/student-app.css','/css/preview-journey.css','/js/student-app.js','/js/student-journey.js','/js/preview-journey.js']);
 app.use((req,res,next)=>{
  const id=req.path==='/dashboard'&&typeof req.query.previewMeasure==='string'&&/^[a-z0-9-]{1,40}$/.test(req.query.previewMeasure)?req.query.previewMeasure:null;
  if(id){if(runs.size>=10)runs.delete(runs.keys().next().value);runs.set(id,{id,original:req.query.previewOriginal==='1',requests:[]});res.append('Set-Cookie',`preview-measure=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=600`);}
  const cookie=(req.headers.cookie||'').match(/(?:^|;\s*)preview-measure=([a-z0-9-]{1,40})(?:;|$)/),run=runs.get(id||cookie?.[1]);
  if(!run||req.path.startsWith('/api/'))return next();
  let bytes=0;const write=res.write.bind(res),end=res.end.bind(res);
  const size=x=>Buffer.isBuffer(x)?x.length:typeof x==='string'?Buffer.byteLength(x):0;
  res.write=function(chunk,...args){bytes+=size(chunk);return write(chunk,...args);};res.end=function(chunk,...args){bytes+=size(chunk);return end(chunk,...args);};
  res.on('finish',()=>{run.requests.push({path:req.path,status:res.statusCode,bytes});fs.writeFileSync(path.join(root,'asset-traffic-'+run.id+'.json'),JSON.stringify(run,null,2),{mode:0o600});});
  if(run.original&&sources.has(req.path)){let body=fs.readFileSync(path.join(appRoot,'public',req.path),'utf8');body=body.replace(/(\/images\/student-studio\/[a-z-]+)\.webp/g,'$1.png').replace(/(\/fonts\/mplus-rounded\/(?:regular|bold))\.woff2/g,'$1.ttf').replace(/format\('woff2'\)/g,"format('truetype')");return res.type(path.extname(req.path)).send(body);}
  next();
 });
}
module.exports={install};
