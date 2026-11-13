const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
function privateRoot(root) {
  const resolved=path.resolve(root);
  // Refuse links/junctions in every existing ancestor. Never recursively clean this path.
  for(let dir=resolved;;dir=path.dirname(dir)) {
    if(fs.existsSync(dir) && fs.lstatSync(dir).isSymbolicLink()) throw new Error('Preview path contains a link');
    if(path.dirname(dir)===dir) break;
  }
  if(path.basename(resolved)!=='wannav-local-preview') throw new Error('Unexpected preview directory');
  fs.mkdirSync(resolved,{recursive:true,mode:0o700});
  if(process.platform==='win32') {
    const output=execFileSync('whoami',['/user','/fo','csv','/nh'],{encoding:'utf8'});
    const sid=output.match(/S-1-5-[\d-]+/i)?.[0];if(!sid) throw new Error('Cannot establish private credential storage');
    execFileSync('icacls',[resolved,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F'],{stdio:'pipe'});
  } else fs.chmodSync(resolved,0o700);
  return resolved;
}
function isolatedEnvironment(port,uploadDir) {
  const allowed=['PATH','Path','SystemRoot','WINDIR','COMSPEC','PATHEXT','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA'];
  const env={};for(const key of allowed) if(process.env[key]) env[key]=process.env[key];
  return {...env,NODE_ENV:'test',PORT:String(port),APP_ENV:'local-preview',UPLOAD_DIR:uploadDir,
    DATABASE_URL:'postgresql://unused:placeholder@127.0.0.1:1/preview_in_memory_only',
    JWT_SECRET:require('node:crypto').randomBytes(48).toString('hex'),ADMIN_USERNAME:'preview_admin',
    ADMIN_PASSWORD:require('node:crypto').randomBytes(24).toString('hex'),
    TOOLS_DAILY_BUDGET_JPY:'off',TOOLS_FX_AUTO_ENABLED:'false',CENTRAL_STUDENT_SYNC_ENABLED:'false',OBJECT_STORAGE_ENABLED:'false',PAYMENT_ACCESS_CONTROL_ENABLED:'false'};
}
function blockOutbound() {
  const local=new Set(['127.0.0.1','localhost','::1','[::1]']);
  const assertLocal=input=>{
    const host=typeof input==='string' || input instanceof URL ? new URL(input).hostname : input?.hostname || input?.host || 'localhost';
    if(!local.has(String(host).replace(/:\d+$/,''))) throw new Error('External network is disabled in local preview');
  };
  for(const name of ['node:http','node:https']) {
    const lib=require(name);
    for(const method of ['request','get']) {
      const original=lib[method];lib[method]=function(...args){assertLocal(args[0]);return original.apply(this,args);};
    }
  }
  const originalFetch=global.fetch;
  global.fetch=(input,options)=>{assertLocal(typeof input==='string' || input instanceof URL ? input : input.url);return originalFetch(input,options);};
}
module.exports={privateRoot,isolatedEnvironment,blockOutbound};
