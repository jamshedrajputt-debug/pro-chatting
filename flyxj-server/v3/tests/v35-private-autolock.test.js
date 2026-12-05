'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {JSDOM}=require('jsdom');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const ui=fs.readFileSync(path.join(root,'assets/v35-private-chat.js'),'utf8');
const html=fs.readFileSync(path.join(root,'private-chat.html'),'utf8');
test('V35 auto lock: fresh entry revokes any previous server unlock, back and hidden revoke again',async()=>{
 const dom=new JSDOM(html,{url:'https://flyxj-order-manager-free.onrender.com/private-chat',runScripts:'outside-only'});
 const calls=[];
 const json=(obj,status=200)=>({status,ok:status<300,json:async()=>obj});
 dom.window.fetch=async(url,opts={})=>{
  calls.push({url,method:opts.method||'GET',headers:opts.headers,keepalive:!!opts.keepalive});
  if(url==='/api/me')return json({username:'usera',role:'customer',csrf:'test-csrf'});
  if(url==='/api/chat/private/status')return json({unlocked:true});
  if(url==='/api/chat/private/unlock')return json({ok:true,unlocked:true});
  if(url==='/api/chat/private/lock')return json({ok:true});
  if(url==='/api/chat/private')return json({messages:[],presence:{}});
  return json({ok:true});
 };
 dom.window.setInterval=()=>0;
 dom.window.EventSource=undefined;
 vm.runInContext(ui,dom.getInternalVMContext(),{filename:'v35-private-chat.js'});
 dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
 const tick=()=>new Promise(r=>setTimeout(r,20));
 try{
  await tick();
  assert.ok(calls.some(c=>c.url==='/api/chat/private/lock'&&c.method==='POST'),'Fresh load revokes old unlock');
  assert.ok(!calls.some(c=>c.url==='/api/chat/private/status'),'Fresh load cannot silently re-unlock');
  assert.equal(dom.window.document.querySelector('#unlockPanel').classList.contains('hidden'),false);
  const input=dom.window.document.querySelector('#privateCode');input.value='test pass';
  dom.window.document.querySelector('#unlockForm').dispatchEvent(new dom.window.Event('submit',{bubbles:true,cancelable:true}));
  await tick();
  assert.equal(dom.window.document.querySelector('#conversation').classList.contains('hidden'),false);
  dom.window.dispatchEvent(new dom.window.Event('pagehide'));
  await tick();
  assert.equal(dom.window.document.querySelector('#conversation').classList.contains('hidden'),true,'Private bubbles hidden immediately on exit');
  const locks=calls.filter(c=>c.url==='/api/chat/private/lock');
  assert.ok(locks.length>=2,'One initial lock and one exit lock required');
  assert.equal(locks.at(-1).keepalive,true,'Exit request must survive navigation');
  assert.equal(locks.at(-1).headers['x-csrf-token'],'test-csrf');
  assert.equal(dom.window.document.querySelector('#timeline').children.length,0,'No cached messages after exit');
 }finally{dom.window.close()}
});
test('Private chat does not reveal room password, and its back link leaves the room',()=>{
 assert.match(html,/href="\/chat"/);
 assert.doesNotMatch(ui,/23102002/);
 assert.match(ui,/pagehide/);
 assert.match(ui,/visibilitychange/);
 assert.match(ui,/pageshow/);
});
