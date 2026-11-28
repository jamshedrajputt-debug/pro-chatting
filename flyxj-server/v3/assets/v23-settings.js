'use strict';
/* FlyXJ V23 settings. All preferences are local to this device.
   Never store private order data, credentials or messages in localStorage. */
(function(){
 const $=id=>document.getElementById(id);
 const STORAGE_THEME='flyxj-appearance-v23',STORAGE_DENSITY='flyxj-density-v23';
 function read(key,fallback){try{return localStorage.getItem(key)||fallback}catch{return fallback}}
 function write(key,value){try{localStorage.setItem(key,value)}catch{}}
 function apply(){
  const theme=read(STORAGE_THEME,'light')==='dark'?'dark':'light';
  const density=read(STORAGE_DENSITY,'comfortable')==='compact'?'compact':'comfortable';
  document.body.dataset.fxTheme=theme;document.body.dataset.fxDensity=density;
  if($('fx23Theme'))$('fx23Theme').value=theme;
  if($('fx23Density'))$('fx23Density').value=density;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#101D1B':'#0D6956');
 }
 function message(text){const x=$('fx23NotificationStatus');if(x)x.textContent=text}
 function init(){
  if(!$('fx23Theme'))return;
  apply();
  $('fx23Theme').onchange=e=>{write(STORAGE_THEME,e.target.value);apply()};
  $('fx23Density').onchange=e=>{write(STORAGE_DENSITY,e.target.value);apply()};
  $('fx23Inbox').onclick=()=>{if(window.FlyxjNotifications?.inbox)window.FlyxjNotifications.inbox();else message('Notifications inbox is unavailable until you sign in.')};
  $('fx23Alerts').onclick=()=>{
   if(window.FlyxjNotifications?.permission)window.FlyxjNotifications.permission();
   message('Use the device permission prompt if one appears. Device alerts depend on OS permissions.');
  };
  $('fx23Orders').onclick=()=>{if(typeof navigate==='function')navigate('orders')};
  $('fx23Backup').onclick=()=>{if(typeof state!=='undefined'&&state.me?.role==='staff'&&typeof navigate==='function')navigate('team')};
  $('fx23SignOut').onclick=()=>$('logoutButton')?.click();
  const observer=new MutationObserver(()=>{
   if(typeof state==='undefined')return;
   const me=state.me;
   const staff=me?.role==='staff';
   $('fx23Backup')?.classList.toggle('hidden',!staff);
   if($('fx23Account'))$('fx23Account').textContent=me?.username?
    'Signed in as '+me.username+' · '+(staff?'Production staff':'Customer'):
    'Sign in to view account details';
  });
  observer.observe($('dashboardShell'),{attributes:true,attributeFilter:['class']});
  document.addEventListener('click',e=>{
   if(e.target.closest('[data-nav="settings"]')&&typeof state!=='undefined'&&state.me){
    $('fx23Backup')?.classList.toggle('hidden',state.me.role!=='staff');
    $('fx23Account').textContent='Signed in as '+(state.me.username||'user')+' · '+(state.me.role==='staff'?'Production staff':'Customer');
   }
  });
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();