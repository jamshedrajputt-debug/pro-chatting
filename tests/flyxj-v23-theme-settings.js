'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../flyxj-server/v3');
const read=x=>fs.readFileSync(path.join(root,x),'utf8');
const html=read('index.html'),css=read('assets/v23-emerald-champagne.css'),
settings=read('assets/v23-settings.js'),app=read('assets/app.js'),mobile=read('assets/v8-experience.js');
assert.doesNotThrow(()=>new vm.Script(settings),'settings script valid');
assert.doesNotThrow(()=>new vm.Script(app),'main app still valid');
assert.doesNotThrow(()=>new vm.Script(mobile),'Android WebView navigation valid');
for(const text of ['--fx23-emerald:#0D6956','--fx23-champagne:#D2B482','--fx23-ivory:#F8F7F3'])
 assert.ok(css.includes(text),'signature brand token '+text);
assert.match(css,/\.sidebar/);assert.match(css,/\.stat-card/);
assert.match(css,/\.order-table/);assert.match(css,/\.fx10-heading/);
assert.match(css,/\.finance-card/);assert.match(css,/\.fx8-bottom-nav/);
assert.match(css,/@media\(max-width:700px\)/,'mobile layout breakpoint exists');
assert.match(css,/\.order-table tbody tr\{display:grid/,'each order is a mobile card');
assert.match(css,/\.order-table tbody td:nth-child\(2\)::before/,'delivery stays visible on phone');
assert.match(html,/\/assets\/v23-emerald-champagne\.css\?v=flyxj-v23-20261128/,'new theme loaded last');
assert.match(html,/\/assets\/v23-settings\.js\?v=flyxj-v23-20261128/,'settings loaded on Android WebView');
assert.match(html,/data-nav="settings"/);
assert.match(html,/id="settingsPanel"/);
assert.match(html,/id="fx23Theme"/);assert.match(html,/id="fx23Density"/);
assert.match(html,/id="fx23Inbox"/);assert.match(html,/id="fx23Alerts"/);
assert.match(html,/id="fx23Backup"/);assert.match(html,/id="fx23SignOut"/);
assert.match(app,/settings:'Settings'/);
assert.match(app,/\$\('settingsPanel'\)\.classList\.toggle\('hidden',view!=='settings'\)/);
assert.match(app,/view==='finance'\|\|view==='team'\|\|view==='settings'/,'finance and orders hidden on settings page');
assert.match(mobile,/Appearance & Settings/,'mobile More gives access to settings');
assert.match(settings,/window\.FlyxjNotifications\?\.inbox/,'same notification inbox');
assert.match(settings,/window\.FlyxjNotifications\?\.permission/,'same alert permission');
assert.match(settings,/state\.me\.role!=='staff'/,'staff-only backup link');
assert.match(settings,/localStorage\.setItem/,'device-only preferences');
assert.doesNotMatch(settings,/\/api\/orders|fetch\(|password|customer_earning_pkr/i,'appearance code does not modify private records');
for(const section of ['id="financePanel"','id="teamPanel"','id="ordersContent"','id="notificationButton"','id="exportBackup"','id="messageForm"'])
 assert.ok(html.includes(section),'existing workflow preserved '+section);
console.log('PASS V23 signature emerald/champagne theme, settings, mobile cards and preserved FlyXJ data workflows');
