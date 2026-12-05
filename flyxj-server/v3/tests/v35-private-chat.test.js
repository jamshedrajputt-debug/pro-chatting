'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const getPort=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})});
test('V35 private chat: account+room password, isolation, owner edits, voice and no private notifications',async()=>{
 const port=await getPort(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'flyxj-v35-private-'));
 const env={...process.env,PORT:String(port),FLYXJ_DATA_DIR:dir,
  FLYXJ_CUSTOMER_USERNAME:'usera',FLYXJ_CUSTOMER_PASSWORD:'CustomerPass123!',
  FLYXJ_STAFF_USERNAME:'userb',FLYXJ_STAFF_PASSWORD:'StaffPassword123!'};
 const child=spawn(process.execPath,[path.join(__dirname,'../server.js')],{env,stdio:['ignore','pipe','pipe']});
 let logs='';child.stdout.on('data',x=>logs+=String(x));child.stderr.on('data',x=>logs+=String(x));
 const base='http://127.0.0.1:'+port;
 async function call(route,method='GET',body=null,session){
  const headers={};if(session){headers.cookie=session.cookie;headers['x-csrf-token']=session.csrf}
  if(body!==null)headers['content-type']='application/json';
  return fetch(base+route,{method,headers,...(body!==null?{body:JSON.stringify(body)}:{})});
 }
 async function login(name,pass){
  const r=await call('/api/login','POST',{username:name,password:pass});
  assert.equal(r.status,200,'login '+name+': '+logs);
  const x=await r.json();
  return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:x.csrf};
 }
 try{
  let ready=false;
  for(let i=0;i<70;i++){
   try{if((await call('/api/health')).ok){ready=true;break}}catch{}
   await sleep(100);
  }
  assert.ok(ready,'Server did not start '+logs);
  assert.equal((await call('/api/chat/private')).status,401,'Private data needs app login');
  const a=await login('usera','CustomerPass123!'),b=await login('userb','StaffPassword123!');
  assert.equal((await call('/api/chat/private','GET',null,a)).status,403,'Customer must unlock');
  assert.equal((await call('/api/chat/private','GET',null,b)).status,403,'Staff must unlock');
  assert.equal((await call('/api/chat/private','POST',{message:'leak'},a)).status,403);
  assert.equal((await call('/api/chat/private/unlock','POST',{password:'wrong'},a)).status,403);
  assert.equal((await call('/api/chat/private/unlock','POST',{password:'23102002'},a)).status,200);
  assert.equal((await call('/api/chat/private/status','GET',null,a).then(r=>r.json())).unlocked,true);
  assert.equal((await call('/api/chat/private','GET',null,b)).status,403,'Each account unlocks separately');
  const created=await call('/api/chat/private','POST',{message:'Secret @UserB 🥰'},a);
  assert.equal(created.status,201);
  const message=(await created.json()).message;
  assert.equal(message.room,'private');
  assert.match(message.body,/Secret/);
  assert.ok(!JSON.stringify(await (await call('/api/chat','GET',null,a)).json()).includes('Secret'),
   'Regular chat cannot display private message');
  assert.ok(!JSON.stringify(await (await call('/api/notifications','GET',null,b)).json()).includes('Secret'),
   'Notification feed must not contain private message');
  assert.equal((await call('/api/chat/private/'+message.id+'/audio','GET',null,b)).status,403);
  assert.equal((await call('/api/chat/'+message.id,'PATCH',{message:'stolen'},b)).status,404,
    'Locked or other-user message editing forbidden');
  assert.equal((await call('/api/chat/private/unlock','POST',{password:'23102002'},b)).status,200);
  const bList=await (await call('/api/chat/private','GET',null,b)).json();
  assert.equal(bList.messages.length,1);assert.equal(bList.messages[0].body,'Secret @UserB 🥰');
  assert.equal((await call('/api/chat/'+message.id,'PATCH',{message:'stolen'},b)).status,403,
    'Cannot edit other sender message even after unlocking');
  const edited=await call('/api/chat/'+message.id,'PATCH',{message:'Updated private @UserB'},a);
  assert.equal(edited.status,200);assert.ok((await edited.json()).message.edited_at);
  assert.equal((await call('/api/chat/private/read','POST',{},b)).status,200);
  const audio='data:audio/webm;base64,'+Buffer.alloc(420,31).toString('base64');
  const voice=await call('/api/chat/private','POST',{message:'voice note',audio},b);
  assert.equal(voice.status,201);
  const voiceMessage=(await voice.json()).message;
  assert.ok(voiceMessage.audio_url);
  const audioRes=await call(voiceMessage.audio_url,'GET',null,a);
  assert.equal(audioRes.status,200);
  assert.equal((await audioRes.arrayBuffer()).byteLength,420);
  assert.equal((await call('/api/chat','GET',null,b).then(r=>r.json())).messages.length,0);
  assert.equal((await call('/api/chat/'+message.id,'DELETE',null,b)).status,403);
  assert.equal((await call('/api/chat/'+message.id,'DELETE',null,a)).status,200);
  const messages=(await call('/api/chat/private','GET',null,a).then(r=>r.json())).messages;
  assert.ok(messages.find(m=>m.id===message.id).deleted);
  assert.equal(messages.find(m=>m.id===message.id).body,'');
  assert.equal((await call('/api/chat/private/lock','POST',{},a)).status,200);
  assert.equal((await call('/api/chat/private','GET',null,a)).status,403,'Lock removes access');
  assert.equal((await call(voiceMessage.audio_url,'GET',null,a)).status,403,'Lock hides audio immediately');
  const normal=await call('/api/chat','POST',{message:'Normal visible chat'},a);
  assert.equal(normal.status,201);
  const normalMsg=(await normal.json()).message;
  assert.equal((await call('/api/chat/'+normalMsg.id,'PATCH',{message:'Updated normal'},a)).status,200);
  assert.equal((await call('/api/chat/'+normalMsg.id,'DELETE',null,a)).status,200);
  const publicPage=await call('/private-chat');
  assert.equal(publicPage.status,200);assert.match(await publicPage.text(),/Private Atelier/);
  const js=await call('/assets/v35-private-chat.js');assert.equal(js.status,200);
  const css=await call('/assets/v35-private-chat.css');assert.equal(css.status,200);
 }finally{child.kill('SIGTERM');await sleep(130);fs.rmSync(dir,{recursive:true,force:true})}
});
