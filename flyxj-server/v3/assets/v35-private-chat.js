'use strict';
/* V35 private Atelier: authenticated account + independent server-held unlock,
   minimal private UI state (not stored in localStorage), consent-only recording. */
(function(){
 const $=id=>document.getElementById(id);
 const state={me:null,unlocked:false,messages:[],events:null,loading:false,recording:null,stream:null,chunks:[],recordStarted:0};
 const themes=['emerald','midnight','rose'];
 let exitLockSent=false;
 // Clear the display synchronously and revoke the server unlock during exit.
 // keepalive allows the POST to finish while Android WebView navigates away.
 function lockOnExit(){
  if(exitLockSent)return;
  exitLockSent=true;
  if(state.unlocked)setLocked(true);
  state.events?.close();
  if(!state.me?.csrf)return;
  try{
   fetch('/api/chat/private/lock',{
    method:'POST',credentials:'same-origin',cache:'no-store',keepalive:true,
    headers:{'x-csrf-token':state.me.csrf,'Content-Type':'application/json'},
    body:'{}'
   }).catch(()=>{});
  }catch(e){}
 }

 const store='flyxj-private-chat-theme-v35';
 const make=(tag,cls,value)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(value!==undefined)e.textContent=String(value);return e};
 const error=(id,msg)=>{$(id).textContent=msg||''};
 function applyTheme(value){
  const theme=themes.includes(value)?value:'emerald';
  document.body.dataset.chatTheme=theme;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content',
    theme==='midnight'?'#172a40':theme==='rose'?'#684356':'#0c4c3e');
 }
 function setLocked(locked){
  state.unlocked=!locked;
  $('unlockPanel').classList.toggle('hidden',!locked);
  $('conversation').classList.toggle('hidden',locked);
  $('lockButton').disabled=locked;
  if(locked){state.messages=[];$('timeline').replaceChildren();stopCapture(true)}
 }
 async function api(url,method='GET',body){
  const headers={};
  if(state.me?.csrf)headers['x-csrf-token']=state.me.csrf;
  if(body!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers,
   ...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>({}));
  if(response.status===401){location.replace('/');throw Error('Sign in required')}
  if(!response.ok)throw Error(data.detail||'Request failed');
  return data;
 }
 function stamp(iso){
  const d=new Date(iso);return Number.isNaN(d.getTime())?'':d.toLocaleString(undefined,{dateStyle:'short',timeStyle:'short'});
 }
 function addBody(parent,body){
  const node=make('div','body');
  // @mentions are text, not HTML; no injection or arbitrary HTML rendering.
  const pieces=String(body||'').split(/(@[A-Za-z0-9_-]{2,30})/g);
  for(const p of pieces){
   const n=/^@[A-Za-z0-9_-]{2,30}$/.test(p)?make('strong','mention',p):document.createTextNode(p);
   node.appendChild(n);
  }
  parent.append(node);
 }
 function render(){
  const holder=$('timeline');
  const nearBottom=holder.scrollHeight-holder.scrollTop-holder.clientHeight<170;
  holder.replaceChildren();
  if(!state.messages.length)holder.append(make('p','empty','This private room is empty. Send your first message.'));
  for(const m of state.messages.slice(-220)){
   const mine=m.from===state.me?.username;
   const card=make('article','bubble'+(mine?' mine':''));
   const head=make('small','',m.from+' · '+stamp(m.at)+(m.edited_at?' · edited':''));
   card.append(head);
   if(m.deleted)addBody(card,'Message deleted');
   else{
    if(m.body)addBody(card,m.body);
    if(m.audio_url){
     const a=make('audio');a.controls=true;a.preload='none';a.src=m.audio_url;
     a.setAttribute('aria-label','Voice message from '+m.from);card.append(a);
    }
    if(m.photo_url){
     const img=make('img');img.alt='Photo attached by '+m.from;
     img.src=m.photo_url;img.style.maxWidth='180px';img.style.maxHeight='160px';
     img.style.borderRadius='10px';img.style.marginTop='8px';
     card.append(img);
    }
   }
   if(mine&&!m.deleted){
    const actions=make('div','actions');
    if(m.body){
     const edit=make('button','','Edit');edit.type='button';edit.onclick=()=>editMessage(m);
     actions.append(edit);
    }
    const del=make('button','','Delete');del.type='button';del.onclick=()=>deleteMessage(m);
    actions.append(del);card.append(actions);
   }
   holder.append(card);
  }
  if(nearBottom)holder.scrollTop=holder.scrollHeight;
 }
 async function refresh(showErrors=false){
  if(!state.unlocked||state.loading)return;
  state.loading=true;
  try{
   const result=await api('/api/chat/private');
   state.messages=result.messages||[];
   const other=state.me?.role==='staff'?result.presence?.customer_online:result.presence?.staff_online;
   $('chatPresence').textContent=other?'● Other user online':'○ Secure room · other user offline';
   render();
   if(state.messages.some(m=>m.from!==state.me.username&&!(m.seen_by||[]).includes(state.me.username))){
    await api('/api/chat/private/read','POST',{});
   }
  }catch(e){
   if(/unlock/i.test(e.message))setLocked(true);
   if(showErrors)error('sendError',e.message);
  }finally{state.loading=false}
 }
 async function unlock(ev){
  ev.preventDefault();
  const btn=$('unlockSubmit');btn.disabled=true;error('unlockError','');
  try{
   await api('/api/chat/private/unlock','POST',{password:$('privateCode').value});
   exitLockSent=false;
   $('privateCode').value='';setLocked(false);await refresh(true);
  }catch(e){error('unlockError',e.message)}
  finally{btn.disabled=false}
 }
 async function lock(){
  setLocked(true);
  exitLockSent=true;
  try{await api('/api/chat/private/lock','POST',{})}
  catch(e){error('unlockError','Room hidden. Reopen to verify lock status.');return}
  error('unlockError','Private room locked.');
 }
 async function sendMessage(e,audio){
  if(e)e.preventDefault();
  if(!state.unlocked)return;
  const body=$('messageInput').value.trim();
  if(!body&&!audio)return;
  const btn=$('sendButton');btn.disabled=true;error('sendError','');
  try{
   await api('/api/chat/private','POST',{message:body,...(audio?{audio}:{})});
   $('messageInput').value='';await refresh(true);
  }catch(ex){error('sendError',ex.message)}
  finally{btn.disabled=false}
 }
 async function editMessage(m){
  const value=window.prompt('Edit your message',m.body);
  if(value===null)return;
  const body=value.trim();
  if(!body||body.length>1500){error('sendError','Enter 1–1500 characters.');return}
  try{await api('/api/chat/'+encodeURIComponent(m.id),'PATCH',{message:body});await refresh(true)}
  catch(e){error('sendError',e.message)}
 }
 async function deleteMessage(m){
  if(!window.confirm('Delete this message for both users?'))return;
  try{await api('/api/chat/'+encodeURIComponent(m.id),'DELETE');await refresh(true)}
  catch(e){error('sendError',e.message)}
 }
 function stopCapture(discard=false){
  const recorder=state.recording;
  if(recorder?.state==='recording'){
   recorder._discard=discard;
   recorder.stop();
  }
  if(state.stream){state.stream.getTracks().forEach(t=>t.stop());state.stream=null}
  $('recordButton')?.classList.remove('recording');
  $('recordButton')?.setAttribute('aria-label','Start recording');
  $('recordButton').textContent='🎙';
  $('cancelRecord')?.classList.add('hidden');
 }
 function fileToData(blob){
  return new Promise((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Cannot read voice recording'));
   reader.readAsDataURL(blob);
  });
 }
 async function toggleRecording(){
  if(state.recording?.state==='recording'){
   stopCapture(false);return;
  }
  if(!navigator.mediaDevices?.getUserMedia||typeof MediaRecorder==='undefined'){
   error('sendError','Voice recording is unavailable in this Android WebView. Try updated Android or Chrome.');return;
  }
  try{
   const mime=['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg'].find(x=>MediaRecorder.isTypeSupported(x));
   if(!mime)throw Error('No supported audio recorder on this device');
   // Called only after a user tap; browser/Android displays a microphone permission prompt.
   const stream=await navigator.mediaDevices.getUserMedia({audio:true});
   state.stream=stream;state.chunks=[];
   const recorder=new MediaRecorder(stream,{mimeType:mime});
   state.recording=recorder;
   recorder.ondataavailable=e=>{if(e.data?.size)state.chunks.push(e.data)};
   recorder.onstop=async()=>{
    stream.getTracks().forEach(t=>t.stop());
    if(state.stream===stream)state.stream=null;
    if(state.recording===recorder)state.recording=null;
    $('recordStatus').textContent='Private · visible only after unlock';
    if(recorder._discard||!state.unlocked)return;
    const blob=new Blob(state.chunks,{type:mime.split(';')[0]});
    state.chunks=[];
    if(blob.size>750000){error('sendError','Recording is too large (750KB max); send a shorter clip.');return}
    try{await sendMessage(null,await fileToData(blob))}
    catch(e){error('sendError',e.message)}
   };
   recorder.start(1000);state.recordStarted=Date.now();
   $('recordButton').textContent='■';$('recordButton').classList.add('recording');
   $('recordButton').setAttribute('aria-label','Stop and send voice recording');
   $('cancelRecord').classList.remove('hidden');
   $('recordStatus').textContent='● Recording · tap ■ to stop & send';
  }catch(e){error('sendError','Microphone unavailable or permission denied.');stopCapture(true)}
 }
 function setup(){
  const saved=(()=>{try{return localStorage.getItem(store)}catch{return null}})();applyTheme(saved);
  $('themeButton').onclick=()=>$('themePanel').classList.toggle('hidden');
  for(const btn of document.querySelectorAll('[data-theme]'))btn.onclick=()=>{
   const theme=btn.dataset.theme;applyTheme(theme);
   try{localStorage.setItem(store,theme)}catch{}
   $('themePanel').classList.add('hidden');
  };
  $('emojiButton').onclick=()=>$('emojiPanel').classList.toggle('hidden');
  for(const emoji of ['❤️','😊','😂','😍','👍','🎉','✨','🔥','✅','🙏','🥰','💬']){
   const btn=make('button','',emoji);btn.type='button';btn.title='Insert '+emoji;
   btn.onclick=()=>{
    const input=$('messageInput'),pos=input.selectionStart;
    input.setRangeText(emoji,pos,input.selectionEnd,'end');
    input.focus();$('emojiPanel').classList.add('hidden');
   };
   $('emojiPanel').append(btn);
  }
  $('mentionButton').onclick=()=>{
   const input=$('messageInput');
   const mention=state.me?.role==='staff'?'@UserA ':'@UserB ';
   input.setRangeText(mention,input.selectionStart,input.selectionEnd,'end');input.focus();
  };
  $('unlockForm').addEventListener('submit',unlock);
  $('composer').addEventListener('submit',e=>sendMessage(e));
  $('lockButton').addEventListener('click',lock);
  $('recordButton').addEventListener('click',toggleRecording);
  $('cancelRecord').addEventListener('click',()=>stopCapture(true));
  // Back, close, app switch and browser tab hiding all lock the room.
  window.addEventListener('pagehide',lockOnExit);
  window.addEventListener('pageshow',e=>{
   // Browser back-forward cache can restore page DOM without re-running JS.
   // Never restore old private message bubbles from that cached page.
   if(e.persisted){setLocked(true);exitLockSent=false;lockOnExit()}
  });
  document.addEventListener('visibilitychange',()=>{
   if(document.visibilityState==='hidden')lockOnExit();
   else if(!state.unlocked){exitLockSent=false}
  });
 }
 async function start(){
  setup();setLocked(true);
  try{
   state.me=await api('/api/me');
   // A fresh visit always requires password, even if an older session somehow
   // survived pagehide (e.g. interrupted phone network / process termination).
   await api('/api/chat/private/lock','POST',{});
   setLocked(true);
   error('unlockError','Enter your password to open the private room.');
   if(typeof EventSource!=='undefined'){
    const es=new EventSource('/api/events');state.events=es;
    es.addEventListener('private_chat_changed',()=>refresh());
   }
  }catch(e){error('unlockError',e.message)}
  setInterval(()=>{if(document.visibilityState==='visible')refresh()},10000);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
