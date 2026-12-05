'use strict';
function updateChatBadge(){
 $('chatUnread').textContent=state.unread>99?'99+':String(state.unread||0);
 $('chatUnread').classList.toggle('hidden',state.unread<1);
}
function displayPresence(p){
 const online=state.me?.role==='staff'?p.customer_online:p.staff_online;
 $('chatPresence').textContent=online?'● Other side online':'○ Other side offline — messages will be delivered';
 $('chatPresence').classList.toggle('chat-online',!!online);
}
async function loadDirectChat(){
 if(!state.me)return;
 try{
  const result=await api('/api/chat');
  state.chat=result.messages||[];
  state.unread=state.chat.filter(m=>m.from!==state.me.username&&!m.seen_by?.includes(state.me.username)).length;
  updateChatBadge();displayPresence(result.presence||{});renderDirectChat();
 }catch(e){if(state.chatOpen)toast(e.message,true)}
}
function renderDirectChat(){
 const wrap=$('chatMessages');wrap.replaceChildren();
 if(!state.chat.length)wrap.append(node('p','muted tiny','No messages yet. Say hello!'));
 for(const m of state.chat.slice(-120)){
  const div=node('div','chat-bubble'+(m.from===state.me?.username?' own':''));
  div.append(node('small','',m.from+' · '+time(m.at)));
  if(m.deleted)div.append(node('div','chat-bubble-text','Message deleted'));
  else if(m.body)div.append(node('div','chat-bubble-text',m.body));
  if(m.edited_at)div.append(node('small','','Edited · '+time(m.edited_at)));
  if(m.photo_url){
   const img=node('img','chat-bubble-image');img.src=m.photo_url;img.alt='Image attachment';
   img.onclick=()=>window.open(img.src,'_blank','noopener');div.append(img);
  }
  if(m.from===state.me?.username&&!m.deleted){
    const actions=node('div','fx35-chat-actions');
    if(m.body){
      const edit=node('button','fx35-chat-action','Edit');edit.type='button';
      edit.onclick=async()=>{
        const value=window.prompt('Edit your message',m.body);
        if(value===null)return;
        const message=value.trim();
        if(!message||message.length>1500)return toast('Enter 1–1500 characters',true);
        try{
          await api('/api/chat/'+encodeURIComponent(m.id),{method:'PATCH',body:JSON.stringify({message})});
          await loadDirectChat();
        }catch(err){toast(err.message,true)}
      };
      actions.append(edit);
    }
    const remove=node('button','fx35-chat-action','Delete');remove.type='button';
    remove.onclick=async()=>{
      if(!window.confirm('Delete this message for both users?'))return;
      try{
        await api('/api/chat/'+encodeURIComponent(m.id),{method:'DELETE'});
        await loadDirectChat();
      }catch(err){toast(err.message,true)}
    };
    actions.append(remove);div.append(actions);
  }
  if(m.from===state.me?.username)div.append(node('small','',m.seen_by?.some(name=>name!==m.from)?'✓✓ Read':'✓ Sent'));
  wrap.append(div);
 }
 wrap.scrollTop=wrap.scrollHeight;
}
async function markChatRead(){
 if(!state.me)return;
 state.unread=0;updateChatBadge();
 try{await api('/api/chat/read',{method:'POST',body:'{}'})}catch(e){}
}
function toggleDirectChat(open){
 // Shared, synchronous opening mechanism; data loading never blocks popup.
 toggleChatSurface(open);
}
async function sendDirectChat(event){
 event.preventDefault();
 const file=$('chatAttach').files?.[0],body=$('chatInput').value.trim();
 if(!body&&!file)return;
 const btn=$('directChatForm').querySelector('button[type=submit]');
 btn.disabled=true;
 try{
  let photo=null;
  if(file){
   if(file.size>10000000)throw Error('Image must be under 10 MB');
   photo=await compress(file);
  }
  const data=await api('/api/chat',{method:'POST',body:JSON.stringify({message:body,photo})});
  if(!state.chat.some(m=>m.id===data.message.id))state.chat.push(data.message);
  $('chatInput').value='';$('chatAttach').value='';$('chatFileName').textContent='';
  renderDirectChat();
 }catch(e){toast(e.message,true)}
 finally{btn.disabled=false}
}

/* Mobile/dashboard normal chat only. Clearing is an individual-user action;
   the counterpart's conversation, private room and backups remain intact. */
async function clearMyNormalChatWidget(){
 const button=$('clearNormalChatWidget');
 if(!state.me||!button)return;
 const count=state.chat?.length||0;
 if(!count)return toast('There are no normal chat messages to clear',true);
 if(!window.confirm('Clear all '+count+' normal messages for YOUR account? The other user keeps their chat. Private Chat is unchanged.'))return;
 button.disabled=true;
 try{
  await api('/api/chat/clear',{method:'POST',body:JSON.stringify({confirm:'CLEAR_MY_NORMAL_CHAT'})});
  await loadDirectChat();
  toast('Normal chat cleared for your account');
 }catch(e){toast(e.message,true)}
 finally{button.disabled=false}
}
if(document.readyState==='loading'){
 document.addEventListener('DOMContentLoaded',()=>{
  const button=$('clearNormalChatWidget');
  if(button)button.onclick=clearMyNormalChatWidget;
 },{once:true});
}else{
 const button=$('clearNormalChatWidget');
 if(button)button.onclick=clearMyNormalChatWidget;
}
