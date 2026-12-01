'use strict';
/* FlyXJ V24: check the actual official signed Android releases on every app opening.
 * Works for existing FlyXJ Android WebViews without rebuilding their native APK.
 * Never prompts for a website-only deployment. Never installs anything silently. */
(function(){
 const ua=navigator.userAgent||'';
 const explicit=/FlyXJAndroid\/(\d+)/i.exec(ua);
 const webview=/Android/i.test(ua)&&(/;\s*wv\b|FlyXJAndroid\/\d+/i.test(ua));
 if(!webview)return;
 const installed=explicit?Number(explicit[1]):5;
 const OWNER='jamshedrajputt-debug',REPO='pro-chatting';
 const api='https://api.github.com/repos/'+OWNER+'/'+REPO+'/releases?per_page=35';
 const prefix='https://github.com/'+OWNER+'/'+REPO+'/releases/download/';
 function parseRelease(release){
  if(!release||release.draft||release.prerelease)return null;
  const tag=/^flyxj-android-v([1-9]\d*)$/.exec(release.tag_name||'');
  if(!tag)return null;
  const version=Number(tag[1]);
  if(!Number.isSafeInteger(version))return null;
  const apk=release.assets?.find(a=>a.name==='signed-app.apk'&&
   a.browser_download_url===prefix+release.tag_name+'/signed-app.apk'&&
   Number(a.size)>10000&&Number(a.size)<150*1024*1024);
  return apk?{version,apk:apk.browser_download_url,notes:String(release.body||'').slice(0,250)}:null;
 }
 async function latest(){
  try{
   const response=await fetch(api,{cache:'no-store',headers:{'Accept':'application/vnd.github+json'}});
   if(response.ok){
    const releases=await response.json();
    if(Array.isArray(releases)){
     const found=releases.map(parseRelease).filter(Boolean).sort((a,b)=>b.version-a.version)[0];
     if(found)return found;
    }
   }
  }catch{}
  // Fallback is the last verified release, never a guessed or unsigned APK.
  try{
   const response=await fetch('/assets/android-update.json?fallback-v24',{cache:'no-store'});
   if(!response.ok)return null;
   const info=await response.json(),v=Number(info.version);
   if(!Number.isSafeInteger(v)||v<6||
      info.apk!==prefix+'flyxj-android-v'+v+'/signed-app.apk')return null;
   return {version:v,apk:info.apk,notes:''};
  }catch{return null}
 }
 function alertNewRelease(release){
  // Never request notification permission or attempt silent installation.
  // An already-approved Android bridge can surface the new release on the
  // lock screen. The deep link returns to the trusted app update dialog.
  if(location.origin!=='https://flyxj-order-manager-free.onrender.com')return;
  const storageKey='flyxj-apk-notified-v'+release.version;
  try{if(localStorage.getItem(storageKey)==='1')return}catch{}
  const title='FLYXJ · Android update v'+release.version;
  const body='A verified signed APK update is available. Open FlyXJ to review and download it.';
  try{
   if(typeof window.FlyxjAlerts?.notify==='function'){
    window.FlyxjAlerts.notify(JSON.stringify({
     id:'official-apk-update-v'+release.version,title,body,url:'/',
     at:new Date().toISOString()
    }));
    try{localStorage.setItem(storageKey,'1')}catch{}
   }else if('Notification' in window&&Notification.permission==='granted'){
    const note=new Notification(title,{body,tag:'flyxj-apk-update-v'+release.version});
    note.onclick=()=>{window.focus();location.assign('/')};
    try{localStorage.setItem(storageKey,'1')}catch{}
   }
  }catch(error){console.warn('FLYXJ APK notification unavailable:',error.message)}
 }
 async function check(){
  const release=await latest();
  if(!release||release.version<=installed)return;
  alertNewRelease(release);
  if(document.getElementById('flyxj-android-update-notice'))return;
  const key='flyxj-update-v'+release.version+'-later';
  try{if(sessionStorage.getItem(key)==='1')return}catch{}
  const mask=document.createElement('div');
  mask.id='flyxj-android-update-notice';
  mask.setAttribute('role','dialog');mask.setAttribute('aria-modal','true');
  mask.setAttribute('aria-label','FlyXJ Android update available');
  mask.style.cssText='position:fixed;z-index:2147483646;inset:0;background:#071b17cb;display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;backdrop-filter:blur(8px)';
  const panel=document.createElement('section');
  panel.style.cssText='max-width:410px;width:100%;box-sizing:border-box;background:#fffdf7;border:1px solid #d3b582;border-radius:22px;padding:26px;box-shadow:0 24px 75px #03171185;color:#154335;font-family:system-ui,-apple-system,sans-serif;text-align:left';
  const eyebrow=document.createElement('p');eyebrow.textContent='FLYXJ · OFFICIAL ANDROID RELEASE';
  eyebrow.style.cssText='font-size:10px;letter-spacing:.16em;font-weight:850;color:#9b7642;margin:0 0 10px';
  const title=document.createElement('h2');title.textContent='New app update · v'+release.version;
  title.style.cssText='font-size:23px;font-weight:850;line-height:1.25;margin:0 0 12px;color:#0d5142';
  const desc=document.createElement('p');
  desc.textContent='An updated FlyXJ Android APK is ready. Download the official signed release and approve installation in Android. Keep your current app installed.';
  desc.style.cssText='font-size:13px;line-height:1.7;margin:0 0 19px;color:#496b5b';
  const download=document.createElement('a');download.href=release.apk;download.textContent='↓ Download APK Update';
  download.rel='noopener noreferrer';download.target='_blank';
  download.style.cssText='display:block;text-align:center;background:linear-gradient(120deg,#147c65,#0c5648);color:white;text-decoration:none;padding:15px;border:1px solid #0b6654;border-radius:12px;font-weight:800;font-size:14px';
  const later=document.createElement('button');later.type='button';later.textContent='Later';
  later.style.cssText='display:block;margin:12px auto 0;background:transparent;color:#46685b;border:0;padding:10px 18px;font-size:13px;font-weight:700;cursor:pointer';
  later.onclick=()=>{try{sessionStorage.setItem(key,'1')}catch{}mask.remove()};
  panel.append(eyebrow,title,desc,download,later);mask.append(panel);document.body.append(mask);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',check,{once:true});else check();
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')check()});
})();
