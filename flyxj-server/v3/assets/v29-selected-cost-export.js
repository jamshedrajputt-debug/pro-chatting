'use strict';
/* FlyXJ V29 · Any staff-selected set of orders (not the six-order WhatsApp cap).
   Preview entered making/shipping amounts. Download an authenticated HTTPS CSV
   so both Chrome and FlyXJ Android DownloadManager can save the actual file. */
(function(){
 const $=id=>document.getElementById(id),cap=1000;
 const elem=(name,cls,text)=>{const e=document.createElement(name);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e};
 const stored=new Set();
 const amount=v=>v===null||v===undefined||v===''||!Number.isFinite(Number(v))||Number(v)<0||Number(v)>1e9?null:Math.round(Number(v)*100)/100;
 const fmt=n=>n===null?'—':new Intl.NumberFormat('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
 const staff=()=>typeof state!=='undefined'&&state.me?.role==='staff';
 const current=()=>staff()?state.orders.filter(o=>Number.isInteger(o.id)&&o.id>0):[];
 const get=id=>current().find(o=>o.id===id);
 const hasCost=o=>amount(o.finance?.making_pkr)!==null||amount(o.finance?.shipping_pkr)!==null;
 const summary=items=>{
  let making=0,shipping=0,incomplete=0;
  for(const o of items){
   const a=amount(o.finance?.making_pkr),b=amount(o.finance?.shipping_pkr);
   if(a!==null)making+=Math.round(a*100);
   if(b!==null)shipping+=Math.round(b*100);
   if(a===null||b===null)incomplete++;
  }
  return {count:items.length,making:making/100,shipping:shipping/100,total:(making+shipping)/100,incomplete};
 };
 function open(){
  if(!staff())return;
  $('fx29CostOverlay')?.remove();
  stored.clear();
  const mask=elem('div','fx29-overlay');mask.id='fx29CostOverlay';
  const shell=elem('section','fx29-panel');shell.setAttribute('role','dialog');shell.setAttribute('aria-modal','true');shell.setAttribute('aria-label','Export selected order costs');
  const head=elem('header','fx29-head'),title=elem('div');
  title.append(elem('small','','FLYXJ · PRIVATE PRODUCTION FINANCE'),elem('h2','','Selected Orders Cost Report'),elem('p','','Choose any orders (up to 1,000). Download a clean CSV for Excel or Google Sheets.'));
  const close=elem('button','fx29-close','×');close.type='button';close.setAttribute('aria-label','Close export');
  close.onclick=()=>mask.remove();
  head.append(title,close);
  const content=elem('div','fx29-content');
  const controls=elem('div','fx29-controls');
  const search=elem('input','fx29-search');search.type='search';search.placeholder='Search title, reference or tracking ID';search.setAttribute('aria-label','Find orders for cost export');
  const pickCosts=elem('label','fx29-filter');const onlyCosts=elem('input');onlyCosts.type='checkbox';
  pickCosts.append(onlyCosts,elem('span','','Only orders with entered costs'));
  const choices=elem('div','fx29-select-actions');
  const selectAll=elem('button','fx29-soft','Select visible');selectAll.type='button';
  const clear=elem('button','fx29-soft','Clear selection');clear.type='button';
  choices.append(selectAll,clear);
  controls.append(search,pickCosts,choices);
  const count=elem('div','fx29-count','0 orders selected');
  const list=elem('div','fx29-list');list.setAttribute('role','group');list.setAttribute('aria-label','Choose orders to export');
  const grid=elem('div','fx29-totals');
  const notes=elem('p','fx29-note','Missing making or shipping values stay blank in the CSV (not zero). Each order total is blank until both values are entered. Grand total adds saved amounts only.');
  const download=elem('a','fx29-download');download.textContent='↓ Download Selected CSV';download.setAttribute('aria-disabled','true');download.tabIndex=-1;
  const feedback=elem('p','fx29-feedback','Select the orders you need.');feedback.setAttribute('aria-live','polite');
  content.append(controls,count,list,grid,notes,download,feedback);
  shell.append(head,content);mask.append(shell);document.body.append(mask);
  mask.onclick=e=>{if(e.target===mask)mask.remove()};
  mask.onkeydown=e=>{if(e.key==='Escape'){mask.remove();close.focus()}};
  const matches=o=>{
   if(onlyCosts.checked&&!hasCost(o))return false;
   const needle=search.value.toLocaleLowerCase().trim();
   return !needle||[o.reference,o.title,o.shipping?.tracking_id].some(v=>String(v||'').toLocaleLowerCase().includes(needle));
  };
  const chosen=()=>[...stored].map(get).filter(Boolean);
  function render(){
   if(!staff()){mask.remove();return}
   const listNow=current();
   const valid=new Set(listNow.map(o=>o.id));
   for(const id of stored)if(!valid.has(id))stored.delete(id);
   const filtered=listNow.filter(matches);
   list.replaceChildren();
   for(const o of filtered){
    const row=elem('label','fx29-order');const check=elem('input');check.type='checkbox';check.checked=stored.has(o.id);
    const info=elem('div','fx29-order-info');
    info.append(elem('strong','',o.title||'Order'),elem('span','',o.reference||'Order #'+o.id));
    const id=elem('span','fx29-tracking',o.shipping?.tracking_id||'Tracking not added');
    const costs=elem('div','fx29-costs');
    const a=amount(o.finance?.making_pkr),b=amount(o.finance?.shipping_pkr);
    costs.append(elem('span','','Making: '+fmt(a)),
     elem('span','','Shipping: '+fmt(b)),
     elem('strong','',a!==null&&b!==null?'Total: '+fmt(Math.round((a+b)*100)/100):'Total: Pending'));
    check.onchange=()=>{
     if(check.checked){
      if(stored.size>=cap){check.checked=false;feedback.textContent='Maximum 1,000 orders in one CSV. Export this batch first.';return}
      stored.add(o.id);
     }else stored.delete(o.id);
     renderSummary();
    };
    row.append(check,info,id,costs);list.append(row);
   }
   if(!filtered.length)list.append(elem('p','fx29-empty','No matching orders found.'));
   renderSummary();
  }
  function renderSummary(){
   const items=chosen(),totals=summary(items);
   count.textContent=totals.count+' order'+(totals.count===1?'':'s')+' selected · '+totals.incomplete+' incomplete';
   for(const row of list.querySelectorAll('.fx29-order')){
    const checkbox=row.querySelector('input');
    // When toggling via Select visible, re-render labels to update checkboxes.
    if(!checkbox)continue;
   }
   grid.replaceChildren();
   const cards=[['Making · PKR',fmt(totals.making)],['Shipping · PKR',fmt(totals.shipping)],['Combined · PKR',fmt(totals.total)]];
   for(const [label,value] of cards){const c=elem('div','fx29-summary-card');c.append(elem('span','',label),elem('strong','',value));grid.append(c)}
   if(!items.length){
    download.removeAttribute('href');download.setAttribute('aria-disabled','true');download.tabIndex=-1;
    feedback.textContent='Select at least one order to download.';
   }else{
    download.href='/api/orders/cost-export.csv?ids='+items.map(o=>o.id).join(',');
    download.setAttribute('download','FLYXJ-Selected-Order-Costs.csv');
    download.removeAttribute('aria-disabled');download.tabIndex=0;
    feedback.textContent=totals.incomplete?totals.incomplete+' selected order(s) have missing cost fields. These stay blank.':'Ready to download '+items.length+' selected orders.';
   }
  }
  selectAll.onclick=()=>{
   for(const o of current().filter(matches)){
    if(stored.size>=cap){feedback.textContent='Maximum 1,000 orders per file.';break}
    stored.add(o.id);
   }
   render();
  };
  clear.onclick=()=>{stored.clear();render()};
  search.addEventListener('input',render);
  onlyCosts.addEventListener('change',render);
  download.addEventListener('click',e=>{
   if(!staff()||!chosen().length){e.preventDefault();return}
   // Native Android DownloadListener handles an authenticated HTTPS attachment.
   // A normal link also works in desktop browsers and does not need blob URLs.
   feedback.textContent='Download requested. Check your Downloads folder.';
  });
  render();search.focus();
 }
 window.FlyxjCostExport={open,summary,amount};
})();