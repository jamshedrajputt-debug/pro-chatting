'use strict';
/* Standalone order sheet + chat inherit the dashboard's device-only appearance. */
(function(){
 function apply(){
  let value='light';
  try{value=localStorage.getItem('flyxj-appearance-v23')||'light'}catch{}
  const dark=value==='dark';
  document.body.dataset.fxTheme=dark?'dark':'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',dark?'#11221D':'#0E624F');
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',apply,{once:true});else apply();
})();