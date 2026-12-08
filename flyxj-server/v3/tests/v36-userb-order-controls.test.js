'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {JSDOM}=require('jsdom');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'order-sheet.html'),'utf8');
const money=fs.readFileSync(path.join(root,'assets/flyxj-money-inputs.js'),'utf8');
const controls=fs.readFileSync(path.join(root,'assets/mobile-staff-controls.js'),'utf8');
const fresh=()=>({id:1,reference:'FX-1',title:'Test Leather Jacket',quantity:2,status:'pending',
 shipping:{courier:'',tracking_id:'',tracking_url:''},shipped_quantity:0,
 finance:{making_pkr:null,shipping_pkr:null,fx_pkr_per_usd:null},customer_earning_pkr:16000});
async function scenario(role,{withMoney=true}={}){
 const dom=new JSDOM(html,{url:'https://flyxj-order-manager-free.onrender.com/order/1',runScripts:'outside-only'});
 const d=dom.window.document;
 let order=fresh();const requests=[];
 dom.window.fetch=async(url,options={})=>{
  requests.push({url,method:options.method||'GET',body:options.body?JSON.parse(options.body):null});
  let payload;
  if(url==='/api/me')payload={username:role==='staff'?'userb':'usera',role,csrf:'csrf-test'};
  else if(url==='/api/orders/1'&&(!options.method||options.method==='GET'))payload={order};
  else if(url==='/api/orders/1/shipping'){
   order={...order,shipping:{...options.body?JSON.parse(options.body):{},updated_at:new Date().toISOString()},shipped_quantity:JSON.parse(options.body).shipped_quantity};
   payload={order};
  }else if(url==='/api/orders/1/finance'){
   order={...order,finance:{...order.finance,...JSON.parse(options.body)}};payload={order};
  }else payload={ok:true};
  return {ok:true,status:200,json:async()=>payload};
 };
 if(withMoney)vm.runInContext(money,dom.getInternalVMContext(),{filename:'flyxj-money-inputs.js'});
 vm.runInContext(controls,dom.getInternalVMContext(),{filename:'mobile-staff-controls.js'});
 d.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
 await new Promise(r=>setTimeout(r,20));
 return {dom,d,requests,order:()=>order};
}
test('Order View puts User B shipping ID and making/shipping costs immediately after hero',()=>{
 const hero=html.indexOf('<section class="card hero">');
 const staff=html.indexOf('id="flyxjMobileStaffControls"');
 const maker=html.indexOf('id="makerDownload"');
 assert.ok(hero>=0&&hero<staff&&staff<maker,'Staff fields must appear before file downloads and photos');
 assert.match(html,/id="fx9ControlsFeedback"/);
 assert.match(html,/mobile-staff-controls\.js\?v=flyxj-v36/);
});
test('User B sees and can save tracking and costs on mobile Order View',async()=>{
 const {dom,d,requests,order}=await scenario('staff');
 try{
  assert.ok(!d.getElementById('flyxjMobileStaffControls').classList.contains('hidden'),'Staff section visible');
  assert.match(d.getElementById('fx9ControlsFeedback').textContent,/Ready to save/);
  const sf=d.getElementById('fx9ShipForm');
  sf.elements.namedItem('courier').value='DHL';
  sf.elements.namedItem('tracking_id').value='JD123456789';
  sf.elements.namedItem('shipped_quantity').value='2';
  sf.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise(r=>setTimeout(r,20));
  assert.ok(requests.some(r=>r.url==='/api/orders/1/shipping'&&r.method==='PATCH'&&r.body.tracking_id==='JD123456789'));
  assert.equal(order().shipping.tracking_id,'JD123456789');
  const ff=d.getElementById('fx9FinanceForm');
  ff.elements.namedItem('making_pkr').value='4500';
  ff.elements.namedItem('making_currency').value='PKR';
  ff.elements.namedItem('shipping_pkr').value='900';
  ff.elements.namedItem('shipping_currency').value='PKR';
  ff.elements.namedItem('fx_pkr_per_usd').value='280';
  ff.dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise(r=>setTimeout(r,20));
  const saved=requests.find(r=>r.url==='/api/orders/1/finance'&&r.method==='PATCH');
  assert.ok(saved,'Finance endpoint called');
  assert.equal(saved.body.making_pkr,4500);
  assert.equal(saved.body.shipping_pkr,900);
  assert.equal(Number(saved.body.fx_pkr_per_usd),280);
 }finally{dom.window.close()}
});
test('User A must not see User B shipping and cost input section',async()=>{
 const {dom,d}=await scenario('customer');
 try{
  assert.ok(d.getElementById('flyxjMobileStaffControls').classList.contains('hidden'));
  assert.ok(!d.getElementById('fx9EarningCard').classList.contains('hidden'));
 }finally{dom.window.close()}
});
test('User B controls stay visible with actionable error if currency script fails to load',async()=>{
 const {dom,d}=await scenario('staff',{withMoney:false});
 try{
  assert.ok(!d.getElementById('flyxjMobileStaffControls').classList.contains('hidden'));
  assert.match(d.getElementById('fx9ControlsFeedback').textContent,/could not initialise/);
 }finally{dom.window.close()}
});
