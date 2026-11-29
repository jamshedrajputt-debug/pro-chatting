'use strict';
/* FlyXJ V28 · One order: original reference photos + reference/size/colour/delivery
   in the same Android share intent or Web Share call. No stored credentials or public links. */
(function(){
 const $=id=>document.getElementById(id);
 const E=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!==undefined)e.textContent=String(text);return e};
 const ready=new Map(),MAX=8;
 function dateLabel(raw){
  if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(raw))return 'Not set';
  const d=new Date(raw+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===raw
   ?new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'}).format(d):'Not set';
 }
 function details(o){
  return 'FLYXJ ORDER DETAILS\n'
   +'Reference: '+(o.reference||'FXJ-'+o.id)+'\n'
   +'Product: '+(o.title||'Order')+'\n'
   +'Size: '+(o.size||'Not set')+'\n'
   +'Color: '+(o.colour||'Not set')+'\n'
   +'Delivery Date: '+dateLabel(o.expected_date||'')+'\n'
   +'Quantity: '+(o.quantity||1);
 }
 function native(){
  const v=/FlyXJAndroid\/(\d+)/i.exec(navigator.userAgent||'');
  return Number(v?.[1]||0)>=10&&typeof window.FlyxjShare?.shareFiles==='function';
 }
 async function get(url,opts){
  const r=await fetch(url,{credentials:'same-origin',cache:'no-store',...opts});
  const o=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(o.detail||'Cannot prepare this order');
  return o;
 }
 function ticket(x){
  const u=new URL(x?.url||'',location.origin);
  if(u.origin!==location.origin||!/^\/api\/mobile-file\/[a-f0-9]{64}$/.test(u.pathname)||u.search||u.hash)
   throw Error('Untrusted private image attachment');
  return {url:u.href,name:x.filename||'FLYXJ-image.png'};
 }
 async function prepare(id,update){
  const me=await get('/api/me');
  if(me.role!=='staff')throw Error('Only production staff can share original order photos');
  const info=await get('/api/orders/'+encodeURIComponent(id));
  const order=info.order;
  if(!order||String(order.id)!==String(id))throw Error('Order information is unavailable');
  const count=Array.isArray(order.photos)?order.photos.length:0;
  if(!count||count>MAX)throw Error('Order needs 1–8 saved reference photos');
  const files=[];
  for(let i=0;i<count;i++){
   update('Preparing original image '+(i+1)+' of '+count+'…');
   const t=await get('/api/orders/'+encodeURIComponent(id)+'/mobile-file',{
    method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':me.csrf},
    body:JSON.stringify({kind:'photo',index:i})
   });
   const file=ticket(t),ext=/\.(jpe?g|png|webp)$/i.exec(file.name);
   if(!ext)throw Error('Invalid saved original photo');
   const x=ext[1].toLowerCase();
   files.push({...file,type:x==='jpg'||x==='jpeg'?'image/jpeg':'image/'+x});
  }
  // WhatsApp may omit the multi-image caption. When room permits, include a
  // final labelled maker card that contains the order details in the image.
  if(files.length<MAX){
   update('Preparing printed order details card…');
   try{
    const t=await get('/api/orders/'+encodeURIComponent(id)+'/mobile-file',{
     method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':me.csrf},
     body:JSON.stringify({kind:'batch-maker',sequence:1,total:1,cardLast:true})
    });
    files.push({...ticket(t),type:'image/png'});
   }catch{
    // Still share originals and the caption; show explicit caption limitation.
   }
  }
  const caption=details(order);
  return {id:String(id),files,caption,reference:order.reference||'FXJ-'+id,
   cardIncluded:files.length>count,photoCount:count,updatedAt:order.updated_at||''};
 }
 async function browserFiles(items){
  const result=[];
  for(const x of items){
   const r=await fetch(x.url,{credentials:'same-origin',cache:'no-store'});
   if(!r.ok)throw Error('Private photo ticket expired. Prepare again.');
   const blob=await r.blob();
   if(blob.size>15*1024*1024)throw Error('One image is too large');
   result.push(new File([blob],x.name,{type:x.type}));
  }
  return result;
 }
 function open(source){
  const id=Number(source?.id);
  if(!Number.isSafeInteger(id)||id<1)return;
  if(typeof state!=='undefined'&&state.me?.role!=='staff')return;
  $('flyxj-v28-share')?.remove();
  const shade=E('div','fx28-overlay');shade.id='flyxj-v28-share';
  const panel=E('section','fx28-panel');panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');
  panel.setAttribute('aria-label','Share order photos with details');
  const head=E('div','fx28-head');
  const intro=E('div');intro.append(E('small','','FLYXJ · SINGLE ORDER SHARE'),E('h2','','Images + order details'));
  const close=E('button','fx28-close','×');close.type='button';close.setAttribute('aria-label','Close sharing');
  close.onclick=()=>shade.remove();head.append(intro,close);
  const body=E('div','fx28-body');
  const help=E('p','fx28-help','Share the original order photos with reference, size, colour and delivery date. WhatsApp may omit captions on multiple photos, so a labelled details image is included when possible.');
  const preview=E('pre','fx28-preview',details(source));
  const status=E('p','fx28-status','Ready to prepare private photos.');status.setAttribute('aria-live','polite');
  const share=E('button','fx28-primary','↗ Share images + text');share.type='button';
  const copy=E('button','fx28-secondary','Copy order text');copy.type='button';
  copy.onclick=async()=>{
   try{await navigator.clipboard.writeText(preview.textContent);status.textContent='Order text copied. Paste in WhatsApp if a caption is missing.'}
   catch{status.textContent='Copy unavailable on this device. Select the preview text instead.'}
  };
  const note=E('p','fx28-note','The Android share menu opens with the files and text together. Confirm the recipient and tap Send inside WhatsApp.');
  body.append(help,preview,share,copy,status,note);
  panel.append(head,body);shade.append(panel);document.body.append(shade);
  shade.onclick=e=>{if(e.target===shade)shade.remove()};
  shade.onkeydown=e=>{if(e.key==='Escape'){shade.remove()}};
  close.focus();
  share.onclick=async()=>{
   if(share.disabled)return;
   const show=t=>{status.textContent=t};
   try{
    const key=String(id);
    const old=ready.get(key);
    // Browser needs two taps: user activation must be current at navigator.share.
    if(!native()&&old&&Date.now()-old.at<6*60*1000){
     const packet=old.packet;
     if(!navigator.share||navigator.canShare&&!navigator.canShare({files:old.files}))
      throw Error('Your browser cannot share multiple photos. Use FlyXJ Android or a supported phone browser.');
     await navigator.share({files:old.files,text:packet.caption,title:'FLYXJ '+packet.reference});
     show('Phone share sheet closed. Confirm delivery inside WhatsApp.');
     return;
    }
    share.disabled=true;
    const packet=await prepare(id,show);
    preview.textContent=packet.caption;
    if(!packet.cardIncluded)show(packet.photoCount===8?
     'All 8 photos included. The text is attached, but WhatsApp may hide its caption; use Copy order text if necessary.':
     'Photos ready. WhatsApp may omit the caption; use Copy order text if needed.');
    if(native()){
     window.FlyxjShare.shareFiles(JSON.stringify({
      files:packet.files.map(x=>x.url),types:packet.files.map(x=>x.type),
      title:'FLYXJ '+packet.reference,text:packet.caption
     }));
     show(packet.photoCount+' original photos'+(packet.cardIncluded?' + printed details card':'')
      +' and text sent to Android share menu. Choose WhatsApp and verify.');
    }else{
     if(!navigator.share||typeof File!=='function')
      throw Error('Use FlyXJ Android V10+ or a phone browser supporting file sharing.');
     const files=await browserFiles(packet.files);
     if(navigator.canShare&&!navigator.canShare({files}))
      throw Error('This phone cannot share '+files.length+' images together.');
     ready.set(String(id),{packet,files,at:Date.now()});
     share.textContent='↗ Tap again to open WhatsApp share';
     show('Ready: '+packet.photoCount+' photos'+(packet.cardIncluded?' + details card':'')
      +' with order text. Tap Share again to pick WhatsApp.');
    }
   }catch(e){show(e.name==='AbortError'?'Sharing cancelled.':e.message)}
   finally{share.disabled=false}
  };
 }
 window.FlyxjOrderDetailsShare={open,details,dateLabel};
})();
