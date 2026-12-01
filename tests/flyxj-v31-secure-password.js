'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {spawn}=require('node:child_process');
const baseDir=path.join(__dirname,'../flyxj-server/v3');
const read=p=>fs.readFileSync(path.join(baseDir,p),'utf8');
const server=read('server.js'),html=read('index.html'),ui=read('assets/v31-interactive-security.js'),css=read('assets/v31-interactive-security.css');
assert.doesNotThrow(()=>new vm.Script(server));
assert.doesNotThrow(()=>new vm.Script(ui));
assert.match(html,/fx31PasswordForm/);
assert.match(html,/fx31CurrentPassword/);
assert.match(html,/fx31NewPassword/);
assert.match(html,/fx31ConfirmPassword/);
assert.match(html,/v31-interactive-security\.css/);
assert.match(html,/v31-interactive-security\.js/);
assert.match(ui,/state\.me\?\.role==='staff'/);
assert.match(ui,/x-csrf-token/);
assert.match(ui,/\/api\/account\/change-password/);
assert.ok(!/getUserMedia|MediaRecorder|RTCPeerConnection|camera\.open/i.test(ui),'no covert recording or camera activation');
assert.match(css,/body\[data-fx-theme="dark"\]/);
assert.match(css,/@media\(max-width:780px\)/);
const quick=read('assets/v31-quick-find.js');
assert.doesNotThrow(()=>new vm.Script(quick),'V31 quick find parses');
assert.match(html,/id="fx31QuickFind"/,'new quick find trigger on real website');
assert.match(html,/v31-quick-find\.js\?v=flyxj-v31-20261201/);
assert.match(quick,/typeof state!=='undefined'&&!!state\.me/,'order search requires authenticated account');
assert.match(quick,/state\.orders\.some\(allowed=>allowed\.id===o\.id\)/,'open verifies order still accessible');
assert.match(quick,/e\.ctrlKey\|\|e\.metaKey/,'keyboard shortcut supported');
assert.match(quick,/e\.key==='Escape'/,'keyboard Escape available');
assert.ok(!/fetch\(|getUserMedia|MediaRecorder|RTCPeerConnection/.test(quick),'no additional server or media access');
const searchWindow={},searchDoc={readyState:'loading',addEventListener(){}};
vm.runInNewContext(quick,{window:searchWindow,document:searchDoc});
const dataset=[{id:1,title:'Black Leather Jacket',reference:'FXJ-001',shipping:{tracking_id:'DHL-007'},size:'XL'},
 {id:2,title:'Rider Gloves',reference:'FXJ-002',shipping:{tracking_id:'UPS-008'},size:'M'}];
assert.equal(searchWindow.FlyxjV31Find.find(dataset,'DHL').length,1,'tracking search');
assert.equal(searchWindow.FlyxjV31Find.find(dataset,'GLOVES').length,1,'case-insensitive title search');
assert.equal(searchWindow.FlyxjV31Find.find(dataset,'FXJ-002')[0].id,2,'reference search');

const dir=fs.mkdtempSync(path.join(os.tmpdir(),'flyxj-v31-password-'));
fs.writeFileSync(path.join(dir,'orders.json'),'[]');
const port=19865,base='http://127.0.0.1:'+port;
let proc,logs='';
function start(){
 proc=spawn(process.execPath,['flyxj-server/v3/server.js'],{cwd:path.join(__dirname,'..'),
 env:{...process.env,PORT:String(port),FLYXJ_DATA_DIR:dir,FLYXJ_STORAGE_BRIDGE_URL:'',FLYXJ_STORAGE_TOKEN:'',
 FLYXJ_CUSTOMER_USERNAME:'usera',FLYXJ_CUSTOMER_PASSWORD:'customer-test-password-12345',
 FLYXJ_STAFF_USERNAME:'userb',FLYXJ_STAFF_PASSWORD:'staff-test-password-12345',
 WHATSAPP_ACCESS_TOKEN:'',META_WHATSAPP_TOKEN:''},stdio:['ignore','pipe','pipe']});
 proc.stdout.on('data',b=>logs+=b.toString());proc.stderr.on('data',b=>logs+=b.toString());
}
async function healthy(){
 for(let i=0;i<120;i++){
  if(proc.exitCode!==null)throw Error('Server exited: '+logs.slice(-1600));
  try{if((await fetch(base+'/api/health')).ok)return}catch{}
  await new Promise(r=>setTimeout(r,90));
 }
 throw Error('Server failed to start: '+logs.slice(-1700));
}
async function login(name,password){
 const r=await fetch(base+'/api/login',{method:'POST',headers:{'content-type':'application/json'},
 body:JSON.stringify({username:name,password})});
 const data=await r.json();return {status:r.status,data,cookie:(r.headers.get('set-cookie')||'').split(';')[0]};
}
async function get(p,who){
 const r=await fetch(base+p,{headers:who?{cookie:who.cookie}:undefined});
 return {status:r.status,data:await r.json().catch(()=>({}))};
}
async function change(who,oldPwd,newPwd,csrf=who.data.csrf){
 const r=await fetch(base+'/api/account/change-password',{method:'POST',
 headers:{'content-type':'application/json','x-csrf-token':csrf,cookie:who.cookie},
 body:JSON.stringify({current_password:oldPwd,new_password:newPwd})});
 return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')};
}
async function run(){
 start();await healthy();
 let a=await login('usera','customer-test-password-12345'),
 b=await login('userb','staff-test-password-12345');
 assert.equal(a.status,200);assert.equal(b.status,200);
 assert.equal((await change(a,'customer-test-password-12345','NewCustomer2026-verysecure')).status,403,'User A cannot change through staff panel');
 assert.equal((await change(b,'bad','Secure-Staff-2026-NEW')).status,403,'current password mandatory');
 assert.equal((await change(b,'staff-test-password-12345','weak')).status,400,'password quality');
 assert.equal((await change(b,'staff-test-password-12345','staff-test-password-12345')).status,400,'password must differ');
 assert.equal((await change(b,'staff-test-password-12345','Secure-Staff-2026-NEW','invalid')).status,403,'CSRF enforced');
 assert.equal((await get('/api/me',b)).status,200,'session remains if password change rejected');
 let r=await change(b,'staff-test-password-12345','Secure-Staff-2026-NEW');
 assert.equal(r.status,200,'User B password changed');
 assert.equal(r.data.relogin,true);
 assert.match(r.cookie,/Max-Age=0/,'successful rotation clears cookie');
 assert.equal((await get('/api/me',b)).status,401,'old session immediately revoked');
 assert.equal((await login('userb','staff-test-password-12345')).status,401,'old environment password no longer accepted');
 let b2=await login('userb','Secure-Staff-2026-NEW');
 assert.equal(b2.status,200,'new password login works');
 assert.equal((await get('/api/me',a)).status,200,'User A remains logged in');
 assert.equal((await get('/api/staff',b2)).status,200,'staff settings still work');
 let staff=(await get('/api/staff',b2)).data.staff;
 assert.equal(staff.length,1,'password override not listed as fake staff account');
 assert.equal(staff[0].name,'userb');
 const stored=JSON.parse(fs.readFileSync(path.join(dir,'staff-accounts.json'),'utf8'));
 assert.equal(stored.length,1,'password override persisted in staff_accounts state');
 assert.equal(stored[0].kind,'flyxj_primary_password_v31');
 assert.equal(stored[0].password_rev,1);
 assert.ok(stored[0].hash&&!JSON.stringify(stored).includes('Secure-Staff-2026-NEW'),'never store plaintext');
 assert.equal((await get('/api/orders',b2)).status,200,'order access preserved');
 // Create a separate staff login to ensure metadata doesn't disrupt owner roles.
 let staffCreate=await fetch(base+'/api/staff',{method:'POST',
 headers:{cookie:b2.cookie,'x-csrf-token':b2.data.csrf,'content-type':'application/json'},
 body:JSON.stringify({username:'maker2',password:'Maker-Original-12345'})});
 assert.equal(staffCreate.status,201,'owner can still create staff');
 let maker=await login('maker2','Maker-Original-12345');
 assert.equal(maker.status,200);
 assert.equal((await change(maker,'Maker-Original-12345','Maker-Updated-2026')).status,200,'additional staff can change own password');
 assert.equal((await get('/api/me',maker)).status,401,'additional staff old cookie invalidated');
 assert.equal((await login('maker2','Maker-Original-12345')).status,401);
 assert.equal((await login('maker2','Maker-Updated-2026')).status,200);
 // Simulate a full Render cold restart; hashed override and revocation must survive.
 proc.kill('SIGTERM');await new Promise(resolve=>proc.once('exit',resolve));
 logs='';start();await healthy();
 assert.equal((await login('userb','staff-test-password-12345')).status,401,'old password invalid after cold start');
 assert.equal((await login('userb','Secure-Staff-2026-NEW')).status,200,'new password survives cold start');
 assert.equal((await get('/api/me',b)).status,401,'original cookie invalid after restart');
 assert.equal((await get('/api/me',b2)).status,200,'new cookie valid after restart');
 assert.equal((await login('maker2','Maker-Updated-2026')).status,200,'staff changed password survives restart');
 assert.equal((await login('usera','customer-test-password-12345')).status,200,'User A credentials untouched');
 console.log('PASS V31 User B password rotation, staff accounts, authenticated CSRF, persisted hashes, restart revocation and original orders');
}
run().catch(e=>{console.error('V31 failed:',e,logs.slice(-1800));process.exitCode=1})
 .finally(()=>{proc?.kill('SIGTERM');fs.rmSync(dir,{force:true,recursive:true})});
