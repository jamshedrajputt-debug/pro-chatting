'use strict';
/* V31 interactive security: no camera/microphone APIs; all media use requires
   visible user consent through normal device permission flows. */
(function(){
 const $=id=>document.getElementById(id);
 const valid=v=>typeof v==='string'&&v.length>=12&&v.length<=200&&
   v.trim()===v&&/[A-Za-z]/.test(v)&&/[0-9]/.test(v)&&/^[\x20-\x7e]+$/.test(v);
 const strength=v=>{
  if(!v)return {score:0,label:'Use 12+ characters, letters and numbers.'};
  let score=0;
  if(v.length>=12)score++;
  if(v.length>=16)score++;
  if(/[a-z]/.test(v)&&/[A-Z]/.test(v))score++;
  if(/[0-9]/.test(v)&&/[^a-zA-Z0-9]/.test(v))score++;
  return {score,label:valid(v)?['Weak','Fair','Good','Strong','Very strong'][score]:'Use 12+ characters, letters and numbers.'};
 };
 function init(){
  const form=$('fx31PasswordForm'),section=$('fx31Security');if(!form||!section)return;
  const feedback=$('fx31PasswordFeedback'),button=$('fx31ChangePassword');
  const current=$('fx31CurrentPassword'),next=$('fx31NewPassword'),confirm=$('fx31ConfirmPassword');
  const setFeedback=(msg,bad=false)=>{feedback.textContent=msg;feedback.classList.toggle('fx31-error',bad)};
  const syncVisibility=()=>{
   const staff=typeof state!=='undefined'&&state.me?.role==='staff';
   section.classList.toggle('hidden',!staff);return staff;
  };
  const paintStrength=()=>{
   const info=strength(next.value),fill=$('fx31StrengthFill');
   $('fx31StrengthLabel').textContent=info.label;
   fill.style.width=(info.score*25)+'%';
   fill.dataset.level=String(info.score);
  };
  next.addEventListener('input',paintStrength);
  $('fx31ShowPassword').addEventListener('change',e=>{
   for(const item of [current,next,confirm])item.type=e.target.checked?'text':'password';
  });
  new MutationObserver(syncVisibility).observe($('dashboardShell'),{attributes:true,attributeFilter:['class']});
  document.addEventListener('click',e=>{if(e.target.closest('[data-nav="settings"]'))syncVisibility()});
  syncVisibility();
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(!syncVisibility())return;
   if(!valid(next.value)){setFeedback('New password needs 12+ printable characters, letters and numbers.',true);return}
   if(next.value!==confirm.value){setFeedback('New and confirmation passwords do not match.',true);return}
   if(current.value===next.value){setFeedback('Please choose a different password.',true);return}
   if(button.disabled)return;
   button.disabled=true;button.textContent='Updating securely…';setFeedback('Saving your new password…');
   try{
    const token=state.me?.csrf;if(!token)throw Error('Session expired. Sign in again.');
    const response=await fetch('/api/account/change-password',{
     method:'POST',credentials:'same-origin',cache:'no-store',
     headers:{'Content-Type':'application/json','x-csrf-token':token},
     body:JSON.stringify({current_password:current.value,new_password:next.value})
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.detail||'Could not update password.');
    form.reset();paintStrength();
    setFeedback('Password updated. Please sign in with your new password.');
    window.FlyxjBatch?.clear?.();
    if(typeof resetApp==='function')resetApp();
    else location.reload();
   }catch(error){setFeedback(error.message||'Password change failed.',true)}
   finally{button.disabled=false;button.textContent='Update password securely';current.value='';confirm.value=''}
  });
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
 else init();
 window.FlyxjV31Security={strength,valid};
})();
