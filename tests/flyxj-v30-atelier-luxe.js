'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../flyxj-server/v3');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const html=read('index.html'),css=read('assets/v30-atelier-luxe.css');
const pagesCss=read('assets/v30-atelier-mobile.css'),js=read('assets/v30-atelier-luxe.js');
const chat=read('mobile-chat.html'),sheet=read('order-sheet.html');
assert.doesNotThrow(()=>new vm.Script(js),'Atelier script parses');
assert.match(html,/\/assets\/v30-atelier-luxe\.css\?v=flyxj-v30-20261130/);
assert.match(html,/\/assets\/v30-atelier-luxe\.js\?v=flyxj-v30-20261130/);
assert.match(html,/ATELIER LUXE · V30/);
assert.match(html,/id="fx30Today"/);
assert.match(html,/id="fx25DueCount"/,'existing live deadline watchlist kept');
assert.match(html,/id="fx25DueList"/);
assert.match(html,/id="statsGrid"/,'real dashboard statistics remain');
for(const id of ['statTotal','statActive','statShipped','statDone','orderRows',
 'fx29ExportCosts','financePanel','financeRows','fSalesPkr','fCostPkr','fProfitPkr',
 'profitChart','financeCsv','settingsPanel','fx23Theme','fx23Density','fx25StartView',
 'notificationButton','fx23Inbox','teamPanel','exportBackup','restoreBackup','detailDrawer',
 'shippingForm','financeForm','earningForm','messageForm','floatingChatButton','directChatForm',
 'fx10ShareOpen','v28-images-with-text.js']){
  if(id==='fx29ExportCosts'||id==='fx10ShareOpen'){
   assert.ok(read('assets/v10-batch-share.js').includes(id),'V29/V10 buttons preserved '+id);
  }else if(id==='v28-images-with-text.js')assert.ok(html.includes(id),'V28 image and text share still loaded');
  else assert.ok(html.includes('id="'+id+'"'),'existing business control '+id);
}
assert.match(html,/\/assets\/v26-delivery-urgency\.css/,'V26 urgency classes retained');
assert.match(html,/\/assets\/v29-selected-cost-export\.css/,'V29 finance export still loaded');
assert.match(html,/\/assets\/v29-selected-cost-export\.js/);
assert.match(html,/\/assets\/v28-images-with-text\.js/);
assert.match(html,/\/assets\/two-way-notifications\.js/);
assert.match(html,/\/assets\/v11-orderwise-share\.js/);
assert.match(html,/\/assets\/v23-settings\.js/);
assert.match(html,/\/assets\/v25-ultra-pro-max\.js/);
for(const selector of ['.sidebar','.topbar','.fx25-hero','.fx25-focus','.stats-grid',
 '.stat-card','.order-table','.finance-panel','.finance-card','.ledger-table',
 '.fx23-settings','.fx23-setting-card','.drawer','.floating-chat-panel',
 '.fx28-panel','.fx29-panel','.fx10-toolbar','.fx8-bottom-nav',
 '.fx30-date','.fx30-edition','.fx30-sidebar-signature'])
 assert.ok(css.includes(selector),'luxury treatment for '+selector);
for(const selector of ['@media(max-width:1120px)','@media(max-width:780px)',
 '@media(max-width:700px)','@media(max-width:420px)','@media(prefers-reduced-motion:reduce)',
 'body[data-fx-theme="dark"]'])
 assert.ok(css.includes(selector),'responsive or accessibility '+selector);
assert.match(css,/tbody tr:not\(\.fx26-due-red\):not\(\.fx26-due-yellow\):not\(\.fx26-due-amber\)/,
 'deadline alerts excluded from generic hover recolouring');
assert.match(css,/tbody tr:not\(\.fx26-due-red\):not\(\.fx26-due-amber\):not\(\.fx26-due-yellow\)/,
 'deadline cards excluded from mobile neutral background');
for(const page of [chat,sheet])assert.match(page,/v30-atelier-mobile\.css\?v=flyxj-v30-20261130/,
 'Android standalone page uses V30 styles');
assert.match(chat,/id="compose"/,'chat send preserved');
assert.match(chat,/id="photo"/,'chat attachments preserved');
assert.match(sheet,/id="viewerDownload"/,'photo downloads preserved');
assert.match(sheet,/id="fx9ShipmentSummary"/,'shipment summary preserved');
for(const selector of ['.fx25-order-page .card','.fx25-chat-page .bubble',
 '.fx25-chat-page .send','body[data-fx-theme="dark"].fx25-chat-page',
 '@media(max-width:580px)'])assert.ok(pagesCss.includes(selector),
 'standalone Android visual '+selector);
assert.ok(!/fetch\(|XMLHttpRequest|localStorage|\.orders|\.finance|\.csrf|\.password/.test(js),
 'V30 decorative script never touches live data, storage, auth or network');
const element={textContent:'',attributes:{},setAttribute(k,v){this.attributes[k]=v}};
const window={},document={
 readyState:'complete',getElementById(id){return id==='fx30Today'?element:null}
};
vm.runInNewContext(js,{window,document,Date,Intl});
assert.match(element.textContent,/✦/,'date accent populated');
assert.equal(window.FlyxjAtelierLuxe.version,'30.0');
console.log('PASS V30 Atelier Luxe UI: luxury components, desktop/mobile, responsive/dark, old controls and read-only dates');
