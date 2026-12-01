'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../assets/android-update.js'),'utf8');
const url='https://flyxj-order-manager-free.onrender.com';
const makeRelease=n=>({
 tag_name:'flyxj-android-v'+n,draft:false,prerelease:false,
 assets:[{name:'signed-app.apk',size:37512,browser_download_url:
 'https://github.com/jamshedrajputt-debug/pro-chatting/releases/download/flyxj-android-v'+n+'/signed-app.apk'}]
});
async function mount(installed=9,releases=[makeRelease(10)]){
 const dom=new JSDOM('<!doctype html><html><body></body></html>',{url,runScripts:'outside-only'});
 Object.defineProperty(dom.window.navigator,'userAgent',{configurable:true,value:'FlyXJAndroid/'+installed+' Android wv'});
 const alerts=[];
 dom.window.FlyxjAlerts={notify:payload=>alerts.push(JSON.parse(payload))};
 dom.window.fetch=async()=>({ok:true,json:async()=>releases});
 vm.runInContext(source,dom.getInternalVMContext(),{filename:'android-update.js'});
 dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
 for(let i=0;i<10;i++)await new Promise(resolve=>setTimeout(resolve,0));
 return {dom,alerts};
}
test('older Android WebView receives one native alert and official update dialog',async()=>{
 const {dom,alerts}=await mount();
 try{
  assert.equal(alerts.length,1);
  assert.match(alerts[0].title,/Android update v10/);
  assert.equal(alerts[0].url,'/');
  const dlg=dom.window.document.getElementById('flyxj-android-update-notice');
  assert.ok(dlg);
  assert.match(dlg.querySelector('a').href,/flyxj-android-v10\/signed-app\.apk$/);
  dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
  for(let i=0;i<5;i++)await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(alerts.length,1,'no repeated Android notifications for same release');
 }finally{dom.window.close()}
});
test('up-to-date Android app receives no update alert',async()=>{
 const {dom,alerts}=await mount(10);
 try{assert.equal(alerts.length,0);assert.equal(dom.window.document.querySelector('[aria-label="FlyXJ Android update available"]'),null)}
 finally{dom.window.close()}
});
test('unsigned or unverified GitHub release is never promoted',async()=>{
 const bad=makeRelease(11);bad.assets[0].browser_download_url='https://example.org/fake.apk';
 const {dom,alerts}=await mount(10,[bad,makeRelease(10)]);
 try{assert.equal(alerts.length,0);assert.equal(dom.window.document.getElementById('flyxj-android-update-notice'),null)}
 finally{dom.window.close()}
});
test('no hidden recording or silent installation APIs',()=>{
 assert.doesNotMatch(source,/getUserMedia|MediaRecorder|requestInstallPackages|installPackage|navigator\.mediaDevices/);
 assert.match(source,/Download APK Update/);
});
