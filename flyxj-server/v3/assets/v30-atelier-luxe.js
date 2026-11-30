'use strict';
/* V30 Atelier Luxe: purely decorative, device-local date. Never reads/changes
   order, finance, auth, backup, notifications or share state. */
(function(){
 function enhance(){
  const target=document.getElementById('fx30Today');
  if(target){
   const date=new Date();
   const label=new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(date);
   target.textContent='✦  '+label;
   target.setAttribute('title','Local date on this device');
  }
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',enhance,{once:true});
 else enhance();
 window.FlyxjAtelierLuxe={version:'30.0',theme:'Emerald & Champagne Gold'};
})();
