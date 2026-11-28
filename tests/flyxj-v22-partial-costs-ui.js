'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'../flyxj-server/v3');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const web=read('index.html'),mobile=read('order-sheet.html');
const money=read('assets/flyxj-money-inputs.js'),dashboard=read('assets/flyxj-money-dashboard.js');
const staff=read('assets/mobile-staff-controls.js'),extra=read('assets/init-extra.js'),server=read('server.js');
for(const [name,s] of Object.entries({money,dashboard,staff,extra,server}))assert.doesNotThrow(()=>new vm.Script(s),name);
for(const page of [web,mobile]){
 assert.match(page,/flyxj-v22-partial-20261128/,'new client assets loaded');
 assert.doesNotMatch(page,/id="shippingPkr"[^>]* required/,'shipping optional on desktop');
 assert.doesNotMatch(page,/name="shipping_pkr"[^>]* required/,'shipping optional on mobile');
}
assert.match(dashboard,/if\(making!==null\)result\.making_pkr=making/);
assert.match(dashboard,/if\(shipping!==null\)result\.shipping_pkr=shipping/);
assert.match(staff,/if\(making!==null\)payload\.making_pkr=making/);
assert.match(staff,/if\(shipping!==null\)payload\.shipping_pkr=shipping/);
assert.match(server,/if\(!Object\.hasOwn\(body,k\)\)continue/,'missing keys preserve old costs');
assert.match(server,/if\(isShipped\(o\)&&!validFinance\(f\)\)/,'cannot ship without complete costs');
console.log('PASS V22 independent making and shipping UI on web and Android, safe partial server merge');
