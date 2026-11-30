'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {spawn}=require('node:child_process');
const root=path.join(__dirname,'../flyxj-server/v3');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('index.html'),server=read('server.js'),ui=read('assets/v29-selected-cost-export.js'),
style=read('assets/v29-selected-cost-export.css'),toolbar=read('assets/v10-batch-share.js');
for(const [name,code] of Object.entries({server,ui,toolbar}))
 assert.doesNotThrow(()=>new vm.Script(code),name+' valid JavaScript');
assert.match(html,/v29-selected-cost-export\.js\?v=flyxj-v29-20261130/);
assert.match(html,/v29-selected-cost-export\.css\?v=flyxj-v29-20261130/);
assert.match(toolbar,/id='fx29ExportCosts'/);
assert.match(toolbar,/FlyxjCostExport\?\.open/);
assert.match(ui,/const stored=new Set\(\)/,'own selection does not use WhatsApp six order limit');
assert.match(ui,/const \$=id=>document\.getElementById/);
assert.match(ui,/cap=1000/,'up to 1000 selected orders per export');
assert.match(ui,/state\.me\?\.role==='staff'/,'role-bound client UI');
assert.match(ui,/\/api\/orders\/cost-export\.csv\?ids=/,'real HTTPS CSV download, no blob');
assert.match(server,/app\.get\('\/api\/orders\/cost-export\.csv',auth/,'authenticated download endpoint');
assert.match(server,/req\.user\.role!=='staff'/,'server enforces staff role');
assert.match(server,/csvCostCell/,'spreadsheet formula safety');
assert.match(server,/const complete=making!==null&&shipping!==null/,'missing not treated as zero');
assert.match(server,/text\/csv; charset=utf-8/,'CSV MIME for Android DownloadManager');
for(const sel of ['.fx29-overlay','.fx29-panel','.fx29-order','.fx29-summary-card','.fx29-download','@media(max-width:700px)'])
 assert.ok(style.includes(sel),'premium mobile UI selector '+sel);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'flyxj-v29-costs-'));
const at='2026-11-10T11:00:00Z';
const basic=(id,title,make,ship,tracking,deleted_at)=>({
 id,reference:'FXJ-'+id,title,colour:'Black',size:'M',quantity:1,
 status:'pending',customer:'usera',ordered_by:'usera',
 created_at:at,updated_at:at,expected_date:'2026-12-15',
 shipping:{courier:'DHL',tracking_id:tracking},
 finance:{making_pkr:make,shipping_pkr:ship,fx_pkr_per_usd:null},
 image_files:[],messages:[],history:[],approval:{status:'not_requested'},
 ...(deleted_at?{deleted_at}: {})
});
fs.writeFileSync(path.join(dir,'orders.json'),JSON.stringify([
 basic(1,'Leather Jacket',12500.75,3200.25,'DHL-123'),
 basic(2,'=HYPERLINK("http://bad","oops")',9000,null,'=1+2'),
 basic(3,'Rider Gloves',0,0,'PK-22'),
 basic(4,'Deleted Sample',1000,2000,'DHL-OLD',at)
]));
const port=18991,base='http://127.0.0.1:'+port;
const proc=spawn(process.execPath,['flyxj-server/v3/server.js'],{
 cwd:path.join(__dirname,'..'),env:{...process.env,PORT:String(port),FLYXJ_DATA_DIR:dir,
 FLYXJ_STORAGE_BRIDGE_URL:'',FLYXJ_STORAGE_TOKEN:'',
 FLYXJ_CUSTOMER_USERNAME:'usera',FLYXJ_CUSTOMER_PASSWORD:'customer-test-password-12345',
 FLYXJ_STAFF_USERNAME:'userb',FLYXJ_STAFF_PASSWORD:'staff-test-password-12345',WHATSAPP_ACCESS_TOKEN:''},
 stdio:['ignore','pipe','pipe']
});
let logs='';proc.stdout.on('data',b=>logs+=b.toString());proc.stderr.on('data',b=>logs+=b.toString());
async function login(name,password){
 const response=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({username:name,password})});
 assert.equal(response.status,200,'login '+name);return response.headers.get('set-cookie').split(';')[0];
}
async function download(ids,cookie){
 return fetch(base+'/api/orders/cost-export.csv?ids='+encodeURIComponent(ids),{
  headers:cookie?{cookie}:undefined
 });
}
async function run(){
 let ready=false;
 for(let i=0;i<140;i++){
  if(proc.exitCode!==null)throw Error('Server exited: '+logs);
  try{if((await fetch(base+'/api/health')).ok){ready=true;break}}catch{}
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 assert.ok(ready,'server started');
 const customer=await login('usera','customer-test-password-12345');
 const staff=await login('userb','staff-test-password-12345');
 assert.equal((await download('1,2',null)).status,401,'logged-out download denied');
 assert.equal((await download('1,2',customer)).status,403,'customer cannot export production costs');
 assert.equal((await download('1,1',staff)).status,400,'duplicate selection rejected');
 assert.equal((await download('1,xyz',staff)).status,400,'invalid IDs rejected');
 assert.equal((await download('1,4',staff)).status,404,'deleted orders rejected');
 assert.equal((await download('999',staff)).status,404,'unknown order rejected');
 const response=await download('3,2,1',staff);
 assert.equal(response.status,200,'staff downloads chosen orders');
 assert.match(response.headers.get('content-type'),/text\/csv/);
 assert.match(response.headers.get('content-disposition'),/attachment; filename="FLYXJ-Selected-Order-Costs-[0-9-]+\.csv"/);
 assert.match(response.headers.get('cache-control'),/no-store/);
 const bytes=Buffer.from(await response.arrayBuffer());
 assert.ok(bytes.subarray(0,3).equals(Buffer.from([0xEF,0xBB,0xBF])),'UTF-8 BOM helps Excel recognize text');
 const body=bytes.toString('utf8');
 const rows=body.replace(/^\uFEFF/,'').trim().split('\r\n');
 assert.equal(rows.length,5,'header + three selected orders + grand total');
 assert.match(rows[0],/Tracking ID.*Making Cost \(PKR\).*Shipping Cost \(PKR\).*Total Cost \(PKR\)/);
 assert.match(rows[1],/Rider Gloves.*PK-22.*"0\.00","0\.00","0\.00","Complete"/,'saved zero remains valid');
 assert.match(rows[2],/HYPERLINK/);
 assert.ok(rows[2].includes('"\'=HYPERLINK'),'Excel formula-like title neutralized');
 assert.ok(rows[2].includes('"\'=1+2"'),'tracking ID formula neutralized');
 assert.match(rows[2],/"9000\.00","","","Missing cost"/,'missing shipping stays blank, row total not invented');
 assert.match(rows[3],/"12500\.75","3200\.25","15701\.00","Complete"/,'making+shipping totals accurate');
 assert.match(rows[4],/"21500\.75","3200\.25","24701\.00","Includes 1 incomplete orders"/,'grand totals sum entered values only');
 const stored=JSON.parse(fs.readFileSync(path.join(dir,'orders.json'),'utf8'));
 assert.equal(stored[1].finance.shipping_pkr,null,'read-only export did not change saved costs');
 console.log('PASS V29 selected-order CSV: tracking/title, zero/partial cost, totals, Excel safety, auth and Android-compatible download');
}
run().catch(e=>{console.error('V29 FAILED:',e,logs.slice(-2500));process.exitCode=1})
 .finally(()=>{proc.kill('SIGTERM');fs.rmSync(dir,{recursive:true,force:true})});
