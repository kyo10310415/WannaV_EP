// Local, aggregate-only report. No credentials, names or externally transmitted data.
const fs=require('node:fs'),path=require('node:path');
if(process.env.RENDER||process.env.NODE_ENV==='production')throw Error('Preview report cannot run in production');
const file=path.resolve(__dirname,'../../../..','wannav-local-preview/candidate-journey-state.json');
if(!fs.existsSync(file)){console.log('隔離プレビューで生徒を操作すると体験記録が作成されます。');process.exit(0);}
const users=Object.values(JSON.parse(fs.readFileSync(file,'utf8')).users),events={};
for(const user of users)for(const item of Object.values(user.events))events[item.name]=(events[item.name]||0)+1;
const cohort=users.filter(x=>x.isNew),first=cohort.filter(x=>Object.values(x.events).some(e=>e.name==='first_learning_completed')).length;
console.log(JSON.stringify({scope:'isolated-preview-only',students:users.length,newStudentCohort:cohort.length,firstSuccessStudents:first,firstSuccessRate:cohort.length?first/cohort.length:null,events,returnDays:'既存portal_active_daysからAPI/stateで算出。別の訪問台帳は作成しない。'},null,2));
