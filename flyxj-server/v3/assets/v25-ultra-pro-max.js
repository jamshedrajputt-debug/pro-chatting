'use strict';
/* FlyXJ V25 · Live production focus. Read-only data, existing navigation only. */
(function(){
 const byId=id=>document.getElementById(id);
 const nonterminal=new Set(['pending','confirmed','awaiting_approval','cutting','stitching','in_progress','quality_check']);
 function realDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value?d:null;
 }
 function localDayKey(){
  const now=new Date();
  const y=now.getFullYear(),m=String(now.getMonth()+1).padStart(2,'0'),d=String(now.getDate()).padStart(2,'0');
  return y+'-'+m+'-'+d;
 }
 function deadlineOrders(orders,today=localDayKey()){
  const todayDate=realDate(today);if(!todayDate)return [];
  const max=new Date(todayDate.getTime()+7*86400000);
  return (Array.isArray(orders)?orders:[])
   .filter(o=>o&&nonterminal.has(o.status))
   .map(o=>({order:o,date:realDate(o.expected_date)}))
   .filter(x=>x.date&&x.date<=max)
   .sort((a,b)=>a.date-b.date||Number(a.order.id)-Number(b.order.id));
 }
 function renderWatchlist(orders){
  const count=byId('fx25DueCount'),list=byId('fx25DueList');
  if(!count||!list)return;
  const today=localDayKey(),due=deadlineOrders(orders,today);
  count.textContent=String(due.filter(x=>x.order.expected_date>=today).length);
  list.replaceChildren();
  if(!due.length){
   const blank=document.createElement('span');
   blank.className='fx25-focus-empty';blank.textContent='No upcoming or overdue deadlines.';
   list.append(blank);return;
  }
  for(const x of due.slice(0,3)){
   const button=document.createElement('button');button.type='button';button.className='fx25-deadline';
   const top=document.createElement('span');top.className='fx25-deadline-top';
   const reference=document.createElement('strong');reference.textContent=String(x.order.reference||('Order '+x.order.id));
   const date=document.createElement('span');date.className='fx25-deadline-date';
   date.textContent=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(x.date);
   top.append(reference,date);
   const bottom=document.createElement('span');bottom.className='fx25-deadline-meta';
   bottom.textContent=x.order.expected_date<today?'Overdue · '+(x.order.title||'Order'):
    (x.order.title||'Order')+' · '+String(x.order.status||'pending').replaceAll('_',' ');
   if(x.order.expected_date<today)button.classList.add('is-overdue');
   button.append(top,bottom);
   button.onclick=()=>{if(typeof openDetail==='function')openDetail(x.order.id)};
   list.append(button);
  }
 }
 function startView(){
  try{
   const pref=localStorage.getItem('flyxj-start-v25');
   return ['overview','orders','tracking'].includes(pref)?pref:'overview';
  }catch{return 'overview'}
 }
 function bind(){
  const preference=byId('fx25StartView');
  if(preference){
   preference.value=startView();
   preference.addEventListener('change',()=>{
    if(!['overview','orders','tracking'].includes(preference.value))return;
    try{localStorage.setItem('flyxj-start-v25',preference.value)}catch{}
   });
  }
  const orders=byId('fx25GoOrders'),tracking=byId('fx25GoTracking'),all=byId('fx25SeeAll');
  if(orders)orders.onclick=()=>{if(typeof navigate==='function')navigate('orders')};
  if(tracking)tracking.onclick=()=>{if(typeof navigate==='function')navigate('tracking')};
  if(all)all.onclick=()=>{if(typeof navigate==='function')navigate('orders')};
 }
 function onAccount(){if(typeof state!=='undefined')renderWatchlist(state.orders)}
 window.FlyxjV25={renderWatchlist,deadlineOrders,realDate,onAccount,startView};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind,{once:true});else bind();
})();