// Test providers only: real routes, validation, ownership and history remain unchanged.
const fs=require('node:fs'),path=require('node:path');
function install(appRoot,uploads){
 const load=name=>require(path.join(appRoot,'src/services',name));
 const exchange=load('toolExchangeRate');exchange.dailyRate=async()=>({day:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),rate:1,source:'preview-demo',sourceDate:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo'}).format(new Date())});
 for(const [name,label] of [['obsMaster','OBSマスター'],['vtubeStudioMaster','VTube Studioマスター'],['streamingGearConcierge','配信機材コンシェルジュ'],['kanau','かなうさん'],['youtubeAnalyst','YouTubeアナリティクス分析官'],['youtubeGameStrategy','YouTubeゲーム配信 戦略分析官']]){
  const service=load(name);service.config=()=>({enabled:true,imageEnabled:true,model:'preview-demo',imageModel:'preview-demo-image'});
  service.answer=async messages=>{
   await new Promise(resolve=>setTimeout(resolve,1500));const last=[...messages].reverse().find(m=>m.role==='user');const mode=name==='kanau'||(name==='youtubeAnalyst'&&last?.metadata?.mode==='thumbnail');
   const text=mode?'## テスト用の画像表示\n\nこちらは操作確認専用のダミー画像です。実際の画像生成は行っていません。画像の表示・ダウンロード・追加指示を試せます。':name==='youtubeGameStrategy'?'## テスト用の戦略相談\n\nこれはデモ応答です。実際のCSV計算・Web調査・分析は行っていません。\n\n1. ①または②でモードを指定\n2. ダミーのチャンネルURLとCSVを添付\n3. この会話で追加の指示を送信\n\n本番ではこの流れで分析を進めます。':'## テスト用デモ応答：'+label+'\n\n相談の送信・履歴・マークダウン表示を確認できます。実際のAI回答ではありません。\n\n### 次に試すこと\n1. 同じ会話で追加相談を送る\n2. 「＋ 新しい相談」で話題を変える\n3. 履歴から前の相談を開く\n\n外部への送信・API課金は発生しません。';
   return {text,complete:true,model:'preview-demo',usage:{input_tokens:0,output_tokens:0},searches:0,usd:0,usageKnown:true,citations:[],imageCalls:mode?1:0,imageModel:mode?'preview-demo-image':null,images:mode?[{name:'DEMO-preview.png',kind:'generated',mime:'image/png',data:fs.readFileSync(path.join(uploads,'preview.png'))}]:[]};
  };
  if(service.cleanupSession)service.cleanupSession=async()=>{};
 }
}
module.exports={install};
