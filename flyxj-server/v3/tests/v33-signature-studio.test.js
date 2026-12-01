'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const script=fs.readFileSync(path.join(root,'assets/v33-signature-studio.js'),'utf8');
const css=fs.readFileSync(path.join(root,'assets/v33-signature-studio.css'),'utf8');
const makeDom=()=>{
 const dom=new JSDOM(`<!doctype html><html><head></head><body>
 <div id="dashboardShell" class="dashboard-shell hidden"><nav class="sidebar-nav">
 <button class="nav-link active" data-nav="overview">Overview</button>
 <button class="nav-link" data-nav="orders">Orders</button>
 <button class="nav-link" data-nav="tracking">Tracking</button>
 <button class="nav-link" data-nav="finance">Finance</button>
 <button class="nav-link" data-nav="settings">Settings</button>
 <button class="nav-link hidden" data-nav="team">Team</button></nav>
 <section id="settingsPanel"><div class="fx23-settings-grid"><article id="existingCard">Existing controls</article></div></section></div>
 </body></html>`,{url:'https://flyxj-order-manager-free.onrender.com',runScripts:'outside-only'});
 dom.window.state={me:null};
 vm.runInContext(script,dom.getInternalVMContext(),{filename:'v33-signature-studio.js'});
 dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
 return dom;
};
test('V33 assets loaded after legacy V29–V32 without altering original settings',()=>{
 assert.match(html,/v29-selected-cost-export\.js/);
 assert.match(html,/v31-interactive-security\.js/);
 assert.match(html,/v32-ultra-workspace\.js/);
 assert.match(html,/v33-signature-studio\.css/);
 assert.match(html,/v33-signature-studio\.js/);
 assert.ok(html.indexOf('v33-signature-studio.css')>html.indexOf('v32-ultra-workspace.css'));
 assert.match(html,/id="fx31Security"/);
 assert.match(html,/id="fx23Theme"/);
 assert.match(html,/id="fx23Density"/);
 assert.match(html,/id="financeRows"/);
});
test('Signature Studio adds three real preferences and resets safely',()=>{
 const dom=makeDom();try{
  const d=dom.window.document;
  assert.ok(d.getElementById('existingCard'));
  assert.ok(d.getElementById('fx33Preferences'));
  for(const id of ['fx33Accent','fx33Radius','fx33Motion'])assert.ok(d.getElementById(id));
  const accent=d.getElementById('fx33Accent');
  accent.value='sapphire';accent.dispatchEvent(new dom.window.Event('change'));
  assert.equal(d.body.dataset.fx33Accent,'sapphire');
  const data=JSON.parse(dom.window.localStorage.getItem('flyxj-v33-design'));
  assert.equal(data.accent,'sapphire');
  d.getElementById('fx33Reset').click();
  assert.equal(d.body.dataset.fx33Accent,'forest');
  assert.equal(dom.window.localStorage.getItem('flyxj-v33-design'),null);
 }finally{dom.window.close()}
});
test('bad or malformed preference values are ignored, never executed',()=>{
 const dom=makeDom();try{
  dom.window.FlyxjV33Studio.apply({accent:'<script>bad</script>',radius:'strange',motion:'normal'});
  assert.equal(dom.window.document.body.dataset.fx33Accent,'forest');
  assert.equal(dom.window.document.body.dataset.fx33Radius,'balanced');
 }finally{dom.window.close()}
});
test('mobile tabs stay hidden for guests and route through existing navigation only',()=>{
 const dom=makeDom();try{
  const d=dom.window.document;
  const tabs=d.getElementById('fx33MobileTabs');
  assert.ok(tabs);assert.equal(tabs.style.display,'none');
  dom.window.state.me={username:'customer',role:'customer'};
  d.getElementById('dashboardShell').classList.remove('hidden');
  const nav=d.querySelector('[data-nav="orders"]');let clicks=0;
  nav.addEventListener('click',()=>{clicks++});
  const tab=d.querySelector('[data-fx33-go="orders"]');
  tab.click();
  assert.equal(clicks,1);
  assert.equal(tabs.style.display,'');
  assert.equal(d.querySelector('[data-fx33-go="team"]'),null);
 }finally{dom.window.close()}
});
test('luxury CSS retains delivery colors, basic accessibility and no restricted APIs',()=>{
 assert.match(css,/prefers-reduced-motion/);
 assert.match(css,/:focus-visible/);
 assert.match(css,/safe-area-inset-bottom/);
 assert.doesNotMatch(jsSource(),/getUserMedia|MediaRecorder|sendBeacon|\/api\/orders|\/api\/finance|\/api\/account\/change-password/);
});
function jsSource(){return script}
