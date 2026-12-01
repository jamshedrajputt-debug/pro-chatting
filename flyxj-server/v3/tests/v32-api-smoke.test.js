'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const net=require('node:net');
function port(){return new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))});})}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('V32 production contract: health, authenticated access and staff-only password rotation',async()=>{
 const p=await port(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'flyxj-v32-smoke-'));
 const env={...process.env,PORT:String(p),FLYXJ_DATA_DIR:dir,
 FLYXJ_CUSTOMER_USERNAME:'usera',FLYXJ_CUSTOMER_PASSWORD:'CustomerPassword123!',
 FLYXJ_STAFF_USERNAME:'userb',FLYXJ_STAFF_PASSWORD:'StaffPassword123!'};
 const child=spawn(process.execPath,[path.join(__dirname,'../server.js')],{env,stdio:['ignore','pipe','pipe']});
 let logs='';child.stderr.on('data',b=>logs+=String(b));child.stdout.on('data',b=>logs+=String(b));
 const base='http://127.0.0.1:'+p;
 async function call(route,method='GET',body=null,session=null){
  const headers={};if(body!==null)headers['Content-Type']='application/json';
  if(session){headers.cookie=session.cookie;headers['x-csrf-token']=session.csrf}
  return fetch(base+route,{method,headers,...(body!==null?{body:JSON.stringify(body)}:{})});
 }
 try{
  let ready=false;
  for(let i=0;i<80;i++){
   if(child.exitCode!==null)throw Error('Server exited: '+logs);
   try{const r=await call('/api/health');if(r.ok){ready=true;break}}catch{}
   await sleep(150);
  }
  assert.ok(ready,'Server did not start: '+logs);
  const health=await (await call('/api/health')).json();
  assert.equal(health.ok,true);
  assert.match(health.version,/^10\./);
  assert.equal((await call('/api/orders')).status,401,'orders are private');
  async function login(username,password){
   const response=await call('/api/login','POST',{username,password});
   assert.equal(response.status,200,'login '+username);
   const data=await response.json();
   return {cookie:response.headers.get('set-cookie').split(';')[0],csrf:data.csrf};
  }
  const customer=await login('usera','CustomerPassword123!');
  const staff=await login('userb','StaffPassword123!');
  assert.equal((await call('/api/orders','GET',null,customer)).status,200);
  assert.equal((await call('/api/orders','GET',null,staff)).status,200);
  assert.equal((await call('/api/account/change-password','POST',{
   current_password:'CustomerPassword123!',new_password:'AnEvenNewerPassword123!'},customer)).status,403,
   'User A cannot access staff password rotation route');
  assert.equal((await call('/api/account/change-password','POST',{
   current_password:'invalid',new_password:'AnEvenNewerPassword123!'},staff)).status,403,
   'User B must verify current password');
  assert.equal((await call('/api/account/change-password','POST',{
   current_password:'StaffPassword123!',new_password:'short'},staff)).status,400,
   'New password policy is enforced');
 }finally{
  child.kill('SIGTERM');
  await sleep(100);
  fs.rmSync(dir,{recursive:true,force:true});
 }
});
