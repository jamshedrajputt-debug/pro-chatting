'use strict';
/* FlyXJ V31 Quick Find. Read-only, access limited to authenticated user's
   already-permitted order list; no new APIs, media or privacy permissions. */
(function(){
 const $=id=>document.getElementById(id);
 const E=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=String(text);return el};
 const permitted=()=>typeof state!=='undefined'&&!!state.me&&Array.isArray(state.orders);
 const find=(orders,q)=>{
  const needle=String(q||'').trim().toLocaleLowerCase();
  if(!needle)return orders.slice(0,8);
  return orders.filter(o=>[o.reference,o.title,o.shipping?.tracking_id,o.shipping?.courier,o.colour,o.size]
   .some(x=>String(x||'').toLocaleLowerCase().includes(needle))).slice(0,24);
 };
 function open(){
  if(!permitted())return;
  $('fx31FindOverlay')?.remove();
  const shade=E('div','fx31-find-overlay');shade.id='fx31FindOverlay';
  const pane=E('section','fx31-find-panel');pane.setAttribute('role','dialog');
  pane.setAttribute('aria-modal','true');pane.setAttribute('aria-label','Find an order');
  const title=E('header','fx31-find-header');
  const copy=E('div');copy.append(E('small','','FLYXJ · QUICK WORKSPACE SEARCH'),E('h2','','Find any order'));
  const close=E('button','fx31-find-close','×');close.type='button';close.setAttribute('aria-label','Close search');
  close.onclick=()=>shade.remove();title.append(copy,close);
  const field=E('div','fx31-find-field');
  const search=E('input','fx31-find-input');search.type='search';search.placeholder='Search order, title, tracking ID…';search.autocomplete='off';search.setAttribute('aria-label','Search your accessible orders');
  field.append(E('span','','⌕'),search);
  const results=E('div','fx31-find-results');results.setAttribute('role','listbox');results.setAttribute('aria-label','Matching orders');
  const foot=E('footer','fx31-find-footer','Your existing account permissions apply · Press Esc to close');
  const panelBody=E('div','fx31-find-body');panelBody.append(field,results);
  pane.append(title,panelBody,foot);shade.append(pane);document.body.append(shade);
  function render(){
   if(!permitted()){shade.remove();return}
   const orders=find(state.orders,search.value);
   results.replaceChildren();
   if(!orders.length){
    results.append(E('div','fx31-find-empty','No matching orders. Try another reference or tracking ID.'));
    return;
   }
   for(const o of orders){
    const row=E('button','fx31-find-result');row.type='button';row.setAttribute('role','option');
    const left=E('div','fx31-find-result-copy');left.append(E('strong','',o.title||'Order'),E('small','',o.reference||'Order '+o.id));
    const right=E('div','fx31-find-result-extra');right.append(E('span','',o.shipping?.tracking_id||'No tracking'),E('small','',String(o.status||'').replace(/_/g,' ')));
    row.append(left,right,E('span','fx31-find-arrow','↗'));
    row.onclick=()=>{
     shade.remove();
     if(permitted()&&state.orders.some(allowed=>allowed.id===o.id)&&typeof openDetail==='function')openDetail(o.id);
    };
    results.append(row);
   }
  }
  search.addEventListener('input',render);
  shade.onclick=e=>{if(e.target===shade)shade.remove()};
  shade.onkeydown=e=>{
   if(e.key==='Escape'){shade.remove();$('fx31QuickFind')?.focus();return}
   if(e.key==='Enter'&&document.activeElement===search){
    e.preventDefault();results.querySelector('button')?.click();
   }
  };
  render();search.focus();
 }
 function init(){
  $('fx31QuickFind')?.addEventListener('click',open);
  document.addEventListener('keydown',e=>{
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
    e.preventDefault();open();
   }
  });
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
 else init();
 window.FlyxjV31Find={open,find};
})();
