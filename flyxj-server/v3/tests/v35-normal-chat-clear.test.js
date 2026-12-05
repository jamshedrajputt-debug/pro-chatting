'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const port=()=>new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})});
test('normal chat edit/delete and Clear All For Me keeps other account and private room intact',async()=>{
 const p=await port(),directory=fs.mkdtempSync(path.join(os.tmpdir(),'flyxj-v35-clear-'));
 const env={...process.env,PORT:String(p),FLYXJ_DATA_DIR:directory,
 FLYXJ_CUSTOMER_USERNAME:'usera',FLYXJ_CUSTOMER_PASSWORD:'CustomerPass123!',
 FLYXJ_STAFF_USERNAME:'userb',FLYXJ_STAFF_PASSWORD:'StaffPassword123!'};
 const child=spawn(process.execPath,[path.join(__dirname,'../server.js')],{env,stdio:['ignore','pipe','pipe']});
 let logs='';child.stderr.on('data',x=>logs+=String(x));child.stdout.on('data',x=>logs+=String(x));
 const base='http://127.0.0.1:'+p;
 async function request(route,method='GET',body=null,session){
  const headers={};if(body!==null)headers['Content-Type']='application/json';
  if(session){headers.cookie=session.cookie;headers['x-csrf-token']=session.csrf}
  return fetch(base+route,{method,headers,...(body!==null?{body:JSON.stringify(body)}:{})});
 }
 async function login(username,password){
  const r=await request('/api/login','POST',{username,password});
  assert.equal(r.status,200,'login failed: '+logs);
  const result=await r.json();
  return {cookie:r.headers.get('set-cookie').split(';')[0],csrf:result.csrf};
 }
 const json=async r=>r.json();
 try{
  let ready=false;for(let i=0;i<80;i++){try{if((await request('/api/health')).ok){ready=true;break}}catch{}await sleep(100)}
  assert.ok(ready,'server failed: '+logs);
  const a=await login('usera','CustomerPass123!'),b=await login('userb','StaffPassword123!');
  assert.equal((await request('/api/chat/clear','POST',{confirm:'CLEAR_MY_NORMAL_CHAT'})).status,401,'login required');
  const first=await request('/api/chat','POST',{message:'Normal message from A'},a);assert.equal(first.status,201);
  const firstMsg=(await first.json()).message;
  const second=await request('/api/chat','POST',{message:'Normal reply from B'},b);assert.equal(second.status,201);
  const secondMsg=(await second.json()).message;
  assert.equal((await request('/api/chat/'+firstMsg.id,'PATCH',{message:'Hijacked by B'},b)).status,403,'cannot edit others');
  assert.equal((await request('/api/chat/'+firstMsg.id,'DELETE',null,b)).status,403,'cannot delete others');
  const edited=await request('/api/chat/'+firstMsg.id,'PATCH',{message:'Normal edited by A'},a);
  assert.equal(edited.status,200);assert.equal((await edited.json()).message.body,'Normal edited by A');
  assert.equal((await request('/api/chat/clear','POST',{confirm:'WRONG'},a)).status,400,'confirmation mandatory');
  const noCsrf=await fetch(base+'/api/chat/clear',{method:'POST',headers:{cookie:a.cookie,'Content-Type':'application/json'},body:JSON.stringify({confirm:'CLEAR_MY_NORMAL_CHAT'})});
  assert.equal(noCsrf.status,403,'CSRF is mandatory');
  assert.equal((await json(await request('/api/chat','GET',null,a))).messages.length,2);
  assert.equal((await json(await request('/api/chat','GET',null,b))).messages.length,2);
  const privUnlock=await request('/api/chat/private/unlock','POST',{password:'23102002'},a);
  assert.equal(privUnlock.status,200);
  const secret=await request('/api/chat/private','POST',{message:'Private message stays separate'},a);
  assert.equal(secret.status,201);
  const clear=await request('/api/chat/clear','POST',{confirm:'CLEAR_MY_NORMAL_CHAT'},a);
  assert.equal(clear.status,200);const result=await clear.json();
  assert.equal(result.cleared,2);assert.equal(result.scope,'this-account');
  assert.equal((await json(await request('/api/chat','GET',null,a))).messages.length,0,
   'A normal history should be hidden on every device');
  const bChat=(await json(await request('/api/chat','GET',null,b))).messages;
  assert.equal(bChat.length,2,'B retains complete normal history');
  assert.equal(bChat[0].body,'Normal edited by A');
  assert.equal((await json(await request('/api/chat/private','GET',null,a))).messages.length,1,
    'private room unaffected');
  const newMessage=await request('/api/chat','POST',{message:'Fresh message from B'},b);
  assert.equal(newMessage.status,201);
  const aChat=(await json(await request('/api/chat','GET',null,a))).messages;
  assert.equal(aChat.length,1,'new normal chat messages remain visible after clearing');
  assert.equal(aChat[0].body,'Fresh message from B');
  const aInbox=(await json(await request('/api/notifications','GET',null,a))).notifications;
  assert.ok(!aInbox.some(m=>m.body.includes('Normal reply from B')),
    'cleared old normal message is removed from notifications');
  assert.ok(aInbox.some(m=>m.body.includes('Fresh message from B')),
    'new normal chat notifications continue');
  assert.equal((await request('/api/chat/'+secondMsg.id,'DELETE',null,b)).status,200);
  assert.equal((await json(await request('/api/chat','GET',null,a))).messages[0].deleted,false);
  const restoreCheck=await request('/api/chat/clear','POST',{confirm:'CLEAR_MY_NORMAL_CHAT'},a);
  assert.equal(restoreCheck.status,200);
  assert.equal((await restoreCheck.json()).cleared,1);
  assert.equal((await json(await request('/api/chat','GET',null,b))).messages.length,3);
  // Confirm in-app HTML controls are actually delivered for mobile and dashboard.
  const mobile=await (await request('/chat')).text();
  const dashboard=await (await request('/')).text();
  assert.match(mobile,/id="clearNormalChat"/);
  assert.match(dashboard,/id="clearNormalChatWidget"/);
 }finally{child.kill('SIGTERM');await sleep(125);fs.rmSync(directory,{recursive:true,force:true})}
});
