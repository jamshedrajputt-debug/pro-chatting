'use strict';
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const persistent = require('./persistent.js');
const whatsapp = require('./whatsapp.js');

const app = express();
app.disable('x-powered-by');
app.use(express.json({limit:'90mb'}));
app.use((req,res,next)=>{
  res.set('X-Content-Type-Options','nosniff');
  res.set('X-Frame-Options','DENY');
  res.set('Referrer-Policy','no-referrer');
  if(req.path.startsWith('/api/'))res.set('Cache-Control','no-store');
  next();
});

const DATA_DIR = process.env.FLYXJ_DATA_DIR || path.join(__dirname,'data');
const PHOTO_DIR = path.join(DATA_DIR,'photos');
fs.mkdirSync(PHOTO_DIR,{recursive:true});
const PDF_DIR=path.join(DATA_DIR,'pdfs');
const CHAT_PHOTO_DIR=path.join(DATA_DIR,'chat-images');
for(const dir of [PDF_DIR,CHAT_PHOTO_DIR])fs.mkdirSync(dir,{recursive:true});
const STAFF_FILE=path.join(DATA_DIR,'staff-accounts.json'),CHAT_FILE=path.join(DATA_DIR,'direct-chat.json');
function readArray(file){try{const data=JSON.parse(fs.readFileSync(file,'utf8'));return Array.isArray(data)?data:[]}catch{return []}}
let additionalStaff=readArray(STAFF_FILE),directChat=readArray(CHAT_FILE);
function writeLocalAtomic(file,data){fs.writeFileSync(file+'.tmp',JSON.stringify(data));fs.renameSync(file+'.tmp',file)}
async function saveAtomic(file,data){
 const namespace=file===CHAT_FILE?'direct_chat':file===STAFF_FILE?'staff_accounts':null;
 if(!namespace)throw Error('Unsupported FlyXJ state file');
 if(persistent.enabled)await persistent.save(namespace,data);
 writeLocalAtomic(file,data);
}

const FILE = path.join(DATA_DIR,'orders.json');
let orders = [];
let reservedOrderId=0;
try {
  const raw=JSON.parse(fs.readFileSync(FILE,'utf8'));
  if(Array.isArray(raw))orders=raw;
} catch(err) {
  if(err.code!=='ENOENT')console.error('Order data load error:',err.message);
}
const users = [
  {name:process.env.FLYXJ_CUSTOMER_USERNAME||'usera',password:process.env.FLYXJ_CUSTOMER_PASSWORD||'',role:'customer'},
  {name:process.env.FLYXJ_STAFF_USERNAME||'userb',password:process.env.FLYXJ_STAFF_PASSWORD||'',role:'staff'}
];
if(users.some(u=>u.password.length<12)||users[0].name.toLowerCase()===users[1].name.toLowerCase()){
  console.error('Set separate secure FLYXJ_CUSTOMER_PASSWORD and FLYXJ_STAFF_PASSWORD (12+ characters).');
  process.exit(1);
}
// V31: Primary User B password overrides live in the *existing* private
// staff_accounts namespace. No new storage table or plaintext credentials.
// Reserved metadata is never an actual login or staff member.
const PRIMARY_PASSWORD_KIND='flyxj_primary_password_v31';
const primaryOverride=()=>additionalStaff.find(u=>u?.kind===PRIMARY_PASSWORD_KIND&&u.username===users[1].name);
const accountRevision=u=>Number.isSafeInteger(u?.password_rev)&&u.password_rev>=0?u.password_rev:0;
const accountBySession=(name,role)=>users.find(u=>u.name===name&&u.role===role)||
 additionalStaff.find(u=>u.name===name&&u.role===role&&u.active!==false);
const effectiveRevision=u=>u===users[1]?accountRevision(primaryOverride()):accountRevision(u);
const verifyPasswordHash=(password,salt,hash)=>{
 try{
  if(typeof password!=='string'||typeof salt!=='string'||!/^[a-f0-9]{32}$/.test(salt)||!(/^[a-f0-9]{64}$/.test(hash)))return false;
  const submitted=crypto.scryptSync(password,salt,32),saved=Buffer.from(hash,'hex');
  return saved.length===submitted.length&&crypto.timingSafeEqual(submitted,saved);
 }catch{return false}
};
const passwordAllowed=v=>typeof v==='string'&&v.length>=12&&v.length<=200&&
 v.trim()===v&&/[a-z]/i.test(v)&&/[0-9]/.test(v)&&!/[^\x20-\x7e]/.test(v);

const sessions=new Map(); // Transitional V9 sessions until the next service restart.
const revokedSessions=new Map();
// V10 login cookies are authenticated by a secret derived from configured
// server-side passwords, so sleeping/restarting a free Render instance does
// not erase valid logins. The key rotates whenever either main password changes.
const sessionKey=crypto.scryptSync(users.map(u=>u.password).join('\0'),'flyxj-v10-session-cookie-key',32);
function signSession(session){
 const body=Buffer.from(JSON.stringify({...session,version:10,password_rev:session.password_rev??0})).toString('base64url');
 const mac=crypto.createHmac('sha256',sessionKey).update(body).digest('base64url');
 return body+'.'+mac;
}
function verifySession(token){
 if(typeof token!=='string'||token.length>1400)return null;
 const bits=token.split('.');if(bits.length!==2)return null;
 const expected=crypto.createHmac('sha256',sessionKey).update(bits[0]).digest();
 let received;try{received=Buffer.from(bits[1],'base64url')}catch{return null}
 if(received.length!==expected.length||!crypto.timingSafeEqual(received,expected))return null;
 let value;try{value=JSON.parse(Buffer.from(bits[0],'base64url').toString())}catch{return null}
 if(value.version!==10||typeof value.username!=='string'||typeof value.role!=='string'||
    !/^[a-f0-9]{48}$/.test(value.csrf||'')||
    !Number.isSafeInteger(value.expires)||value.expires<Date.now()||
    typeof value.nonce!=='string'||! /^[a-f0-9]{32}$/.test(value.nonce))return null;
 if(revokedSessions.has(token))return null;
 const user=accountBySession(value.username,value.role);
 // Version zero authenticates old sessions until the account first rotates
 // its password. Rotation persists through cold Render restarts.
 if(!user||!Number.isSafeInteger(value.password_rev??0)||value.password_rev!==undefined&&value.password_rev<0||
    (value.password_rev??0)!==effectiveRevision(user))return null;
 return {username:value.username,role:value.role,csrf:value.csrf,expires:value.expires};
}

const loginTries=new Map();
// Live tracking events are visible only to the order's authenticated customer.
const trackingClients=new Set();
function pushEvent(name,body,allow) {
 const message='event: '+name+'\ndata: '+JSON.stringify(body)+'\n\n';
 for(const c of trackingClients)if(allow(c)){try{c.response.write(message)}catch{trackingClients.delete(c)}}
}
function pushOrder(o,event,description){
 const activity=(o.history||[]).at(-1)||{};
 pushEvent(event,{order_id:o.id,reference:ref(o),description,updated_at:o.updated_at,
   actor:activity.by||'',activity_id:activity.id||''},
 c=>c.role==='staff'||c.username===(o.customer||o.ordered_by));
}
function pushPresence(){
 pushEvent('presence',{staff_online:[...trackingClients].some(c=>c.role==='staff'),
 customer_online:[...trackingClients].some(c=>c.role==='customer')},()=>true);
}

function notifyCustomerTracking(order){
  const body='event: tracking\ndata: '+JSON.stringify({
    order_id:order.id,reference:ref(order),
    courier:order.shipping.courier,tracking_id:order.shipping.tracking_id,
    updated_at:order.shipping.updated_at
  })+'\n\n';
  for(const client of trackingClients){
    if(client.username!==(order.customer||order.ordered_by))continue;
    try{client.response.write(body)}catch{trackingClients.delete(client)}
  }
}
const STATUSES=['pending','awaiting_approval','confirmed','cutting','stitching','in_progress','quality_check','shipped','delivered','completed','cancelled'];
const SIZES=['XXS','XS','S','M','L','XL','2XL','3XL','4XL','5XL','CUSTOM'];
const SHOE_SIZES=['UK 2','UK 3','UK 4','UK 5','UK 6','UK 7','UK 8','UK 9','UK 10','UK 11','UK 12','UK 13','EU 35','EU 36','EU 37','EU 38','EU 39','EU 40','EU 41','EU 42','EU 43','EU 44','EU 45','EU 46','EU 47','EU 48','US 4','US 5','US 6','US 7','US 8','US 9','US 10','US 11','US 12','US 13','US 14','CUSTOM'];
const MAX_IMAGES=8,MAX_IMAGE_BYTES=2500000,MAX_TOTAL_BYTES=16000000;
const now=()=>new Date().toISOString();
const err=(res,code,detail)=>res.status(code).json({detail});
const text=(s,max=200)=>typeof s==='string'?s.trim().slice(0,max):'';
const ref=o=>o.reference || ('FXJ-'+String(o.id).padStart(6,'0'));
const canView=(u,o)=>u.role==='staff'||(o.customer||o.ordered_by)===u.username;
const canActive=(u,o)=>canView(u,o)&&!o.deleted_at;
const isOwner=u=>u.role==='staff'&&u.username===users[1].name;
const shipDefault=()=>({courier:'',tracking_id:'',tracking_url:'',updated_at:null});
const financeDefault=()=>({sale_pkr:null,making_pkr:null,shipping_pkr:null,fx_pkr_per_usd:null,updated_at:null,recognized_at:null});
const validEarning=n=>n!==null&&n!==undefined&&n!==''&&Number.isFinite(Number(n))&&Number(n)>=0&&Number(n)<=1e9;
const isShipped=o=>['shipped','delivered','completed'].includes(o.status);
function validFinance(f) {
 return !!f&&['making_pkr','shipping_pkr','fx_pkr_per_usd'].every(k=>f[k]!=null&&String(f[k]).trim()!==''&&Number.isFinite(Number(f[k]))&&Number(f[k])>=0&&Number(f[k])<=1e9)&&Number(f.fx_pkr_per_usd)>0;
}
function normalizeFinance(body,old){
 if(!body||typeof body!=='object'||Array.isArray(body))return null;
 const f={...financeDefault(),...(old||{}),updated_at:now()};
 let changed=false;
 for(const k of ['making_pkr','shipping_pkr','fx_pkr_per_usd']){
  if(!Object.hasOwn(body,k))continue; // untouched cost must never be overwritten
  const value=body[k];
  if(value===null||value===''){
   // A blank field means "not entered yet", never erase an earlier saved value.
   continue;
  }
  const n=Number(value),cap=k==='fx_pkr_per_usd'?1e6:1e9;
  if(!Number.isFinite(n)||n<0||n>cap||(k==='fx_pkr_per_usd'&&n<=0))return null;
  f[k]=Math.round(n*100)/100;changed=true;
 }
 if(!changed)return null;
 return f;
}
function financeRow(o){
 const f=o.finance;if(!validFinance(f)||!validEarning(o.customer_earning_pkr))return null;
 const round=n=>Math.round(n*100)/100, fx=Number(f.fx_pkr_per_usd);
 const sale=f.sale_pkr==null?0:Number(f.sale_pkr),making=Number(f.making_pkr),shipping=Number(f.shipping_pkr);
 const earning=validEarning(o.customer_earning_pkr)?Number(o.customer_earning_pkr):0;
 // Only User A net earning (after Etsy fees) is revenue, never list selling price.
 const revenue=earning;
 const cost=round(making+shipping),profit=round(revenue-cost);
 const usd=n=>round(n/fx);
 return {id:o.id,reference:ref(o),title:o.title,quantity:o.quantity||1,status:o.status,
 date:f.recognized_at||o.shipped_at||o.updated_at||o.created_at,courier:o.shipping?.courier||'',
 tracking_id:o.shipping?.tracking_id||'',sale_pkr:sale,income_pkr:revenue,making_pkr:making,shipping_pkr:shipping,customer_earning_pkr:earning,
 cost_pkr:cost,profit_pkr:profit,sale_usd:usd(sale),income_usd:usd(revenue),making_usd:usd(making),shipping_usd:usd(shipping),
 cost_usd:usd(cost),profit_usd:usd(profit),customer_earning_usd:usd(earning),fx_pkr_per_usd:fx};
}
const MAX_PDF_BYTES=30*1024*1024;
function parsePdf(raw){
 // Plain PDFs and losslessly gzip-compressed PDFs are both supported.
 // Gzip is decompressed with an output cap to prevent zip bombs.
 if(typeof raw!=='string'||raw.length>Math.ceil(MAX_PDF_BYTES*4/3)+1024)return null;
 const m=/^data:application\/(pdf|x-flyxj-pdf\+gzip);base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw);
 if(!m)return null;
 let bytes=Buffer.from(m[2],'base64');
 if(bytes.length>MAX_PDF_BYTES)return null;
 if(m[1]==='x-flyxj-pdf+gzip'){
  if(bytes.length<10||bytes[0]!==0x1f||bytes[1]!==0x8b)return null;
  try{bytes=zlib.gunzipSync(bytes,{maxOutputLength:MAX_PDF_BYTES})}catch{return null}
 }
 if(bytes.length<20||bytes.length>MAX_PDF_BYTES)return null;
 // Allow headers after whitespace, BOM or benign preamble (per PDF-reader tolerances).
 const offset=bytes.indexOf('%PDF-');
 if(offset<0||offset>1024)return null;
 return bytes;
}
async function storedAttachment(req,res,folder,filename,mime,download=false){
 if(!filename||!/^[a-f0-9-]{36}\.(jpg|png|webp|pdf)$/.test(filename))return err(res,404,'Attachment missing');
 const absolute=path.join(folder,filename);
 res.set('Content-Type',mime);res.set('Cache-Control','private, no-store');
 if(download)res.set('Content-Disposition','attachment; filename="FLYXJ-'+req.params.id+'-spec.pdf"');
 if(fs.existsSync(absolute))return res.sendFile(absolute);
 if(persistent.enabled){
  try{
   const category=folder===PDF_DIR?'pdfs':folder===CHAT_PHOTO_DIR?'chat-images':'photos';
   const bytes=await persistent.download(category,filename);
   if(bytes)return res.send(bytes);
  }catch(e){console.error('Attachment read error:',e.message);return err(res,503,'Private file storage temporarily unavailable')}
 }
 return err(res,404,'Attachment unavailable');
}

const safeUrl=url=>{const v=text(url,600);if(!v)return '';try{const u=new URL(v);return u.protocol==='https:'?u.toString():null;}catch{return null;}};
async function save(){
 if(persistent.enabled)await persistent.save('orders',orders);
 writeLocalAtomic(FILE,orders);
}
function imageData(raw) {
  if(typeof raw!=='string'||raw.length>Math.ceil(MAX_IMAGE_BYTES*4/3)+256)return null;
  const m=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw);
  if(!m)return null;
  let bytes;
  try{bytes=Buffer.from(m[2],'base64')}catch{return null}
  if(bytes.length<20||bytes.length>MAX_IMAGE_BYTES)return null;
  const jpg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp=bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  const kind=jpg?'jpeg':png?'png':webp?'webp':null;
  return kind?{bytes,mime:'image/'+kind,ext:kind==='jpeg'?'jpg':kind}:null;
}
function publicOrder(o) {
  const {image,image_files,images,photos,pdf_file,finished_files,whatsapp_delivery,...rest}=o;
  let count=Array.isArray(image_files)?image_files.length:0;
  if(!count&&typeof image==='string')count=1;
  return {
    ...rest,reference:ref(o),
    customer:o.customer||o.ordered_by||'',
    shipping:o.shipping||shipDefault(),
    shipped_quantity:Number.isInteger(o.shipped_quantity)?o.shipped_quantity:(isShipped(o)?(o.quantity||1):0),
    finance:o.finance||financeDefault(),customer_earning_pkr:validEarning(o.customer_earning_pkr)?Number(o.customer_earning_pkr):null,
    measurements:o.measurements||{},expected_date:o.expected_date||'',priority:o.priority||'normal',
    assigned_to:o.assigned_to||'',
    approval:o.approval||{status:'not_requested',note:'',updated_at:null},
    pdf_url:o.pdf_file?'/api/orders/'+o.id+'/pdf':null,
    finished_photos:(o.finished_files||[]).map((_,i)=>'/api/orders/'+o.id+'/finished/'+i),
    return_shipping:o.return_shipping||shipDefault(),
    messages:Array.isArray(o.messages)?o.messages:[],
    history:Array.isArray(o.history)?o.history:[],
    photos:Array.from({length:count},(_,i)=>'/api/orders/'+o.id+'/photos/'+i)
  };
}
function cookieToken(req){const m=/(?:^|;\s*)flyxj_session=([^;]+)/.exec(req.headers.cookie||'');return m?m[1]:null}
function auth(req,res,next){
  const token=cookieToken(req),session=token&&(sessions.get(token)||verifySession(token));
  if(!session||session.expires<Date.now()){if(token)sessions.delete(token);return err(res,401,'Login required');}
  req.user=session;req.token=token;next();
}
function csrf(req,res,next){if(req.get('x-csrf-token')!==req.user.csrf)return err(res,403,'Security token invalid; log in again');next();}
function loadOrder(req,res){
  const id=Number(req.params.id);
  const o=Number.isInteger(id)&&orders.find(x=>x.id===id);
  if(!o||!canActive(req.user,o)){err(res,404,'Order not found');return null;}
  return o;
}
function history(o,actor,label,kind='updated'){
  o.updated_at=now();
  if(!Array.isArray(o.history))o.history=[];
  o.history.push({id:crypto.randomUUID(),at:o.updated_at,by:actor,kind,label});
}
function slimStats(list) {
  const by_status=Object.fromEntries(STATUSES.map(s=>[s,0]));
  for(const o of list)if(by_status[o.status]!==undefined)by_status[o.status]++;
  const active=list.filter(o=>!['completed','cancelled','delivered'].includes(o.status)).length;
  const shipped=list.filter(o=>['shipped','delivered','completed'].includes(o.status)).length;
  const shipped_units=list.reduce((sum,o)=>sum+(Number.isInteger(o.shipped_quantity)?o.shipped_quantity:(isShipped(o)?(o.quantity||1):0)),0);
  const this_week=list.filter(o=>Date.now()-new Date(o.created_at).getTime()<7*86400000).length;
  return {total:list.length,active,shipped,shipped_units,completed:by_status.completed+by_status.delivered,this_week,by_status};
}

app.get('/api/health',(req,res)=>res.json({ok:true,version:'10.0-web',storage:persistent.enabled?'supabase-private':'ephemeral',orders:orders.filter(o=>!o.deleted_at).length}));
app.post('/api/login',(req,res)=>{
  const username=text(req.body&&req.body.username,100);
  const password=req.body&&req.body.password;
  if(!username||typeof password!=='string'||password.length>300)return err(res,400,'Enter username and password');
  const key=req.ip||'unknown',recent=loginTries.get(key)||{count:0,since:Date.now()};
  if(Date.now()-recent.since>900000){recent.count=0;recent.since=Date.now();}
  if(recent.count>=20)return err(res,429,'Too many attempts. Try again later.');
  const found=users.find(u=>u.name.toLowerCase()===username.toLowerCase());
  const extra=additionalStaff.find(u=>u.kind!==PRIMARY_PASSWORD_KIND&&typeof u.name==='string'&&u.name.toLowerCase()===username.toLowerCase()&&u.active!==false);
  const account=found||extra;
  const primary=found===users[1]?primaryOverride():null;
  const correct=primary?verifyPasswordHash(password,primary.salt,primary.hash):
    extra?verifyPasswordHash(password,extra.salt,extra.hash):
    crypto.timingSafeEqual(crypto.scryptSync(password,'flyxj-login-check',32),
      crypto.scryptSync(found?found.password:'unknown-invalid-password','flyxj-login-check',32));
  if(!account||!correct){
    recent.count++;loginTries.set(key,recent);
    return err(res,401,'Incorrect username or password');
  }
  loginTries.delete(key);
  const session={username:account.name,role:account.role,csrf:crypto.randomBytes(24).toString('hex'),expires:Date.now()+30*86400000,nonce:crypto.randomBytes(16).toString('hex'),password_rev:effectiveRevision(account)};
  const token=signSession(session);
  res.set('Set-Cookie','flyxj_session='+token+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000');
  res.json({username:session.username,role:session.role,csrf:session.csrf});
});
app.get('/api/me',auth,(req,res)=>res.json({username:req.user.username,role:req.user.role,csrf:req.user.csrf}));

// V31: Authenticated staff may rotate *their own* password. Primary User B
// overrides remain in existing private Supabase staff_accounts state.
// The old password is always required, and no change exposes User A media.
app.post('/api/account/change-password',auth,csrf,async(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Only production staff can change passwords here');
 const oldPassword=req.body?.current_password,newPassword=req.body?.new_password;
 if(typeof oldPassword!=='string'||oldPassword.length>300||!passwordAllowed(newPassword))
  return err(res,400,'Use a new password of 12–200 ASCII characters with letters and numbers');
 if(oldPassword===newPassword)return err(res,400,'New password must be different');
 const account=accountBySession(req.user.username,req.user.role);
 if(!account)return err(res,401,'Account no longer active');
 const primary=account===users[1],entry=primary?primaryOverride():account;
 const correct=entry?.hash?verifyPasswordHash(oldPassword,entry.salt,entry.hash):
   primary&&crypto.timingSafeEqual(crypto.scryptSync(oldPassword,'flyxj-login-check',32),
     crypto.scryptSync(account.password,'flyxj-login-check',32));
 if(!correct)return err(res,403,'Current password is incorrect');
 const salt=crypto.randomBytes(16).toString('hex'),
   hash=crypto.scryptSync(newPassword,salt,32).toString('hex');
 const nextRev=effectiveRevision(account)+1;
 const before=additionalStaff;
 const next=additionalStaff.map(u=>({...u}));
 if(primary){
  const index=next.findIndex(u=>u.kind===PRIMARY_PASSWORD_KIND&&u.username===account.name);
  const patch={kind:PRIMARY_PASSWORD_KIND,username:account.name,salt,hash,password_rev:nextRev,changed_at:now()};
  if(index===-1)next.push(patch);else next[index]=patch;
 }else{
  const record=next.find(u=>u.name===account.name&&u.role==='staff'&&u.kind!==PRIMARY_PASSWORD_KIND);
  if(!record)return err(res,401,'Staff account unavailable');
  Object.assign(record,{salt,hash,password_rev:nextRev,changed_at:now()});
 }
 try{
  await saveAtomic(STAFF_FILE,next);
  additionalStaff=next;
 }catch(e){
  additionalStaff=before;
  console.error('Password update storage failure',e.message);
  return err(res,503,'Cannot save password securely; try again');
 }
 // The changed password version invalidates all previous signed cookies,
 // including after an instance restart. New login is deliberately required.
 res.set('Set-Cookie','flyxj_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
 res.set('Cache-Control','no-store');
 return res.json({ok:true,relogin:true,message:'Password updated. Sign in using the new password.'});
});
app.post('/api/logout',auth,csrf,(req,res)=>{
  sessions.delete(req.token);
  // Explicit logout invalidates this token immediately on this running server;
  // browser cookie is also removed. Rotating account passwords revokes all tokens.
  revokedSessions.set(req.token,req.user.expires);
  if(revokedSessions.size>2000)for(const [key,expiry] of revokedSessions)if(expiry<Date.now())revokedSessions.delete(key);
  res.set('Set-Cookie','flyxj_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
  res.json({ok:true});
});
app.get('/api/events',auth,(req,res)=>{
  // Session-authenticated, per-user server-sent events; no public order data.
  res.status(200);
  res.set('Content-Type','text/event-stream; charset=utf-8');
  res.set('Cache-Control','no-cache, no-transform');
  res.set('X-Accel-Buffering','no');
  res.set('Connection','keep-alive');
  res.flushHeaders();
  const client={username:req.user.username,role:req.user.role,response:res};
  trackingClients.add(client);pushPresence();
  res.write('event: connected\ndata: {"ok":true}\n\n');
  const heartbeat=setInterval(()=>{
    try{res.write(': keep-alive\n\n')}catch{clearInterval(heartbeat);trackingClients.delete(client)}
  },25000);
  res.on('close',()=>{clearInterval(heartbeat);trackingClients.delete(client);pushPresence()});
});
// Durable per-account notification feed generated from existing persisted order
// history and direct messages; no migrations, no new tables and no public data.
app.get('/api/notifications',auth,(req,res)=>{
 const account=req.user.username,staff=req.user.role==='staff';
 const feed=[];
 const kinds=new Set(['created','message','shipping','status','approval','photo','return','assignment']);
 for(const order of orders){
  if(!canActive(req.user,order))continue;
  const customer=order.customer||order.ordered_by;
  for(const entry of order.history||[]){
   if(!entry||!entry.id||!entry.at||!kinds.has(entry.kind))continue;
   const from=entry.by||'';
   if(!from||from===account)continue;
   if(staff){
    // Only customer-originated activity belongs in staff inbox.
    if(from!==customer||!['created','message','return'].includes(entry.kind))continue;
   } else {
    if(account!==customer||entry.kind==='created')continue;
   }
   const title=entry.kind==='created'?'New order from User A':
     entry.kind==='shipping'?'Shipping / tracking updated':
     entry.kind==='status'?'Order status updated':
     entry.kind==='message'?'New order message':'Order updated';
   feed.push({id:'order:'+entry.id,at:entry.at,type:entry.kind,order_id:order.id,
    title,body:ref(order)+' · '+text(entry.label||'New activity',120),
    url:'/order/'+order.id});
  }
 }
 for(const m of directChat){
  if(!m||!m.id||!m.at||isPrivateChat(m)||m.deleted_at||chatHiddenFrom(account,m)||m.to!==account||m.from===account)continue;
  feed.push({id:'chat:'+m.id,at:m.at,type:'chat',title:'New message from '+m.from,
   body:text(m.body||'Photo received',120),url:'/chat'});
 }
 feed.sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id));
 res.json({notifications:feed.slice(0,100),account,checked_at:now()});
});
app.get('/api/dashboard',auth,(req,res)=>{
  const allowed=orders.filter(o=>canActive(req.user,o));
  res.json({stats:slimStats(allowed),recent:allowed.slice(-5).reverse().map(publicOrder),statuses:STATUSES});
});
app.get('/api/operations',auth,(req,res)=>{
 const available=orders.filter(o=>canActive(req.user,o));
 const today=now().slice(0,10);
 const open=available.filter(o=>!['completed','delivered','cancelled'].includes(o.status));
 const overdue=open.filter(o=>o.expected_date&&o.expected_date<today);
 const dueSoon=open.filter(o=>o.expected_date&&o.expected_date>=today&&o.expected_date<=new Date(Date.now()+3*86400000).toISOString().slice(0,10));
 const urgent=open.filter(o=>o.priority==='urgent'||o.priority==='high');
 res.set('Cache-Control','no-store');
 res.json({active:open.length,overdue:overdue.length,due_soon:dueSoon.length,priority:urgent.length,
  unassigned:req.user.role==='staff'?open.filter(o=>!o.assigned_to).length:null,
  storage:persistent.enabled?'persistent':'ephemeral',
  recent:open.slice(-6).reverse().map(o=>({id:o.id,reference:ref(o),title:o.title,expected_date:o.expected_date||'',priority:o.priority||'normal',assigned_to:o.assigned_to||'',status:o.status}))});
});
// V29: User B cost ledger CSV. Generate on the authenticated server so Android
// DownloadManager receives a real HTTPS attachment rather than an unsupported blob.
function csvCostCell(value){
 const raw=String(value===null||value===undefined?'':value).replace(/\0/g,'');
 // Neutralize spreadsheet formulas in customer-supplied titles/tracking IDs.
 const safe=/^[\s\u0000-\u001f]*[=+\-@\t\r\n]/.test(raw)?"'"+raw:raw;
 return '"'+safe.replace(/"/g,'""')+'"';
}
function csvCostNumber(v){
 if(v===null||v===undefined||v===''||!Number.isFinite(Number(v))||Number(v)<0||Number(v)>1e9)return null;
 return Math.round(Number(v)*100);
}
function costReportCSV(selected){
 const header=['#','Order Reference','Product Title','Tracking ID',
  'Making Cost (PKR)','Shipping Cost (PKR)','Total Cost (PKR)','Cost Status'];
 const rows=[header.map(csvCostCell).join(',')];
 let sumMaking=0,sumShipping=0,missing=0;
 selected.forEach((o,i)=>{
  const making=csvCostNumber(o.finance?.making_pkr);
  const shipping=csvCostNumber(o.finance?.shipping_pkr);
  if(making!==null)sumMaking+=making;
  if(shipping!==null)sumShipping+=shipping;
  const complete=making!==null&&shipping!==null;
  if(!complete)missing++;
  const format=v=>v===null?'':(v/100).toFixed(2);
  rows.push([i+1,ref(o),o.title||'',o.shipping?.tracking_id||'',
   format(making),format(shipping),complete?format(making+shipping):'',
   complete?'Complete':'Missing cost'].map(csvCostCell).join(','));
 });
 // Grand total counts entered amounts only; blanks are never silently zeroed.
 rows.push(['','GRAND TOTAL ('+selected.length+' orders)','','',
  (sumMaking/100).toFixed(2),(sumShipping/100).toFixed(2),
  ((sumMaking+sumShipping)/100).toFixed(2),
  missing?'Includes '+missing+' incomplete orders':'All costs complete'].map(csvCostCell).join(','));
 return '\uFEFF'+rows.join('\r\n')+'\r\n';
}
app.get('/api/orders/cost-export.csv',auth,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Only production staff can export order costs');
 const raw=req.query.ids;
 if(typeof raw!=='string'||raw.length>11000||!(/^[1-9]\d{0,8}(?:,[1-9]\d{0,8})*$/.test(raw)))
  return err(res,400,'Choose valid order IDs');
 const ids=raw.split(',').map(Number);
 if(ids.length<1||ids.length>1000||new Set(ids).size!==ids.length)
  return err(res,400,'Select between 1 and 1000 unique orders');
 const selected=[];
 for(const id of ids){
  const o=orders.find(row=>row.id===id&&canActive(req.user,row));
  if(!o)return err(res,404,'Selected order missing or inaccessible. Refresh the order list.');
  selected.push(o);
 }
 const filename='FLYXJ-Selected-Order-Costs-'+new Date().toISOString().slice(0,10)+'.csv';
 res.set('Content-Type','text/csv; charset=utf-8');
 res.set('Content-Disposition','attachment; filename="'+filename+'"');
 res.set('Cache-Control','private, no-store, max-age=0');
 res.set('X-Content-Type-Options','nosniff');
 return res.status(200).send(costReportCSV(selected));
});

app.get('/api/orders',auth,(req,res)=>{
  const allowed=orders.filter(o=>canActive(req.user,o));
  res.json({orders:allowed.slice().reverse().map(publicOrder)});
});
// Recoverable deletion means previous orders, PDFs and photos remain in the private backup.
// Both original customer and staff can edit, delete and restore an order.
app.get('/api/orders/deleted',auth,(req,res)=>{
 const deleted=orders.filter(o=>o.deleted_at&&canView(req.user,o)).slice().reverse().map(publicOrder);
 return res.json({orders:deleted});
});
const editFields=['title','colour','size','shoe_size','quantity','comments','priority','expected_date','measurements'];
function normalizeEditable(v,order){
 if(!v||typeof v!=='object'||Array.isArray(v))return null;
 const updated={...order};
 if(Object.hasOwn(v,'title')){
  if(typeof v.title!=='string'||v.title.trim().length<2||v.title.trim().length>120)return null;
  updated.title=text(v.title,120);
 }
 if(Object.hasOwn(v,'colour')){
  if(typeof v.colour!=='string'||!v.colour.trim()||v.colour.trim().length>80)return null;
  updated.colour=text(v.colour,80);
 }
 if(Object.hasOwn(v,'size')){
  const value=text(v.size,80);
  if(!SIZES.includes(value)&&!SHOE_SIZES.includes(value)&&!(value.startsWith('CUSTOM:')&&value.length<=80))return null;
  updated.size=value;
 }
 if(Object.hasOwn(v,'shoe_size')){
  const value=text(v.shoe_size,30);
  if(value&&!SHOE_SIZES.includes(value)&&!(value.startsWith('CUSTOM:')&&value.length<=30))return null;
  updated.shoe_size=value;
 }
 if(Object.hasOwn(v,'quantity')){
  const q=Number(v.quantity);
  if(!Number.isInteger(q)||q<1||q>1000)return null;
  updated.quantity=q;
 }
 if(Object.hasOwn(v,'comments')){
  if(typeof v.comments!=='string'||v.comments.length>2500)return null;
  updated.comments=text(v.comments,2500);
 }
 if(Object.hasOwn(v,'priority')){
  if(!['normal','high','urgent'].includes(v.priority))return null;
  updated.priority=v.priority;
 }
 if(Object.hasOwn(v,'expected_date')){
  if(typeof v.expected_date!=='string'||v.expected_date&&!/^\d{4}-\d{2}-\d{2}$/.test(v.expected_date))return null;
  updated.expected_date=v.expected_date;
 }
 if(Object.hasOwn(v,'measurements')){
  if(!v.measurements||typeof v.measurements!=='object'||Array.isArray(v.measurements))return null;
  const measures={...order.measurements};
  for(const [key,value] of Object.entries(v.measurements)){
   if(!['bust','waist','hips','shoulder','sleeve','length','inseam','neck','other'].includes(key))return null;
   if(typeof value!=='string'||value.length>90)return null;
   measures[key]=text(value,90);
  }
  updated.measurements=measures;
 }
 return updated;
}
app.patch('/api/orders/:id/edit',auth,csrf,async(req,res)=>{
 const original=loadOrder(req,res);if(!original)return;
 const v=req.body||{};
 if(!v.updated_at||v.updated_at!==original.updated_at)return err(res,409,'Order changed. Refresh before editing.');
 const patch=normalizeEditable(v,original);
 if(!patch)return err(res,400,'Invalid order details, colour, size or measurements');
 if(!Object.keys(v).some(k=>editFields.includes(k)||k==='images'||k==='pdf'))return err(res,400,'Nothing to edit');
 const images=[],newFiles=[],newPdf=[];
 try{
  if(Object.hasOwn(v,'images')){
   if(!Array.isArray(v.images)||!v.images.length||v.images.length>MAX_IMAGES)return err(res,400,'Choose 1–8 photos');
   let bytes=0;
   for(const raw of v.images){
    const pic=imageData(raw);
    if(!pic)return err(res,400,'Each picture must be JPG, PNG or WebP under 2.5 MB');
    bytes+=pic.bytes.length;
    if(bytes>MAX_TOTAL_BYTES)return err(res,400,'Photos must total under 16 MB');
    images.push(pic);
   }
  }
  let pdf=null;
  if(Object.hasOwn(v,'pdf')){
   pdf=parsePdf(v.pdf);
   if(!pdf)return err(res,400,'Invalid PDF (maximum 30 MB)');
  }
  if(pdf){
   const name=crypto.randomUUID()+'.pdf';
   fs.writeFileSync(path.join(PDF_DIR,name),pdf,{flag:'wx'});newPdf.push(name);
   if(persistent.enabled)await persistent.uploadLocalFile(PDF_DIR,name,'pdfs');
   patch.pdf_file=name;
  }
  if(images.length){
   for(const pic of images){
    const name=crypto.randomUUID()+'.'+pic.ext;
    fs.writeFileSync(path.join(PHOTO_DIR,name),pic.bytes,{flag:'wx'});
    newFiles.push(name);
    if(persistent.enabled)await persistent.uploadLocalFile(PHOTO_DIR,name,'photos');
   }
   patch.image_files=newFiles.slice();
  }
  // Preserve production approvals, finance and conversations; changes to design
  // after approval require renewed approval before cutting or stitching.
  if(patch.pdf_file!==original.pdf_file||patch.size!==original.size||
     patch.colour!==original.colour||patch.image_files!==original.image_files){
    if(original.approval?.status==='approved')
       patch.approval={status:'not_requested',note:'Order design updated; approval needs renewal',updated_at:now()};
  }
  history(patch,req.user.username,'Order edited'+(newFiles.length?' (reference photos replaced)':'')+(newPdf.length?' (PDF replaced)':''),'edited');
  const index=orders.indexOf(original);orders[index]=patch;
  try{await save()}catch(e){orders[index]=original;throw e}
  pushOrder(patch,'order','Order details updated');
  return res.json({order:publicOrder(patch)});
 }catch(e){
  for(const name of newFiles){try{fs.unlinkSync(path.join(PHOTO_DIR,name))}catch{}}
  for(const name of newPdf){try{fs.unlinkSync(path.join(PDF_DIR,name))}catch{}}
  console.warn('Order edit failed:',e.message);
  return err(res,503,'Order update could not be saved');
 }
});
app.delete('/api/orders/:id',auth,csrf,async(req,res)=>{
 const current=loadOrder(req,res);if(!current)return;
 if(req.body?.updated_at!==current.updated_at)return err(res,409,'Order changed. Refresh before deleting.');
 const index=orders.indexOf(current);
 const next={...current,deleted_at:now(),deleted_by:req.user.username};
 history(next,req.user.username,'Order moved to Recently Deleted','deleted');
 orders[index]=next;
 try{await save()}catch(e){orders[index]=current;return err(res,503,'Could not delete order safely')}
 pushOrder(next,'order','Order moved to Recently Deleted');
 return res.json({ok:true,recoverable:true});
});
app.post('/api/orders/:id/restore',auth,csrf,async(req,res)=>{
 const id=Number(req.params.id),current=orders.find(o=>o.id===id);
 if(!current||!canView(req.user,current)||!current.deleted_at)return err(res,404,'Deleted order not found');
 const index=orders.indexOf(current);
 const next={...current,deleted_at:null,deleted_by:null};
 history(next,req.user.username,'Order restored from Recently Deleted','restored');
 orders[index]=next;
 try{await save()}catch(e){orders[index]=current;return err(res,503,'Could not restore order')}
 pushOrder(next,'order','Order restored');
 return res.json({order:publicOrder(next)});
});
// Durable User B WhatsApp media queue. Every media receipt is saved in the
// existing private Supabase order state so retry/restart does not re-send
// previously accepted attachments. No customer-facing WhatsApp controls.
const waInFlight=new Set();
let waQueue=Promise.resolve();
async function readWhatsAppAttachments(order){
 const pdf=order.pdf_file?await persistent.retrieveOrLocal(PDF_DIR,order.pdf_file,'pdfs'):null;
 if(!pdf)throw Error('Original PDF unavailable for WhatsApp file transfer');
 const images=Array.isArray(order.image_files)?order.image_files.slice(0,4):[];
 const photos=[];
 for(const name of images){
  if(!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(name))throw Error('Invalid private photo name');
  const bytes=await persistent.retrieveOrLocal(PHOTO_DIR,name,'photos');
  if(!bytes)throw Error('Reference photo missing from private storage');
  photos.push(bytes);
 }
 if(!photos.length&&typeof order.image==='string'){
  const legacy=imageData(order.image);
  if(legacy)photos.push(legacy.bytes);
 }
 if(!photos.length)throw Error('No photos available for WhatsApp attachment');
 return {pdf,photos};
}
function mediaStatus(order){
 const delivery=order.whatsapp_delivery||{};
 return {status:delivery.status||'not_sent',
    accepted_files:Object.keys(delivery.sent||{}).length,
    total_files:delivery.total||Math.min(4,order.image_files?.length||1)+2,
    recipient:whatsapp.RECIPIENT,
    automatic_enabled:whatsapp.whatsappConfigured(),
    mode:'direct_media_only',links_sent:false,
    delivery_confirmed:false};
}
function queueWhatsApp(order){
 if(!whatsapp.whatsappConfigured())return {status:'not_connected'};
 if(waInFlight.has(order.id))return {status:'in_progress'};
 const previous=order.whatsapp_delivery||{};
 if(previous.status==='accepted_by_provider')return {status:'already_accepted'};
 order.whatsapp_delivery={status:'queued',sent:previous.sent||{},total:previous.total||0,
  updated_at:now(),attempts:(previous.attempts||0)+1};
 waInFlight.add(order.id);
 waQueue=waQueue.catch(()=>{}).then(async()=>{
  const current=orders.find(o=>o.id===order.id);
  if(!current||current.deleted_at)return;
  const progress=current.whatsapp_delivery;
  progress.status='uploading';
  await save();
  try{
   const result=await whatsapp.sendOrderFiles(current,readWhatsAppAttachments,{
    sent:progress.sent,
    onAccepted:async(key,id)=>{
     progress.sent[key]=id;
     progress.updated_at=now();
     // Save immediately after each Meta-accepted media message.
     await save();
    }
   });
   progress.status=result.status;
   progress.total=result.total;
   progress.updated_at=now();
   await save();
   console.log('WhatsApp User B media accepted:',current.id,
    result.accepted+'/'+result.total,'individual file messages; delivery unconfirmed');
  }catch(e){
   progress.status='failed';
   progress.updated_at=now();
   progress.error_code=typeof e.code==='number'?e.code:null;
   await save().catch(x=>console.error('Media progress checkpoint failed:',x.message));
   console.warn('WhatsApp User B media transfer stopped for order',current.id,
    String(e.message).slice(0,110));
  }
 }).finally(()=>waInFlight.delete(order.id));
 return {status:'queued'};
}
app.get('/api/orders/:id/whatsapp',auth,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Only User B can access WhatsApp media forwarding');
 const o=loadOrder(req,res);if(!o)return;
 return res.json(mediaStatus(o));
});
app.post('/api/orders/:id/whatsapp/send-files',auth,csrf,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Only User B can send WhatsApp media');
 const o=loadOrder(req,res);if(!o)return;
 const result=queueWhatsApp(o);
 if(result.status==='not_connected')return err(res,503,'WhatsApp Business media templates not connected. Configure Meta sender/token and approved image/document templates.');
 return res.status(result.status==='queued'?202:200).json({...result,...mediaStatus(o)});
});
// Staff assignments are durable order fields, with conflict control and audit trail.
app.patch('/api/orders/:id/assign',auth,csrf,async(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const existing=loadOrder(req,res);if(!existing)return;
 if(req.body?.updated_at!==existing.updated_at)return err(res,409,'Order changed. Refresh and try again.');
 const assigned=text(req.body?.assigned_to,30);
 const allowed=[users[1].name,...additionalStaff.filter(u=>u.kind!==PRIMARY_PASSWORD_KIND&&u.active!==false).map(u=>u.name)];
 if(assigned&&!allowed.includes(assigned))return err(res,400,'Select an active staff account');
 const previous=existing;
 const next={...existing,assigned_to:assigned};
 history(next,req.user.username,assigned?'Assigned to '+assigned:'Staff assignment cleared','assignment');
 const index=orders.indexOf(existing);orders[index]=next;
 try{await save();pushOrder(next,'assignment','Production assignment updated');res.json({order:publicOrder(next)})}
 catch(e){orders[index]=previous;err(res,503,'Could not save staff assignment')}
});
app.get('/api/orders/:id',auth,(req,res)=>{
  const o=loadOrder(req,res);if(o)res.json({order:publicOrder(o)});
});
app.get('/api/orders/:id/photos/:index',auth,async(req,res)=>{
  const o=loadOrder(req,res);if(!o)return;
  const ix=Number(req.params.index);
  if(!Number.isInteger(ix)||ix<0)return err(res,404,'Photo not found');
  const files=Array.isArray(o.image_files)?o.image_files:[];
  if(files[ix]){
    const filename=files[ix];
    if(!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(filename))return err(res,404,'Photo not found');
    const abs=path.join(PHOTO_DIR,filename);
    if(fs.existsSync(abs))return res.sendFile(abs);
    if(persistent.enabled){
     try{
      const bytes=await persistent.download('photos',filename);
      if(bytes){res.set('Content-Type','image/'+(filename.endsWith('.jpg')?'jpeg':filename.split('.').pop()));return res.send(bytes)}
     }catch(e){return err(res,503,'Private photo storage unavailable')}
    }
    return err(res,404,'Photo unavailable');
  }
  if(ix===0&&typeof o.image==='string'){
    const parsed=imageData(o.image);
    if(!parsed)return err(res,404,'Photo unavailable');
    res.set('Content-Type',parsed.mime);
    return res.send(parsed.bytes);
  }
  return err(res,404,'Photo not found');
});
app.post('/api/orders',auth,csrf,async(req,res)=>{
  if(req.user.role!=='customer')return err(res,403,'Only customers can submit orders');
  const v=req.body||{};
  const title=text(v.title,120),colour=text(v.colour,80),size=text(v.size,80),shoe_size=text(v.shoe_size,30);
  const comments=text(v.comments,2500),qty=Number(v.quantity);
  const list=v.images|| (v.photo?[v.photo]:[]);
  if(title.length<2||!colour||!SIZES.includes(size)&&!SHOE_SIZES.includes(size)&&!(size.startsWith('CUSTOM:')&&size.length<=80))return err(res,400,'Enter dress title, valid size and colour');
  if(shoe_size&&!SHOE_SIZES.includes(shoe_size)&&!(shoe_size.startsWith('CUSTOM:')&&shoe_size.length<=30))return err(res,400,'Invalid shoes size');
  if(!validEarning(v.customer_earning_pkr))return err(res,400,'Enter User A earning in PKR (0 or higher)');
  if(v.fx_pkr_per_usd!==undefined&&v.fx_pkr_per_usd!==null&&v.fx_pkr_per_usd!==''&&
     (!Number.isFinite(Number(v.fx_pkr_per_usd))||Number(v.fx_pkr_per_usd)<=0||Number(v.fx_pkr_per_usd)>1e6))
    return err(res,400,'Enter a valid PKR per USD order exchange rate');
  if(!Number.isInteger(qty)||qty<1||qty>1000)return err(res,400,'Quantity must be 1–1000');
  if(!Array.isArray(list)||list.length<1||list.length>MAX_IMAGES)return err(res,400,'Attach 1–8 dress pictures');
  let total=0;const parsed=[];
  for(const raw of list){const p=imageData(raw);if(!p)return err(res,400,'Each picture must be JPG, PNG or WebP under 2.5 MB');total+=p.bytes.length;parsed.push(p);}
  if(total>MAX_TOTAL_BYTES)return err(res,400,'Combined photos must be under 16 MB');
  if(orders.length>=1500)return err(res,507,'Order storage limit reached; contact staff');
  const id=Math.max(reservedOrderId,orders.reduce((n,o)=>Math.max(n,Number(o.id)||0),0))+1;
   reservedOrderId=id;
  const created_at=now(),createdDate=new Date(created_at),reference='FXJ-'+createdDate.getUTCFullYear()+'-'+String(createdDate.getUTCMonth()+1).padStart(2,'0')+'-'+String(id).padStart(6,'0');
  const pdfBytes=parsePdf(v.pdf);
  if(!pdfBytes)return err(res,400,'Attach a valid PDF under 30 MB. Auto-compressed upload is supported.');
  const keys=['bust','waist','hips','shoulder','sleeve','length','inseam','neck','other'];
  const measurements={};
  if(v.measurements&&typeof v.measurements==='object'&&!Array.isArray(v.measurements))
    for(const k of keys)if(v.measurements[k]!=null)measurements[k]=text(String(v.measurements[k]),90);
  const pdfName=crypto.randomUUID()+'.pdf',image_files=[];
  try {
    fs.writeFileSync(path.join(PDF_DIR,pdfName),pdfBytes,{flag:'wx'});
    for(const p of parsed){
      const filename=crypto.randomUUID()+'.'+p.ext;
      fs.writeFileSync(path.join(PHOTO_DIR,filename),p.bytes,{flag:'wx'});
      image_files.push(filename);
    }
    const o={id,reference,title,colour,size,shoe_size,assigned_to:'',customer_earning_pkr:Math.round(Number(v.customer_earning_pkr)*100)/100,quantity:qty,comments,status:'pending',
      pdf_file:pdfName,measurements,finished_files:[],finance:{...financeDefault(),fx_pkr_per_usd:v.fx_pkr_per_usd?Math.round(Number(v.fx_pkr_per_usd)*100)/100:null},
      approval:{status:'not_requested',note:'',updated_at:null},
      expected_date:/^\d{4}-\d{2}-\d{2}$/.test(v.expected_date||'')?v.expected_date:'',
      priority:['normal','high','urgent'].includes(v.priority)?v.priority:'normal',
      customer:req.user.username,ordered_by:req.user.username,created_at,updated_at:created_at,
      image_files,shipping:shipDefault(),return_shipping:shipDefault(),messages:[],
      whatsapp_delivery:{status:whatsapp.whatsappConfigured()?'queued':'not_connected',sent:{},attempts:0,total:Math.min(4,image_files.length)+2},
      history:[{id:crypto.randomUUID(),at:created_at,by:req.user.username,kind:'created',label:'Order submitted'}]};
    if(persistent.enabled){
     await persistent.uploadLocalFile(PDF_DIR,pdfName,'pdfs');
     for(const filename of image_files)await persistent.uploadLocalFile(PHOTO_DIR,filename,'photos');
    }
    orders.push(o);
    try{await save()}catch(ex){orders.pop();throw ex;}
    pushOrder(o,'order','New dress order submitted');
    // User A cannot send anything to WhatsApp or obtain media credentials.
    // A configured Meta business sender automatically queues SIX actual
    // media files (PDF, combined image, first four separate photographs).
    // Manual WhatsApp sharing is initiated by the user from the order page.
    res.status(201).json({order:publicOrder(o)});
  }catch(ex){
    image_files.forEach(f=>{try{fs.unlinkSync(path.join(PHOTO_DIR,f))}catch{}});
    try{fs.unlinkSync(path.join(PDF_DIR,pdfName))}catch{}
    console.error('Order create failed:',ex.message);
    err(res,500,'Could not save order. Please try again');
  }
});
app.post('/api/orders/:id/messages',auth,csrf,async(req,res)=>{
  const o=loadOrder(req,res);if(!o)return;
  const message=text(req.body&&req.body.message,1000);
  if(!message)return err(res,400,'Write a message');
  if(!Array.isArray(o.messages))o.messages=[];
  o.messages.push({id:crypto.randomUUID(),at:now(),by:req.user.username,role:req.user.role,text:message});
  history(o,req.user.username,'New message added','message');
  try{await save();pushOrder(o,'message','New order conversation message');res.json({order:publicOrder(o)})}catch{err(res,500,'Message could not be saved')}
});
app.patch('/api/orders/:id/status',auth,csrf,async(req,res)=>{
  if(req.user.role!=='staff')return err(res,403,'Staff only');
  const o=loadOrder(req,res);if(!o)return;
  const status=text(req.body&&req.body.status,40),note=text(req.body&&req.body.staff_note,1000);
  if(!STATUSES.includes(status))return err(res,400,'Choose a valid status');
  // Validate the whole change before changing an order in memory or on disk.
  let nextShipping=o.shipping||shipDefault(),nextFinance=o.finance||financeDefault();
  if(req.body?.shipping){
    const sh=req.body.shipping;
    const courier=text(sh.courier,100),tracking_id=text(sh.tracking_id,120),tracking_url=safeUrl(sh.tracking_url);
    if(tracking_url===null)return err(res,400,'Courier tracking link must be HTTPS');
    nextShipping={courier,tracking_id,tracking_url,updated_at:now()};
  }
  if(req.body?.finance){
    const f=normalizeFinance(req.body.finance,o.finance);
    if(!f)return err(res,400,'Enter making cost, shipping cost in PKR, and PKR/USD rate');
    nextFinance=f;
  }
  const nextShippedQuantity=req.body?.shipped_quantity===undefined
    ?(Number.isInteger(o.shipped_quantity)?o.shipped_quantity:(isShipped(o)?o.quantity:0))
    :Number(req.body.shipped_quantity);
  if(!Number.isInteger(nextShippedQuantity)||nextShippedQuantity<0||nextShippedQuantity>o.quantity)
    return err(res,400,'Shipped quantity must be between 0 and ordered quantity');
  if(['shipped','delivered','completed'].includes(status)&&(!validFinance(nextFinance)||!nextShipping?.courier||!nextShipping?.tracking_id))
    return err(res,400,'Shipping requires courier, tracking ID, making cost, shipping cost and PKR per USD rate');
  if(['cutting','stitching'].includes(status)&&o.pdf_file&&o.approval?.status!=='approved')
    return err(res,400,'Customer approval required before cutting or stitching');
  o.shipping=nextShipping;o.finance=nextFinance;
  o.status=status;o.staff_note=note;
  o.shipped_quantity=isShipped(o)?(req.body?.shipped_quantity===undefined&&nextShippedQuantity===0?o.quantity:nextShippedQuantity):nextShippedQuantity;
  if(isShipped(o)&&!o.finance.recognized_at)o.finance.recognized_at=now();
  if(status==='shipped'&&!o.shipped_at)o.shipped_at=now();
  o.completed_at=['delivered','completed'].includes(status)?now():null;
  history(o,req.user.username,'Status changed to '+status.replaceAll('_',' ')+(note?' · '+note:''),'status');
  try{await save();pushOrder(o,'status','Order stage updated');if(isShipped(o))notifyCustomerTracking(o);res.json({order:publicOrder(o)})}catch{err(res,500,'Status could not be saved')}
});
app.patch('/api/orders/:id/shipping',auth,csrf,async(req,res)=>{
  if(req.user.role!=='staff')return err(res,403,'Staff only');
  const o=loadOrder(req,res);if(!o)return;
  const courier=text(req.body&&req.body.courier,100);
  const tracking_id=text(req.body&&req.body.tracking_id,120);
  const tracking_url=safeUrl(req.body&&req.body.tracking_url);
  if(tracking_url===null)return err(res,400,'Tracking URL must start with https://');
  const suppliedQuantity=req.body?.shipped_quantity;
  const shippedQuantity=suppliedQuantity===undefined?(Number.isInteger(o.shipped_quantity)?o.shipped_quantity:(isShipped(o)?o.quantity:0)):Number(suppliedQuantity);
  if(!Number.isInteger(shippedQuantity)||shippedQuantity<0||shippedQuantity>o.quantity)return err(res,400,'Shipped pieces must be between 0 and order quantity');
  if(!courier&&!tracking_id)return err(res,400,'Enter courier or tracking ID');
  o.shipping={courier,tracking_id,tracking_url,updated_at:now()};
  o.shipped_quantity=shippedQuantity;
  history(o,req.user.username,'Shipping tracking updated · '+shippedQuantity+' of '+o.quantity+' shipped','shipping');
  try{await save();notifyCustomerTracking(o);pushOrder(o,'shipping','Courier tracking updated');res.json({order:publicOrder(o)})}catch{err(res,500,'Shipping details could not be saved')}
});
app.post('/api/orders/:id/return',auth,csrf,async(req,res)=>{
  if(req.user.role!=='customer')return err(res,403,'Customer only');
  const o=loadOrder(req,res);if(!o)return;
  const courier=text(req.body&&req.body.courier,100);
  const tracking_id=text(req.body&&req.body.tracking_id,120);
  const note=text(req.body&&req.body.note,1000);
  if(!tracking_id||!courier)return err(res,400,'Enter return courier and tracking ID');
  o.return_shipping={courier,tracking_id,tracking_url:'',note,updated_at:now()};
  history(o,req.user.username,'Return tracking submitted','return');
  try{await save();pushOrder(o,'return','Return tracking received');res.json({order:publicOrder(o)})}catch{err(res,500,'Return tracking could not be saved')}
});

// Temporary maker image is not business data: never changes orders or Supabase.
// Android WebView may not pass login cookies to its native DownloadManager.
// A staff/customer-only POST issues a 10-minute high-entropy capability URL;
// the eventual file GET works in a normal mobile browser without cookies.
// The token is private, never included in WhatsApp messages or public pages.
const mobileFileTickets=new Map();
function cleanMobileFileTickets(forInsert=false){
 const current=Date.now();
 for(const [ticket,entry] of mobileFileTickets)
  if(entry.expires<=current)mobileFileTickets.delete(ticket);
 while(mobileFileTickets.size>(forInsert?63:64))mobileFileTickets.delete(mobileFileTickets.keys().next().value);
}
app.post('/api/orders/:id/mobile-file',auth,csrf,async(req,res)=>{
 const o=loadOrder(req,res);if(!o)return;
 const kind=req.body?.kind;
 if(!['pdf','maker','batch-maker','photo'].includes(kind))return err(res,400,'Choose PDF, reference photo or Maker Image');
 if(['maker','batch-maker'].includes(kind)&&req.user.role!=='staff')return err(res,403,'Maker Image download is User B only');
 const batchIndex=Number(req.body?.sequence),batchTotal=Number(req.body?.total);
 if((kind==='batch-maker'||(kind==='photo'&&(req.body?.sequence!==undefined||req.body?.total!==undefined)))&&(!Number.isInteger(batchIndex)||batchIndex<1||batchIndex>6||!Number.isInteger(batchTotal)||batchTotal<1||batchTotal>6||batchIndex>batchTotal))
   return err(res,400,'Batch sequence must be between 1 and 6');
 try{
  let bytes=null,filename='',mime='';
  if(kind==='pdf'){
   if(!o.pdf_file||!/^[a-f0-9-]{36}\.pdf$/.test(o.pdf_file))return err(res,404,'Original PDF not found');
   const pdf=await persistent.retrieveOrLocal(PDF_DIR,o.pdf_file,'pdfs');
   if(!pdf||!pdf.subarray(0,1024).includes(Buffer.from('%PDF-')))
    return err(res,404,'Original PDF unavailable. Ask the customer to replace the PDF.');
   filename=ref(o)+'-SPEC.pdf';mime='application/pdf';
  }else if(kind==='photo'){
   const index=Number(req.body?.index);
   if(!Number.isInteger(index)||index<0||index>=8)return err(res,400,'Choose a valid photo');
   const name=Array.isArray(o.image_files)?o.image_files[index]:null;
   let photo=null;
   if(name&&/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(name))photo=await persistent.retrieveOrLocal(PHOTO_DIR,name,'photos');
   else if(index===0&&typeof o.image==='string')photo=imageData(o.image)?.bytes;
   if(!photo)return err(res,404,'Reference photo unavailable');
   const ext=name?.split('.').pop()||'jpg';
   bytes=photo;filename=(Number.isInteger(batchIndex)&&Number.isInteger(batchTotal)&&batchTotal>=batchIndex&&batchIndex>=1&&batchTotal<=6?String(batchIndex).padStart(2,'0')+'-OF-'+String(batchTotal).padStart(2,'0')+'-'+String(index+1).padStart(2,'0')+'-':'')+ref(o)+'-PHOTO-'+(index+1)+'.'+ext;
   mime=ext==='jpg'?'image/jpeg':'image/'+ext;
  }else{
   const names=Array.isArray(o.image_files)?o.image_files.slice(0,4):[];
   const photos=[];
   for(const name of names){
    if(!/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(name))return err(res,404,'A reference photo is invalid');
    const photo=await persistent.retrieveOrLocal(PHOTO_DIR,name,'photos');
    if(!photo)return err(res,404,'A reference photo is missing from storage');
    photos.push(photo);
   }
   if(!photos.length&&typeof o.image==='string'){
    const parsed=imageData(o.image);if(parsed)photos.push(parsed.bytes);
   }
   if(!photos.length)return err(res,404,'This order has no reference photos');
   // Exactly one PNG file is built on the server: no Canvas, base64 upload,
   // Blob URL, JS click or WebView storage permission required.
   const sharp=require('sharp');
   const jpg=await require('./maker-compose.js').makerCollage(photos,{size:o.size,colour:o.colour,
     orderLabel:kind==='batch-maker'?ref(o):'',sequence:kind==='batch-maker'?String(batchIndex).padStart(2,'0')+'/'+String(batchTotal).padStart(2,'0'):'',
     quantity:kind==='batch-maker'?'QTY '+o.quantity:'',
     deliveryDate:/^\d{4}-\d{2}-\d{2}$/.test(o.expected_date||'')?
      new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(new Date(o.expected_date+'T00:00:00Z')):'Not set'});
   bytes=await sharp(jpg).png({compressionLevel:9}).toBuffer();
   if(bytes.length>12*1024*1024)throw Error('Combined image is too large for mobile download');
   filename=(kind==='batch-maker'?String(batchIndex).padStart(2,'0')+'-OF-'+String(batchTotal).padStart(2,'0')+'-'+(req.body?.cardLast===true?'99-':''):'')+ref(o)+(kind==='batch-maker'&&req.body?.cardLast===true?'-ORDER-DETAILS':'-MAKER-IMAGE')+'.png';mime='image/png';
  }
  cleanMobileFileTickets(true);
  const token=crypto.randomBytes(32).toString('hex');
  mobileFileTickets.set(token,{orderId:o.id,kind,filename,mime,bytes,
   pdfFile:kind==='pdf'?o.pdf_file:null,expires:Date.now()+10*60*1000});
  const url='/api/mobile-file/'+token;
  res.set('Cache-Control','private, no-store');
  return res.json({url,preview_url:kind==='maker'?url+'?preview=1':null,
   filename,expires_in_seconds:600,kind});
 }catch(e){
  console.warn('Mobile download preparation failed for order',o.id,':',e.message);
  return err(res,503,'Could not prepare the file. Check reference files and retry.');
 }
});
// One secure PDF preserves exact order-by-order photo + details grouping.
// Multi-file WhatsApp intents cannot interleave captions between photos.
app.post(['/api/orders/ordered-share-pdf','/api/orders/ordered-share-image'],auth,csrf,async(req,res)=>{
 const asImage=req.path.endsWith('ordered-share-image');
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const rows=req.body?.orders;
 if(!Array.isArray(rows)||rows.length<1||rows.length>6)return err(res,400,'Select 1 to 6 orders');
 const ids=new Set(),plans=[];let total=0;
 try{
  for(const row of rows){
   const id=Number(row?.id),indexes=row?.photoIndexes;
   if(!Number.isInteger(id)||id<1||ids.has(id)||!Array.isArray(indexes)||indexes.length<1||indexes.length>8)
    return err(res,400,'Invalid or repeated order/photo selection');
   ids.add(id);
   const o=orders.find(v=>v.id===id&&!v.deleted_at);
   if(!o)return err(res,404,'An order is no longer available');
   if(typeof row.updatedAt==='string'&&row.updatedAt!==o.updated_at)
    return err(res,409,'Order changed: reopen sharing for current details');
   const names=Array.isArray(o.image_files)?o.image_files:[];
   const imageCount=names.length||(typeof o.image==='string'?1:0);
   const photos=[];const used=new Set();
   for(const idx of indexes){
    if(!Number.isInteger(idx)||idx<0||idx>=imageCount||used.has(idx))
     return err(res,400,'Invalid photo selection');
    used.add(idx);let bytes=null;
    const file=names[idx];
    if(file&&/^[a-f0-9-]{36}\.(jpg|png|webp)$/.test(file))
     bytes=await persistent.retrieveOrLocal(PHOTO_DIR,file,'photos');
    else if(idx===0&&!names.length&&typeof o.image==='string')bytes=imageData(o.image)?.bytes;
    if(!bytes)return err(res,404,'Original photo unavailable: '+ref(o));
    photos.push(bytes);
   }
   total+=photos.length;
   plans.push({order:o,photos});
  }
  if(total>48)return err(res,400,'Maximum 48 original photos');
  const composer=require('./ordered-share-pdf.js');
  const bytes=asImage?await composer.makeImage(plans):await composer.make(plans);
  const filename='FLYXJ-'+plans.length+'-ORDERS-EXACT-SEQUENCE.'+(asImage?'jpg':'pdf');
  const mime=asImage?'image/jpeg':'application/pdf';
  cleanMobileFileTickets(true);
  const token=crypto.randomBytes(32).toString('hex');
  mobileFileTickets.set(token,{orderId:plans[0].order.id,orderIds:plans.map(x=>x.order.id),
   kind:asImage?'ordered-share-image':'ordered-share-pdf',
   filename,mime,bytes,expires:Date.now()+10*60*1000});
  res.set('Cache-Control','private, no-store');
  return res.json({url:'/api/mobile-file/'+token,filename,mime,
   orders:plans.length,photos:total,expires_in_seconds:600});
 }catch(e){console.warn('Ordered sharing failed:',e.message);return err(res,503,'Could not prepare ordered pack. Check files and retry.')}
});

app.get('/api/mobile-file/:ticket',async(req,res)=>{
 const token=req.params.ticket;
 if(!/^[a-f0-9]{64}$/.test(token))return err(res,404,'Download expired');
 cleanMobileFileTickets();
 const ticket=mobileFileTickets.get(token);
 if(!ticket||ticket.expires<=Date.now())return err(res,404,'Download link expired. Reopen the order and try again.');
 const o=orders.find(o=>o.id===ticket.orderId&&!o.deleted_at);
 if(!o||ticket.orderIds?.some(id=>!orders.some(x=>x.id===id&&!x.deleted_at)))return err(res,404,'An order in this pack is no longer available');
 try{
  const bytes=ticket.kind!=='pdf'?ticket.bytes:
   await persistent.retrieveOrLocal(PDF_DIR,ticket.pdfFile,'pdfs');
  if(!Buffer.isBuffer(bytes)||!bytes.length)return err(res,404,'File unavailable. Prepare a new download link.');
  res.set('Content-Type',ticket.mime);
  res.set('Content-Disposition',(ticket.kind!=='pdf'&&req.query.preview==='1'?'inline':'attachment')+
   '; filename="'+ticket.filename+'"');
  res.set('Cache-Control','private, no-store, max-age=0');
  res.set('Referrer-Policy','no-referrer');
  res.set('X-Content-Type-Options','nosniff');
  return res.send(bytes);
 }catch(e){
  console.warn('Mobile download unavailable:',e.message);
  return err(res,503,'Private storage is temporarily unavailable. Retry shortly.');
 }
});
// Browser combines photos into one PNG; this route supports Android downloads.
const makerImageTickets=new Map();
function purgeMakerTickets(){
 const time=Date.now();
 for(const [key,entry] of makerImageTickets)if(entry.expires<time)makerImageTickets.delete(key);
 while(makerImageTickets.size>=5)makerImageTickets.delete(makerImageTickets.keys().next().value);
}
app.post('/api/orders/:id/maker-image',auth,csrf,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const o=loadOrder(req,res);if(!o)return;
 const raw=req.body?.png;
 if(typeof raw!=='string'||raw.length>14*1024*1024)return err(res,400,'Invalid combined image');
 const match=/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw);
 if(!match)return err(res,400,'Upload a PNG image');
 const buffer=Buffer.from(match[1],'base64');
 const pngSignature=Buffer.from('89504e470d0a1a0a','hex');
 if(buffer.length<70||buffer.length>10*1024*1024||
    !buffer.subarray(0,8).equals(pngSignature)||
    buffer.toString('ascii',12,16)!=='IHDR'||
    buffer.readUInt32BE(16)!==1200||buffer.readUInt32BE(20)!==1400||
    buffer.readUInt32BE(buffer.length-8)!==0x49454e44)
    return err(res,400,'Invalid collage PNG dimensions or structure');
 purgeMakerTickets();
 const ticket=crypto.randomUUID();
 makerImageTickets.set(ticket,{orderId:o.id,username:req.user.username,bytes:buffer,expires:Date.now()+3*60*1000});
 return res.json({url:'/api/orders/'+o.id+'/maker-image/'+ticket});
});
app.get('/api/orders/:id/maker-image/:ticket',auth,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const o=loadOrder(req,res);if(!o)return;
 const ticket=req.params.ticket;
 if(!/^[a-f0-9-]{36}$/.test(ticket))return err(res,404,'Maker image not found');
 const found=makerImageTickets.get(ticket);
 if(!found||found.expires<Date.now()||found.orderId!==o.id||found.username!==req.user.username)
   return err(res,404,'Maker image expired. Tap Download Maker Image again.');
 res.set('Cache-Control','private,no-store');
 res.set('Content-Type','image/png');
 res.set('Content-Disposition','attachment; filename="'+ref(o)+'-MAKER-IMAGE.png"');
 return res.send(found.bytes);
});
app.get('/api/orders/:id/address',auth,async(req,res)=>{
 const order=loadOrder(req,res);if(!order)return;
 // Prefer a customer-confirmed address, otherwise use a best-effort searchable PDF extraction.
 if(typeof order.delivery_address==='string'&&order.delivery_address.trim())
   return res.json({address:order.delivery_address.trim(),source:'confirmed_address',reliable:true});
 if(!order.pdf_file||!/^[a-f0-9-]{36}\.pdf$/.test(order.pdf_file))
   return res.json({address:null,source:'no_pdf',reliable:false});
 const fullPath=path.join(PDF_DIR,order.pdf_file);
 if(!fs.existsSync(fullPath)&&!persistent.enabled)return res.json({address:null,source:'pdf_missing',reliable:false});
 try{
  const pdf=await persistent.retrieveOrLocal(PDF_DIR,order.pdf_file,'pdfs');
  if(!pdf)return res.json({address:null,source:'pdf_missing',reliable:false});
  const parsed=require('./pdf-address.js').extractDeliveryAddress(pdf);
  return res.json(parsed);
 }catch(e){
  console.warn('PDF address extraction unavailable:',e.message);
  return res.json({address:null,source:'unavailable',reliable:false});
 }
});
app.get('/api/orders/:id/pdf',auth,(req,res)=>{
 const o=loadOrder(req,res);if(!o)return;
 return storedAttachment(req,res,PDF_DIR,o.pdf_file,'application/pdf',true);
});
app.get('/api/orders/:id/finished/:index',auth,(req,res)=>{
 const o=loadOrder(req,res);if(!o)return;
 const ix=Number(req.params.index);
 if(!Number.isInteger(ix)||ix<0||ix>9)return err(res,404,'Photo not found');
 const file=o.finished_files?.[ix];
 return storedAttachment(req,res,PHOTO_DIR,file,'image/'+(file?.endsWith('.jpg')?'jpeg':file?.split('.').pop()));
});
app.post('/api/orders/:id/finished',auth,csrf,async(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const o=loadOrder(req,res);if(!o)return;
 const p=imageData(req.body?.photo);
 if(!p)return err(res,400,'Upload JPG, PNG or WebP under 2.5MB');
 if((o.finished_files||[]).length>=10)return err(res,400,'Maximum 10 finished photos');
 const name=crypto.randomUUID()+'.'+p.ext;
 try {
  fs.writeFileSync(path.join(PHOTO_DIR,name),p.bytes,{flag:'wx'});
  if(persistent.enabled)await persistent.uploadLocalFile(PHOTO_DIR,name,'photos');
  o.finished_files=[...(o.finished_files||[]),name];
  history(o,req.user.username,'Finished-product photo uploaded','photo');
  await save();pushOrder(o,'photo','Finished photo uploaded');
  res.json({order:publicOrder(o)});
 } catch(e) {try{fs.unlinkSync(path.join(PHOTO_DIR,name))}catch{};err(res,500,'Photo save failed')}
});
app.post('/api/orders/:id/request-approval',auth,csrf,async(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const o=loadOrder(req,res);if(!o)return;
 if(isShipped(o)||o.status==='cancelled')return err(res,400,'Order already closed');
 o.approval={status:'requested',note:text(req.body?.note,1000),updated_at:now(),by:req.user.username};
 o.status='awaiting_approval';
 history(o,req.user.username,'Design approval requested','approval');
 try{await save();pushOrder(o,'approval','Design approval needed');res.json({order:publicOrder(o)})}catch{err(res,500,'Approval save failed')}
});
app.post('/api/orders/:id/approve',auth,csrf,async(req,res)=>{
 if(req.user.role!=='customer')return err(res,403,'Customer only');
 const o=loadOrder(req,res);if(!o)return;
 if(o.approval?.status!=='requested')return err(res,400,'No approval requested');
 const decision=req.body?.decision;
 if(!['approved','changes_requested'].includes(decision))return err(res,400,'Invalid approval decision');
 o.approval={status:decision,note:text(req.body?.note,1000),updated_at:now(),by:req.user.username};
 o.status=decision==='approved'?'confirmed':'pending';
 history(o,req.user.username,decision==='approved'?'Design approved':'Customer requested changes','approval');
 try{await save();pushOrder(o,'approval',decision==='approved'?'Design approved':'Changes requested');res.json({order:publicOrder(o)})}catch{err(res,500,'Approval save failed')}
});
app.patch('/api/orders/:id/customer-earning',auth,csrf,async(req,res)=>{
 if(req.user.role!=='customer')return err(res,403,'Only User A may edit their earning');
 const o=loadOrder(req,res);if(!o)return;
 let earningPkr;
 const raw=req.body?.amount,currency=req.body?.currency;
 if(raw!==undefined){
   const amount=Number(raw),rate=Number(req.body?.fx_pkr_per_usd??o.finance?.fx_pkr_per_usd);
   if(!['USD','PKR'].includes(currency)||raw===''||!Number.isFinite(amount)||amount<0||amount>1e9||
       !Number.isFinite(rate)||rate<=0||rate>1e6)
     return err(res,400,'Enter an earning amount, USD/PKR currency and order FX rate');
   const existing=Number(o.finance?.fx_pkr_per_usd);
   if(existing>0&&Math.abs(rate-existing)>0.005)
     return err(res,400,'Order FX rate is already set. Use the same rate or ask User B to correct it first');
   earningPkr=Math.round((currency==='USD'?amount*rate:amount)*100)/100;
   if(!validEarning(earningPkr))return err(res,400,'Converted earning exceeds allowed amount');
   if(!(existing>0))o.finance={...(o.finance||financeDefault()),fx_pkr_per_usd:Math.round(rate*100)/100};
 }else{
   if(!validEarning(req.body?.customer_earning_pkr))return err(res,400,'Enter a valid PKR earning');
   earningPkr=Math.round(Number(req.body.customer_earning_pkr)*100)/100;
 }
 const original=o.customer_earning_pkr;
 const oldFinance=structuredClone(o.finance||financeDefault());
 o.customer_earning_pkr=earningPkr;
 history(o,req.user.username,'User A earning updated','finance');
 try{await save();pushOrder(o,'finance','User A earning updated');return res.json({order:publicOrder(o)})}
 catch(e){o.customer_earning_pkr=original;o.finance=oldFinance;return err(res,503,'Could not save earning')}
});
app.patch('/api/orders/:id/finance',auth,csrf,async(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 const o=loadOrder(req,res);if(!o)return;
 const f=normalizeFinance(req.body,o.finance);
 if(!f)return err(res,400,'Enter a valid making cost, shipping cost or exchange rate');
 if(isShipped(o)&&!validFinance(f))return err(res,400,'Shipped orders require both costs and an FX rate');
 if(isShipped(o)&&!f.recognized_at)f.recognized_at=now();
 const before=structuredClone(o.finance||financeDefault());
 o.finance=f;
 history(o,req.user.username,'Order costs saved','finance');
 try{await save();pushOrder(o,'finance','Order costs saved');res.json({order:publicOrder(o)})}
 catch{ o.finance=before;err(res,500,'Pricing save failed') }
});


function financialReport(req){
 const allPriced=orders.filter(o=>canActive(req.user,o)).map(financeRow).filter(Boolean)
   .sort((a,b)=>new Date(a.date).getTime()-new Date(b.date).getTime());
 const list=allPriced.filter(o=>['shipped','delivered','completed'].includes(o.status));
 const keys=['sale_pkr','income_pkr','making_pkr','shipping_pkr','customer_earning_pkr','cost_pkr','profit_pkr','sale_usd','income_usd','making_usd','shipping_usd','customer_earning_usd','cost_usd','profit_usd'];
 const sum=(rows,k)=>Math.round(rows.reduce((n,o)=>n+(Number(o[k])||0),0)*100)/100;
 const totals=Object.fromEntries(keys.map(k=>[k,sum(list,k)]));
 const periods=(type,count,entries=list)=>{
  const today=new Date(),anchor=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),today.getUTCDate()));
  if(type==='weekly')anchor.setUTCDate(anchor.getUTCDate()-(anchor.getUTCDay()+6)%7);
  else anchor.setUTCDate(1);
  const series=[];
  for(let i=count-1;i>=0;i--){
   const start=new Date(anchor);
   if(type==='weekly')start.setUTCDate(start.getUTCDate()-i*7);
   else start.setUTCMonth(start.getUTCMonth()-i);
   const end=new Date(start);
   if(type==='weekly')end.setUTCDate(end.getUTCDate()+7);
   else end.setUTCMonth(end.getUTCMonth()+1);
   const group=entries.filter(o=>{const d=new Date(o.date);return d>=start&&d<end});
   const row={date:start.toISOString().slice(0,10),
    label:type==='weekly'?start.getUTCDate()+' '+start.toLocaleString('en',{month:'short',timeZone:'UTC'}):start.toLocaleString('en',{month:'short',year:'2-digit',timeZone:'UTC'}),
    orders:group.length};
   for(const k of keys)row[k]=sum(group,k);
   series.push(row);
  }
  let cumulative=0;
  for(const x of series){cumulative=Math.round((cumulative+x.profit_pkr)*100)/100;x.cumulative_profit_pkr=cumulative}
  return series;
 };
 let runningPkr=0,runningUsd=0;
 const addCumulative=entries=>{
   let pkr=0,usd=0;
   return entries.map(o=>{
     pkr=Math.round((pkr+o.profit_pkr)*100)/100;
     usd=Math.round((usd+o.profit_usd)*100)/100;
     return {...o,recognised:['shipped','delivered','completed'].includes(o.status),
       cumulative_profit_pkr:pkr,cumulative_profit_usd:usd};
   });
 };
 const rows=addCumulative(list);
 const allRows=addCumulative(allPriced);
 const estimatedTotals=Object.fromEntries(keys.map(k=>[k,sum(allPriced,k)]));
 const pendingCount=allPriced.length-list.length;
 return {rows,totals,count:rows.length,weekly:periods('weekly',10),monthly:periods('monthly',12),
   all_rows:allRows,all_count:allRows.length,all_totals:estimatedTotals,
   all_weekly:periods('weekly',10,allPriced),all_monthly:periods('monthly',12,allPriced),
   pending_count:pendingCount,
   disclaimer:'Real profit = User A net earning after Etsy fees minus making and shipping costs. Selling price is excluded entirely. All Priced includes ESTIMATES for unshipped orders; Shipped Only shows recognised shipments. Excludes other unentered expenses, taxes and refunds.'};
}
app.get('/api/finance',auth,(req,res)=>res.json(financialReport(req)));
app.get('/api/finance.csv',auth,(req,res)=>{
 const data=financialReport(req),keys=['reference','title','date','status','courier','tracking_id','customer_earning_pkr','income_pkr','making_pkr','shipping_pkr','cost_pkr','profit_pkr','customer_earning_usd','income_usd','making_usd','shipping_usd','cost_usd','profit_usd','cumulative_profit_pkr','cumulative_profit_usd','fx_pkr_per_usd'];
 const cell=v=>'"'+String(v??'').replaceAll('"','""')+'"';
 res.set('Content-Type','text/csv; charset=utf-8');
 res.set('Content-Disposition','attachment; filename="FLYXJ-financial-report.csv"');
 res.send([keys.join(','),...data.rows.map(row=>keys.map(k=>cell(row[k])).join(','))].join('\r\n'));
});


/* V35: private room is gated after normal account authentication.
 * The fixed shared code is stored as a scrypt verifier; never ship plaintext.
 * A shared 8-digit code is NOT end-to-end encryption. */
const PRIVATE_CHAT_SALT='flyxj-private-chat-v35-fixed-2026';
const PRIVATE_CHAT_HASH=process.env.FLYXJ_PRIVATE_CHAT_SCRYPT_HASH||
 '8eef71d39ad55883c5b2bc9360d8d85c6012054b0948cbb7f4425824c9c651e9';
const privateUnlocks=new Map(),privateAttempts=new Map();
const privateParticipant=req=>
 (req.user.role==='customer'&&req.user.username===users[0].name)||
 (req.user.role==='staff'&&req.user.username===users[1].name);
const privateAllowed=req=>{
 if(!privateParticipant(req))return false;
 const expires=privateUnlocks.get(req.token);
 return typeof expires==='number'&&expires>Date.now()&&expires<=req.user.expires;
};
const privateGuard=(req,res,next)=>privateAllowed(req)?next():err(res,403,'Unlock private chat first');
const isPrivateChat=m=>m.room==='private';
const chatVisible=(u,m)=>u.role==='staff'||m.from===u.username||m.to===u.username;
const chatHiddenFrom=(user,m)=>Array.isArray(m.hidden_for)&&m.hidden_for.includes(user);
const normalChatVisible=(user,m)=>!isPrivateChat(m)&&chatVisible(user,m)&&!chatHiddenFrom(user.username,m);
const chatCanAccess=(req,m)=>chatVisible(req.user,m)&&(!isPrivateChat(m)||privateAllowed(req));
const verifyPrivateCode=value=>{
 if(typeof value!=='string'||value.length>128)return false;
 const expected=Buffer.from(PRIVATE_CHAT_HASH,'hex');
 if(expected.length!==32)return false;
 const actual=crypto.scryptSync(value,PRIVATE_CHAT_SALT,32);
 return crypto.timingSafeEqual(expected,actual);
};
app.get('/api/chat/private/status',auth,(req,res)=>res.json({unlocked:privateAllowed(req)}));
app.post('/api/chat/private/unlock',auth,csrf,(req,res)=>{
 if(!privateParticipant(req))return err(res,403,'Private chat is only for User A and User B');
 const key=req.user.username+':'+(req.ip||'ip');
 const entry=privateAttempts.get(key)||{count:0,first:Date.now()};
 if(Date.now()-entry.first>15*60000){entry.count=0;entry.first=Date.now();}
 if(entry.count>=6)return err(res,429,'Too many attempts; retry in 15 minutes');
 if(!verifyPrivateCode(req.body?.password)){
  entry.count++;privateAttempts.set(key,entry);
  return err(res,403,'Incorrect private chat password');
 }
 privateAttempts.delete(key);
 privateUnlocks.set(req.token,Math.min(Date.now()+12*3600000,req.user.expires));
 res.json({ok:true,unlocked:true});
});
app.post('/api/chat/private/lock',auth,csrf,(req,res)=>{
 privateUnlocks.delete(req.token);res.json({ok:true});
});
const presentChat=m=>({id:m.id,from:m.from,to:m.to,body:m.body,at:m.at,seen_by:m.seen_by||[],
 photo_url:m.photo_file?'/api/chat/'+m.id+'/photo':null,
 room:isPrivateChat(m)?'private':'normal',edited_at:m.edited_at||null,
 deleted:!!m.deleted_at,audio_url:m.audio_base64?'/api/chat/private/'+m.id+'/audio':null});
const presentPresence=()=>({staff_online:[...trackingClients].some(c=>c.role==='staff'),
 customer_online:[...trackingClients].some(c=>c.role==='customer')});
app.get('/api/chat/private',auth,privateGuard,(req,res)=>{
 res.json({messages:directChat.filter(m=>isPrivateChat(m)&&chatCanAccess(req,m)).slice(-250).map(presentChat),presence:presentPresence()});
});
app.get('/api/chat',auth,(req,res)=>{
 res.json({messages:directChat.filter(m=>normalChatVisible(req.user,m)).slice(-300).map(presentChat),presence:presentPresence()});
});
app.post(['/api/chat','/api/chat/private'],auth,csrf,async(req,res)=>{
 const inPrivate=req.path==='/api/chat/private';
 if(inPrivate&&!privateAllowed(req))return err(res,403,'Unlock private chat first');
 const audio=inPrivate?req.body?.audio:null;
 const audioMatch=typeof audio==='string'?/^data:audio\/(webm|ogg|mp4|mpeg);base64,([A-Za-z0-9+/=]+)$/.exec(audio):null;
 const audioBytes=audioMatch?Buffer.from(audioMatch[2],'base64'):null;
 if(audio&&(!audioMatch||!audioBytes||audioBytes.length<200||audioBytes.length>750000))
  return err(res,400,'Voice recording must be 750KB or less');
 const body=text(req.body?.message,1500);
 const image=req.body?.photo,pic=image?imageData(image):null;
 if((image&&!pic)||(!body&&!pic&&!audioBytes))return err(res,400,'Enter text, photo or a supported voice recording');
 const to=req.user.role==='staff'?users[0].name:users[1].name;
 let file=null;
 try{
  if(pic){
   file=crypto.randomUUID()+'.'+pic.ext;
   fs.writeFileSync(path.join(CHAT_PHOTO_DIR,file),pic.bytes,{flag:'wx'});
   if(persistent.enabled)await persistent.uploadLocalFile(CHAT_PHOTO_DIR,file,'chat-images');
  }
  const msg={id:crypto.randomUUID(),from:req.user.username,to,body,at:now(),photo_file:file,seen_by:[req.user.username],
  ...(inPrivate?{room:'private'}:{}),
  ...(audioBytes?{audio_base64:audioBytes.toString('base64'),audio_mime:'audio/'+audioMatch[1]}:{})};
  directChat.push(msg);
  if(directChat.length>3000)directChat=directChat.slice(-3000);
  await saveAtomic(CHAT_FILE,directChat);
  const safe=presentChat(msg);
  if(inPrivate)pushEvent('private_chat_changed',{changed:true},c=>c.username===msg.from||c.username===msg.to);
  else pushEvent('chat',safe,c=>c.role==='staff'||c.username===msg.from||c.username===msg.to);
  res.status(201).json({message:safe});
 }catch(e){
  if(file)try{fs.unlinkSync(path.join(CHAT_PHOTO_DIR,file))}catch{}
  err(res,500,'Could not send chat message');
 }
});
// V35.1: Clear the regular chat for *this account only*. Other user's
// messages, attachments, private room and backups remain untouched.
// Hidden messages are never returned to the clearing account again.
app.post('/api/chat/clear',auth,csrf,async(req,res)=>{
 if(req.body?.confirm!=='CLEAR_MY_NORMAL_CHAT')return err(res,400,'Explicit confirmation required');
 const account=req.user.username;
 let cleared=0;
 for(const m of directChat){
  if(!normalChatVisible(req.user,m))continue;
  m.hidden_for=[...(Array.isArray(m.hidden_for)?m.hidden_for:[]),account];
  cleared++;
 }
 if(cleared){
  try{await saveAtomic(CHAT_FILE,directChat)}
  catch(e){console.error('Chat clear storage error',e.message);return err(res,503,'Chat could not be cleared safely')}
  pushEvent('chat_cleared',{cleared:true},c=>c.username===account);
 }
 res.json({ok:true,cleared,scope:'this-account',private_chat_unchanged:true});
});
app.get('/api/chat/:id/photo',auth,(req,res)=>{
 const m=directChat.find(x=>x.id===req.params.id);
 if(!m||!chatCanAccess(req,m)||!m.photo_file||m.deleted_at)return err(res,404,'Chat photo not found');
 const ext=m.photo_file.split('.').pop();
 return storedAttachment(req,res,CHAT_PHOTO_DIR,m.photo_file,'image/'+(ext==='jpg'?'jpeg':ext));
});
app.post('/api/chat/read',auth,csrf,async(req,res)=>{
 let changes=0;
 for(const m of directChat)if(normalChatVisible(req.user,m)&&!(m.seen_by||[]).includes(req.user.username)){
  m.seen_by=[...(m.seen_by||[]),req.user.username];changes++;
 }
 if(changes){await saveAtomic(CHAT_FILE,directChat);pushEvent('chat_read',{username:req.user.username},()=>true)}
 res.json({ok:true,marked:changes});
});

app.post('/api/chat/private/read',auth,csrf,privateGuard,async(req,res)=>{
 let count=0;
 for(const m of directChat)if(isPrivateChat(m)&&chatCanAccess(req,m)&&!(m.seen_by||[]).includes(req.user.username)){
  m.seen_by=[...(m.seen_by||[]),req.user.username];count++;
 }
 if(count){await saveAtomic(CHAT_FILE,directChat);pushEvent('private_chat_changed',{changed:true},()=>true)}
 res.json({ok:true,marked:count});
});
app.get('/api/chat/private/:id/audio',auth,privateGuard,(req,res)=>{
 const m=directChat.find(x=>x.id===req.params.id);
 if(!m||!isPrivateChat(m)||!chatCanAccess(req,m)||m.deleted_at||!m.audio_base64)return err(res,404,'Audio unavailable');
 res.set('Content-Type',m.audio_mime||'audio/webm');
 res.set('Cache-Control','private, no-store');
 res.send(Buffer.from(m.audio_base64,'base64'));
});
app.patch('/api/chat/:id',auth,csrf,async(req,res)=>{
 const m=directChat.find(x=>x.id===req.params.id);
 if(!m||!chatCanAccess(req,m))return err(res,404,'Message unavailable');
 if(m.from!==req.user.username)return err(res,403,'Only sender can edit');
 if(m.deleted_at)return err(res,409,'Deleted message cannot be edited');
 const body=text(req.body?.message,1500);
 if(!body)return err(res,400,'Message cannot be empty');
 m.body=body;m.edited_at=now();
 await saveAtomic(CHAT_FILE,directChat);
 pushEvent(isPrivateChat(m)?'private_chat_changed':'chat',isPrivateChat(m)?{changed:true}:presentChat(m),
  c=>c.username===m.from||c.username===m.to);
 res.json({message:presentChat(m)});
});
app.delete('/api/chat/:id',auth,csrf,async(req,res)=>{
 const m=directChat.find(x=>x.id===req.params.id);
 if(!m||!chatCanAccess(req,m))return err(res,404,'Message unavailable');
 if(m.from!==req.user.username)return err(res,403,'Only sender can delete');
 m.body='';m.deleted_at=now();delete m.audio_base64;m.photo_file=null;
 await saveAtomic(CHAT_FILE,directChat);
 pushEvent(isPrivateChat(m)?'private_chat_changed':'chat',isPrivateChat(m)?{changed:true}:presentChat(m),
  c=>c.username===m.from||c.username===m.to);
 res.json({ok:true,message:presentChat(m)});
});
app.get('/api/staff',auth,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only');
 res.json({can_manage:isOwner(req.user),staff:[{name:users[1].name,active:true},...additionalStaff.filter(u=>u.kind!==PRIMARY_PASSWORD_KIND).map(u=>({name:u.name,active:u.active!==false}))]});
});
app.post('/api/staff',auth,csrf,async(req,res)=>{
 if(!isOwner(req.user))return err(res,403,'Owner account required');
 const username=text(req.body?.username,30),password=req.body?.password;
 if(!/^[a-zA-Z0-9_-]{3,30}$/.test(username)||typeof password!=='string'||password.length<12||password.length>200)return err(res,400,'Use a 3-30 character username and 12+ character password');
 if([...users,...additionalStaff.filter(u=>u.kind!==PRIMARY_PASSWORD_KIND)].some(u=>typeof u.name==='string'&&u.name.toLowerCase()===username.toLowerCase()))return err(res,409,'Username already exists');
 if(additionalStaff.filter(u=>u.kind!==PRIMARY_PASSWORD_KIND).length>=15)return err(res,400,'Staff account limit reached');
 const salt=crypto.randomBytes(16).toString('hex'),hash=crypto.scryptSync(password,salt,32).toString('hex');
 additionalStaff.push({name:username,salt,hash,active:true,created_at:now(),created_by:req.user.username,role:'staff'});
 try{await saveAtomic(STAFF_FILE,additionalStaff);res.status(201).json({username})}catch{err(res,500,'Could not create staff')}
});


app.get('/api/orders/:id/summary.pdf',auth,(req,res)=>{
 if(req.user.role!=='staff')return err(res,403,'Staff only: cost and profit report');
 const o=loadOrder(req,res);if(!o)return;
 const f=financeRow(o),shipping=o.shipping||{};
 const fmt=(field,currency)=>f?f[field].toFixed(2)+' '+currency:'Not set';
 const lines=[
 'FLYXJ  |  ORDER STUDIO','PRODUCTION & COST REPORT','NOT A TAX INVOICE','',
 'Order: '+ref(o),'Dress: '+o.title,'Customer: '+(o.customer||o.ordered_by),
 'Assigned staff: '+(o.assigned_to||'Unassigned'),
 'Priority: '+(o.priority||'normal')+'  Deadline: '+(o.expected_date||'Not set'),
 'Ordered: '+o.created_at,'Size: '+o.size+'  Colour: '+o.colour+'  Quantity: '+o.quantity,
 'Status: '+o.status,'Courier: '+(shipping.courier||'Not assigned'),
 'Tracking ID: '+(shipping.tracking_id||'Not assigned'),'',
 'User A net earning: '+fmt('customer_earning_pkr','PKR'),'Making cost: '+fmt('making_pkr','PKR'),
 'Shipping cost: '+fmt('shipping_pkr','PKR'),'Total cost: '+fmt('cost_pkr','PKR'),
 'Gross profit: '+fmt('profit_pkr','PKR'),'',
 'User A net earning: '+fmt('customer_earning_usd','USD'),'Making cost: '+fmt('making_usd','USD'),
 'Shipping cost: '+fmt('shipping_usd','USD'),'Total cost: '+fmt('cost_usd','USD'),
 'Gross profit: '+fmt('profit_usd','USD'),
 'PKR per USD: '+(f?f.fx_pkr_per_usd:'Not set'),'',
 'Gross profit excludes taxes, platform fees and returns.','Created: '+now()
 ];
 res.set('Content-Type','application/pdf');
 res.set('Content-Disposition','attachment; filename="'+ref(o)+'-cost-summary.pdf"');
 res.send(require('./pdf.js')(lines));
});


// Free-hosting backup and recovery. Export sensitive private data only to authenticated staff.
app.get('/api/backup.json',auth,async(req,res)=>{
 if(!isOwner(req.user))return err(res,403,'Owner account required');
 const collect=async(dir,names,category)=>Promise.all([...new Set(names.filter(Boolean))].map(async name=>{
  try{
   const bytes=await persistent.retrieveOrLocal(dir,name,category);
   return {name,data:bytes?bytes.toString('base64'):null};
  }catch(e){console.warn('Backup missing file:',name);return {name,data:null}}
 }));
 const archive={format:'flyxj-backup-v3',created_at:now(),orders,directChat,
  additionalStaff,photos:await collect(PHOTO_DIR,orders.flatMap(o=>[...(o.image_files||[]),...(o.finished_files||[])]),'photos'),
  pdfs:await collect(PDF_DIR,orders.map(o=>o.pdf_file),'pdfs'),
  chat_photos:await collect(CHAT_PHOTO_DIR,directChat.map(m=>m.photo_file),'chat-images')};
 res.set('Content-Type','application/json');
 res.set('Content-Disposition','attachment; filename="FLYXJ-PRIVATE-backup.json"');
 res.json(archive);
});
app.post('/api/restore',auth,csrf,async(req,res)=>{
 if(!isOwner(req.user))return err(res,403,'Owner account required');
 if(req.get('x-confirm-restore')!=='REPLACE_ALL_DATA')return err(res,400,'Restore requires explicit confirmation');
 const b=req.body;
 if(b?.format!=='flyxj-backup-v3'||!Array.isArray(b.orders)||!Array.isArray(b.directChat)||!Array.isArray(b.additionalStaff)||
 b.orders.length>1500||b.directChat.length>3000||b.additionalStaff.length>16)
  return err(res,400,'Invalid backup');
 for(const key of ['photos','pdfs','chat_photos']){
  if(!Array.isArray(b[key])||b[key].length>12000)return err(res,400,'Invalid backup attachments');
  for(const f of b[key]){
   if(!/^[a-f0-9-]{36}\.(jpg|png|webp|pdf)$/.test(f?.name||'')||typeof f.data!=='string'||f.data.length>(f.name.endsWith('.pdf')?Math.ceil(MAX_PDF_BYTES*4/3)+1024:9000000))
    return err(res,400,'Unsafe backup attachment');
  }
 }
 try{
  for(const [key,dir,category] of [['photos',PHOTO_DIR,'photos'],['pdfs',PDF_DIR,'pdfs'],['chat_photos',CHAT_PHOTO_DIR,'chat-images']]){
   for(const file of b[key])if(file.data){
    const bytes=Buffer.from(file.data,'base64');
    fs.writeFileSync(path.join(dir,file.name),bytes);
    if(persistent.enabled)await persistent.upload(category,file.name,bytes);
   }
  }
  orders=b.orders;directChat=b.directChat;additionalStaff=b.additionalStaff;
  await save();await saveAtomic(CHAT_FILE,directChat);await saveAtomic(STAFF_FILE,additionalStaff);
  res.json({ok:true,orders:orders.length,chats:directChat.length});
 }catch(e){console.error('Restore error:',e.message);err(res,500,'Restore incomplete: check backup')}
});

app.use('/assets',(req,res,next)=>{res.set('Cache-Control','no-store, max-age=0');next()});
app.use('/assets',express.static(path.join(__dirname,'assets'),{index:false,maxAge:'5m'}));
app.use('/assets',express.static(path.join(__dirname,'../v2/assets'),{index:false,maxAge:'5m'}));
app.get('/chat',(req,res)=>{res.set('Cache-Control','no-store, max-age=0');res.sendFile(path.join(__dirname,'mobile-chat.html'))});
app.get('/private-chat',(req,res)=>{res.set('Cache-Control','no-store, max-age=0');res.sendFile(path.join(__dirname,'private-chat.html'))});
app.get('/order/:id',(req,res)=>{if(!/^[1-9]\d{0,8}$/.test(req.params.id))return err(res,404,'Invalid order');res.set('Cache-Control','no-store, max-age=0');res.sendFile(path.join(__dirname,'order-sheet.html'))});
app.get('/',(req,res)=>{res.set('Cache-Control','no-store, max-age=0');res.sendFile(path.join(__dirname,'index.html'))});
app.use((req,res)=>err(res,404,'Not found'));
app.use((error,req,res,next)=>{
 if(error?.type==='entity.too.large')return err(res,413,'Upload exceeds server size limit. PDF maximum is 30 MB; reduce photos too.');
 console.error('Request error:',error?.message||String(error));
 return err(res,400,'Invalid upload data. Please retry with a valid PDF.');
});
const PORT=Number(process.env.PORT)||10000;
async function startFlyxj(){
 if(persistent.enabled){
  const status=await persistent.health();
  if(!status.ok)throw Error('Private storage bridge unavailable');
  const [remoteOrders,remoteChat,remoteStaff]=await Promise.all([
   persistent.load('orders'),persistent.load('direct_chat'),persistent.load('staff_accounts')
  ]);
  const localStates={orders,direct_chat:directChat,staff_accounts:additionalStaff};
  const remoteStates={orders:remoteOrders,direct_chat:remoteChat,staff_accounts:remoteStaff};
  for(const [namespace,entries] of Object.entries(remoteStates)){
   if(entries===null){
    if(localStates[namespace].length)throw Error('Local '+namespace+' data needs explicit backup and migration; refusing unsafe startup');
    if(process.env.FLYXJ_ALLOW_EMPTY_BOOTSTRAP!=='1')throw Error('Missing '+namespace+' dataset. Import old backup first.');
    await persistent.save(namespace,[]);
   }else if(!Array.isArray(entries))throw Error('Invalid database state '+namespace);
   else{
    if(namespace==='orders')orders=entries;
    else if(namespace==='direct_chat')directChat=entries;
    else additionalStaff=entries;
   }
  }
  console.log('Supabase persistence ready: orders',orders.length,'chat',directChat.length);
 }
 console.log('User B WhatsApp Direct Media:',whatsapp.whatsappConfigured()?'configured':'not connected');
 app.listen(PORT,'0.0.0.0',()=>console.log('FlyXJ dashboard V10 listening on '+PORT));
 // Resume only already-queued media transfers after a safe startup.
 if(whatsapp.whatsappConfigured())setTimeout(()=>{
  for(const order of orders)if(!order.deleted_at&&
   ['queued','uploading'].includes(order.whatsapp_delivery?.status))queueWhatsApp(order);
 },3500);
}
startFlyxj().catch(error=>{console.error('Refusing unsafe FlyXJ startup:',error.message);process.exit(1)});
