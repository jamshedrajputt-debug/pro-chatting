'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../flyxj-server/v3');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('index.html'),app=read('assets/app.js'),css=read('assets/v25-ultra-pro-max.css');
const focus=read('assets/v25-ultra-pro-max.js'),pageCss=read('assets/v25-mobile-pages.css'),
 mobile=read('assets/v25-mobile-appearance.js'),orderSheet=read('order-sheet.html'),chat=read('mobile-chat.html');
for(const [name,code] of Object.entries({app,focus,mobile}))assert.doesNotThrow(()=>new vm.Script(code),name+' parses');
for(const id of ['fx25Hero','fx25GoOrders','fx25GoTracking','fx25SeeAll','fx25DueCount','fx25DueList','fx25StartView'])
 assert.ok(html.includes('id="'+id+'"'),'v25 control present '+id);
assert.match(html,/v25-ultra-pro-max\.css\?v=flyxj-v25-20261129/);
assert.match(html,/v25-ultra-pro-max\.js\?v=flyxj-v25-20261129/);
assert.match(app,/window\.FlyxjV25\?\.renderWatchlist\?\.\(state\.orders\)/,'live order refresh calls priority watchlist');
assert.match(app,/\$\('fx25Hero'\)\?\.classList\.toggle\('hidden',view!=='overview'\)/,'hero only on overview');
assert.match(app,/FlyxjV25\?\.startView/,'saved start page applied at login');
assert.match(focus,/localStorage\.setItem\('flyxj-start-v25'/,'start preference local only');
assert.match(focus,/openDetail\(x\.order\.id\)/,'watchlist opens order via existing action');
assert.match(focus,/x\.order\.expected_date<today/,'overdue deadlines explicitly identified');
assert.match(focus,/nonterminal\.has\(o\.status\)/,'completed and canceled orders not in watchlist');
assert.match(focus,/d\.toISOString\(\)\.slice\(0,10\)===value/,'invalid ISO dates rejected');
assert.match(focus,/replaceChildren\(\)/,'dynamic cards replace stale watchlist');
for(const p of [orderSheet,chat]){
 assert.match(p,/\/assets\/v25-mobile-pages\.css\?v=flyxj-v25-20261129/);
 assert.match(p,/\/assets\/v25-mobile-appearance\.js\?v=flyxj-v25-20261129/);
}
assert.match(orderSheet,/class="fx25-order-page"/);assert.match(chat,/class="fx25-chat-page"/);
for(const selector of ['.fx25-hero','.fx25-focus','.fx25-deadline','.stats-grid','.order-table-wrap','.finance-card','.fx23-setting-card','.login-art','.fx8-bottom-nav'])
 assert.ok(css.includes(selector),'full-system premium style '+selector);
assert.match(pageCss,/\.fx25-chat-page \.bubble\.mine/,'chat bubbles themed');
assert.match(pageCss,/\.fx25-order-page \.flyxj-control-form/,'making/shipping forms themed');
assert.match(mobile,/flyxj-appearance-v23/,'order sheet and chat inherit existing theme');
for(const preserved of ['id="ordersContent"','id="orderRows"','id="financePanel"','id="teamPanel"','id="settingsPanel"','id="exportBackup"','id="notificationButton"','id="messageForm"','id="financeForm"','id="shippingForm"'])
 assert.ok(html.includes(preserved),'existing user workflow preserved '+preserved);
// Run pure date + lifecycle logic from actual JS without a DOM.
const mock={userAgent:'Mozilla/5.0',language:'en-GB'};
const fakeWindow={};const document={readyState:'loading',addEventListener(){}};
vm.runInNewContext(focus,{window:fakeWindow,document,navigator:mock,Date,Intl,Set,Number,String,Array,localStorage:{getItem(){return null}}});
const toOrder=(id,status,expected_date)=>({id,status,expected_date,reference:'FXJ-'+id,title:'Test'});
const dates=fakeWindow.FlyxjV25.deadlineOrders([
 toOrder(1,'pending','2026-12-02'),toOrder(2,'completed','2026-12-03'),
 toOrder(3,'stitching','2026-11-28'),toOrder(4,'pending','2026-12-09'),
 toOrder(5,'pending','2026-02-31'),toOrder(6,'shipped','2026-12-01')],
 '2026-11-29');
assert.equal(dates.length,2,'exclude distant, shipped, completed and invalid entries');
assert.equal(dates[0].order.id,3,'overdue orders first');
assert.equal(dates[1].order.id,1,'upcoming deadline after overdue');
console.log('PASS V25 Ultra Pro Max real deadline watchlist, settings, mobile chat/order pages, colour and functional preservation');
