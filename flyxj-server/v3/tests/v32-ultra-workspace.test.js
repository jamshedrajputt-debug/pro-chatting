'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync(path.join(__dirname,'../assets/v32-ultra-workspace.js'),'utf8');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function mount(role='staff'){
 const dom=new JSDOM('<!doctype html><html><body><header class="topbar"><div class="topbar-actions"></div></header><nav>'+
 ['overview','orders','tracking','finance','settings','team'].map(n=>'<button data-nav="'+n+'"></button>').join('')+
 '</nav><div id="dashboardShell"></div></body></html>',{url:'https://flyxj-order-manager-free.onrender.com',runScripts:'outside-only'});
 dom.window.state={me:{username:'userb',role},orders:[]};
 const visited=[];
 dom.window.navigate=id=>visited.push(id);
 vm.runInContext(source,dom.getInternalVMContext(),{filename:'v32-ultra-workspace.js'});
 dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
 return {dom,visited};
}
test('V32 assets are included after V31 without removing existing components',()=>{
 assert.match(html,/v31-interactive-security\.js/);
 assert.match(html,/v32-ultra-workspace\.js/);
 assert.match(html,/v32-ultra-workspace\.css/);
 assert.match(html,/v29-selected-cost-export\.js/);
 assert.match(html,/v30-atelier-luxe\.js/);
});
test('Ultra menu is accessible and navigates only existing destinations',()=>{
 const {dom,visited}=mount('customer');
 try{
  const d=dom.window.document;
  d.getElementById('fx32HubTrigger').click();
  assert.equal(d.querySelector('#fx32Hub [role="dialog"]').getAttribute('aria-modal'),'true');
  const input=d.querySelector('.fx32-hub-input');
  input.value='orders';input.dispatchEvent(new dom.window.Event('input'));
  const results=d.querySelectorAll('.fx32-hub-result');
  assert.equal(results.length,1);
  results[0].click();
  assert.deepEqual(visited,['orders']);
  assert.equal(d.getElementById('fx32Hub'),null);
 }finally{dom.window.close()}
});
test('Ultra menu cannot open without an authenticated user',()=>{
 const {dom}=mount();
 try{
  dom.window.state.me=null;
  dom.window.FlyxjV32.open();
  assert.equal(dom.window.document.getElementById('fx32Hub'),null);
 }finally{dom.window.close()}
});
test('Ultra menu closes with Escape and preserves focus',()=>{
 const {dom}=mount();
 try{
  const d=dom.window.document,button=d.getElementById('fx32HubTrigger');
  button.focus();button.click();
  d.querySelector('.fx32-hub-input').dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
  assert.equal(d.getElementById('fx32Hub'),null);
  assert.equal(d.activeElement,button);
 }finally{dom.window.close()}
});
test('No surveillance APIs, credential storage or order mutations in V32',()=>{
 assert.doesNotMatch(source,/getUserMedia|MediaRecorder|enumerateDevices|localStorage|sessionStorage|\/api\/|\.password|\.finance/);
});
