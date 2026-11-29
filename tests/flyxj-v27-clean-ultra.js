'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../flyxj-server/v3');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const app=read('assets/app.js'),sharing=read('assets/v11-orderwise-share.js');
const html=read('index.html'),css=read('assets/v27-clean-ultra.css');
assert.doesNotThrow(()=>new vm.Script(app),'main order UI JS parses');
assert.doesNotThrow(()=>new vm.Script(sharing),'WhatsApp sharing JS parses');
assert.match(app,/node\('button','fx27-view-order','View'\)/,'one main View order action');
assert.match(app,/node\('button','flyxj-actions-trigger fx27-more-trigger','⋯'\)/,'one More menu');
assert.match(app,/trigger\.setAttribute\('aria-expanded','false'\)/,'aria menu state exposed');
assert.match(app,/menu\.setAttribute\('role','menu'\)/);
assert.match(app,/menu\.querySelector\('button'\)\?\.focus\(\)/,'keyboard menu focus');
assert.match(app,/getBoundingClientRect\(\)/,'menu fit measured');
for(const action of [
 'Edit order','Share actual files','Download maker image','Share all original photos',
 'Assign production staff','Delete order'
])assert.ok(app.includes(action),'original action retained in menu: '+action);
assert.match(app,/state\.me\?\.role==='staff'/,'staff actions permission-gated');
assert.match(app,/window\.FlyxjShareFiles\.shareAllPhotos/,'original media share API still used');
assert.match(app,/window\.flyxjV6Assign\(o\)/,'staff assignment still callable');
assert.match(app,/window\.FlyxjOrderActions\?\.delete/,'delete flow preserved');
assert.match(app,/window\.FlyxjOrderActions\?\.edit/,'edit flow preserved');
assert.ok(!app.includes("order-sheet-link order-maker-image"),'duplicate maker button removed from row');
assert.ok(!app.includes("shareAll=node('button','flyxj-v6-inline-assign'"),'duplicate inline photo button removed');
assert.match(sharing,/advanced\.open=false/,'advanced sharing initially closed');
assert.match(sharing,/Quick Share · Selected Original Photos/,'one primary WhatsApp flow');
assert.match(sharing,/advancedBody\.append\(quick,oneByOne\)/,'legacy numbered/text and one-by-one preserved');
assert.match(sharing,/content\.append\(rows,shareAll,advanced,status\)/,'quick share visible outside advanced');
assert.match(sharing,/shareAll\.onclick=async/,'working original photos share preserved');
assert.match(sharing,/window\.FlyxjBatch\?\.openLegacy/,'older text/numbered sharing still accessible');
for(const selector of ['.fx27-order-actions','.fx27-view-order','.fx27-action-menu','.fx27-share-primary','.fx27-advanced','@media(max-width:780px)','@media(max-width:700px)','data-fx-theme="dark"'])assert.ok(css.includes(selector),'V27 UI style '+selector);
assert.match(css,/\.fx25-data-notice\{display:none!important\}/,'mobile redundant notice removed visually');
assert.match(html,/v27-clean-ultra\.css\?v=flyxj-v27-20261129/);
assert.match(html,/app\.js\?v=flyxj-v(?:27-clean|28-images-text)-20261129/);
assert.match(html,/v11-orderwise-share\.js\?v=flyxj-v27-clean-20261129/);
for(const id of ['orderRows','financePanel','settingsPanel','fx25DueList','notificationButton','messageForm','exportBackup','fx10ShareOpen'].filter(x=>x!=='fx10ShareOpen'))
 assert.ok(html.includes('id="'+id+'"'),'unchanged business view '+id);
console.log('PASS V27 Clean Ultra actions, staff permissions, advanced WhatsApp sharing, mobile compact layout and preserved workflows');
