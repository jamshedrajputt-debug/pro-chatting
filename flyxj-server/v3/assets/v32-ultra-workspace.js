'use strict';
/* FlyXJ V32 · Ultra Workspace. Presentation / existing-navigation only.
   Never reads credentials, finance figures, private media or order contents.
   Camera and microphone are never accessed by this module. */
(function(){
 const byId=id=>document.getElementById(id);
 const make=(tag,cls,value)=>{
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(value!==undefined)n.textContent=String(value);
  return n;
 };
 const destinations=[
  {id:'overview',label:'Overview',hint:'Workspace dashboard',icon:'▦'},
  {id:'orders',label:'All orders',hint:'Manage existing orders',icon:'▤'},
  {id:'tracking',label:'Tracking',hint:'Shipment progress',icon:'◇'},
  {id:'finance',label:'Finance & Profit',hint:'Existing role permissions apply',icon:'▥'},
  {id:'settings',label:'Settings & Security',hint:'Account preferences',icon:'⚙'}
 ];
 const isSignedIn=()=>typeof state!=='undefined'&&Boolean(state.me);
 const canVisit=id=>id!=='team'||state.me?.role==='staff';
 function allowedDestinations(){
  return destinations.filter(x=>canVisit(x.id) &&
   !!document.querySelector('[data-nav="'+x.id+'"]:not(.hidden)'));
 }
 let lastFocus=null;
 function close(){
  const overlay=byId('fx32Hub');if(!overlay)return;
  overlay.remove();
  const focus=lastFocus;lastFocus=null;
  if(focus?.isConnected)focus.focus();
 }
 function open(){
  if(!isSignedIn())return;
  if(byId('fx32Hub')){close();return}
  lastFocus=document.activeElement;
  const overlay=make('div','fx32-hub-backdrop');overlay.id='fx32Hub';
  const dialog=make('section','fx32-hub-panel');
  dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
  dialog.setAttribute('aria-labelledby','fx32HubTitle');
  const header=make('div','fx32-hub-header');
  const title=make('div');
  title.append(make('small','','FLYXJ · ULTRA WORKSPACE'));
  const h=make('h2','','Navigate instantly');h.id='fx32HubTitle';
  title.append(h);
  const dismiss=make('button','fx32-hub-close','×');dismiss.type='button';
  dismiss.setAttribute('aria-label','Close quick navigation');dismiss.onclick=close;
  header.append(title,dismiss);
  const input=make('input','fx32-hub-input');input.type='search';input.placeholder='Find a workspace page…';
  input.autocomplete='off';input.setAttribute('aria-label','Filter workspace pages');
  const results=make('div','fx32-hub-results');results.setAttribute('aria-label','Workspace destinations');
  const footer=make('div','fx32-hub-footer','Ctrl / Cmd + Shift + P to open · Esc to close');
  dialog.append(header,input,results,footer);overlay.append(dialog);document.body.append(overlay);
  function render(){
   results.replaceChildren();
   const q=input.value.trim().toLocaleLowerCase();
   const matches=allowedDestinations().filter(x=>(x.label+' '+x.hint).toLocaleLowerCase().includes(q));
   if(!matches.length)results.append(make('p','fx32-hub-empty','No matching page.'));
   for(const dest of matches){
    const button=make('button','fx32-hub-result');button.type='button';
    const copy=make('span','fx32-hub-result-copy');
    copy.append(make('strong','',dest.label),make('small','',dest.hint));
    button.append(make('span','fx32-hub-icon',dest.icon),copy,make('span','fx32-hub-arrow','↗'));
    button.onclick=()=>{
     if(!isSignedIn()||!canVisit(dest.id)){close();return}
     close();
     if(typeof navigate==='function')navigate(dest.id);
     else document.querySelector('[data-nav="'+dest.id+'"]')?.click();
    };
    results.append(button);
   }
  }
  overlay.onclick=e=>{if(e.target===overlay)close()};
  overlay.addEventListener('keydown',e=>{
   if(e.key==='Escape'){e.preventDefault();close()}
   if(e.key==='Tab'){
    const controls=[dismiss,input,...results.querySelectorAll('button')];
    const first=controls[0],last=controls[controls.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}
   }
   if(e.key==='Enter'&&document.activeElement===input){
    e.preventDefault();results.querySelector('button')?.click();
   }
  });
  input.addEventListener('input',render);
  render();input.focus();
 }
 function onlineState(){
  const node=byId('fx32Connectivity');if(!node)return;
  const online=navigator.onLine;
  node.classList.toggle('fx32-offline',!online);
  node.textContent=online?'● Device online':'○ Device offline';
  node.setAttribute('aria-label',online?'Internet appears available':'Device offline. Changes may not sync.');
 }
 function init(){
  const top=document.querySelector('.topbar-actions');
  if(top&&!byId('fx32HubTrigger')){
   const button=make('button','fx32-hub-trigger','✦  Ultra menu');
   button.id='fx32HubTrigger';button.type='button';
   button.title='Open workspace shortcuts (Ctrl + Shift + P)';
   button.setAttribute('aria-label','Open workspace navigation');
   button.onclick=open;
   top.insertBefore(button,top.firstChild);
  }
  if(top&&!byId('fx32Connectivity')){
   const status=make('span','fx32-connection');status.id='fx32Connectivity';
   status.setAttribute('role','status');status.setAttribute('aria-live','polite');
   top.append(status);onlineState();
   window.addEventListener('online',onlineState);
   window.addEventListener('offline',onlineState);
  }
  document.addEventListener('keydown',e=>{
   if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.key.toLowerCase()==='p'){
    if(!isSignedIn())return;
    e.preventDefault();open();
   }
  });
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
 window.FlyxjV32={open,close,allowedDestinations};
})();
