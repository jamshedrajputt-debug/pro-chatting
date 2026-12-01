'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const script=fs.readFileSync(path.join(__dirname,'../assets/order-actions.js'),'utf8');
function mount(){
 const html='<html><body><button id="flyxjTrashButton">Recently Deleted</button></body></html>';
 const dom=new JSDOM(html,{url:'https://flyxj-order-manager-free.onrender.com/#orders',pretendToBeVisual:true,runScripts:'outside-only'});
 const d=dom.window.document,requests=[];
 const order={id:23,reference:'FXJ-2026-000023',title:'Custom leather jacket',size:'M',colour:'Black',
  quantity:1,comments:'short arms',priority:'normal',expected_date:'2026-12-15',measurements:{bust:'36 in'},updated_at:'2026-11-22T04:00:00Z',photos:['/api/orders/23/photos/0']};
 dom.window.fetch=async(url,opts={})=>{
  requests.push({url,opts});
  const response=body=>({ok:true,status:200,json:async()=>body});
  if(url==='/api/orders/23')return response({order});
  if(url==='/api/me')return response({username:'usera',role:'customer',csrf:'secure-csrf'});
  if(url==='/api/orders/23/whatsapp')return {ok:false,status:403,json:async()=>({detail:'WhatsApp forwarding is available only to User B'})};
  if(url==='/api/orders/deleted')return response({orders:[{...order,deleted_at:'2026-11-22T06:00:00Z'}]});
  if(url==='/api/orders/23/edit')return response({order});
  if(url==='/api/orders/23/restore')return response({order});
  if(url==='/api/orders/23')return response({ok:true});
  return {ok:false,status:404,json:async()=>({detail:'Unknown route'})};
 };
 vm.runInContext(script,dom.getInternalVMContext(),{filename:'order-actions.js'});
 return {dom,d,requests,order};
}
test('User A has no WhatsApp link generator and cannot forward via authenticated backend',async()=>{
 const {dom,d,order,requests}=mount();
 try{
  const alerts=[];dom.window.alert=msg=>alerts.push(String(msg));
  assert.equal(dom.window.FlyxjOrderActions.link,undefined,'No client-side link generation available');
  assert.equal(dom.window.FlyxjOrderActions.newOrderCreated,undefined,'No post-submit WhatsApp popup');
  await dom.window.FlyxjOrderActions.share(order);
  const attempted=requests.find(x=>x.url.includes('/whatsapp'));
  assert.equal(attempted,undefined,'User A never makes a WhatsApp send request');
  assert.equal(alerts.length,0,'opening the permitted share dialog does not error');
  const buttons=Array.from(d.querySelectorAll('#flyxjActionOverlay button')).map(x=>x.textContent);
  assert.ok(buttons.some(x=>x.includes('Share original PDF')),'User A can initiate sharing their own file');
  assert.equal(buttons.some(x=>x.includes('Share ALL')),false,'staff-only bulk sharing remains hidden');
  assert.equal(buttons.some(x=>x.includes('maker image')),false,'staff-only maker image sharing remains hidden');
 }finally{dom.window.close()}
});
test('Order Edit modal appears for either account and contains replacement PDF/photos',async()=>{
 const {dom,d}=mount();
 try{
  await dom.window.FlyxjOrderActions.edit(23);
  assert.match(d.querySelector('.flyxj-action-header').textContent,/Edit order/);
  assert.equal(d.querySelector('input[name=title]').value,'Custom leather jacket');
  assert.equal(d.querySelector('input[name=colour]').value,'Black');
  assert.equal(d.querySelector('input[name=size]').value,'M');
  assert.equal(d.querySelector('input[type=file][multiple]').accept,'image/jpeg,image/png,image/webp');
  assert.equal(d.querySelectorAll('input[type=file]').length,2);
  assert.equal(d.querySelectorAll('button.flyxj-action-danger').length,0);
 }finally{dom.window.close()}
});
test('Delete asks for confirmation before API mutation and deleted orders can be restored',async()=>{
 const {dom,d,requests}=mount();
 try{
  await dom.window.FlyxjOrderActions.delete(23);
  assert.match(d.querySelector('.flyxj-action-header').textContent,/Delete/);
  assert.match(d.querySelector('.flyxj-action-header').textContent,/Recently Deleted/);
  assert.equal(requests.filter(x=>x.opts.method==='DELETE').length,0,'No delete on opening dialog');
  const button=d.querySelector('.flyxj-action-danger');
  assert.match(button.textContent,/Recently Deleted/);
  d.querySelector('.flyxj-x').click();
  assert.equal(d.querySelector('.flyxj-action-panel'),null);
  d.getElementById('flyxjTrashButton').click();
  await delay(25);
  assert.match(d.querySelector('.flyxj-trash-row').textContent,/Custom leather jacket/);
  assert.match(d.querySelector('.flyxj-trash-row button').textContent,/Restore/);
 }finally{dom.window.close()}
});
