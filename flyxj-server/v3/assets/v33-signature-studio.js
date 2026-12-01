'use strict';
/* FlyXJ V33 Signature Studio: device-local visual settings and existing navigation only.
   No changes to API, orders, tracking, finances or authenticated permissions. */
(function(){
 const $=id=>document.getElementById(id);
 const storage='flyxj-v33-design';
 const DEFAULTS=Object.freeze({accent:'forest',radius:'balanced',motion:'normal'});
 const options={accent:['forest','sapphire','plum'],radius:['balanced','soft','crisp'],motion:['normal','reduced']};
 const read=()=>{try{const x=JSON.parse(localStorage.getItem(storage)||'{}');return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}catch{return {}}};
 const safe=(key,value)=>options[key].includes(value)?value:DEFAULTS[key];
 function apply(values){
  for(const key of Object.keys(options)){
   const value=safe(key,values?.[key]);
   document.body.dataset['fx33'+key.charAt(0).toUpperCase()+key.slice(1)]=value;
   const input=$('fx33'+key.charAt(0).toUpperCase()+key.slice(1));
   if(input)input.value=value;
  }
 }
 function save(key,value){
  const next={};
  for(const k of Object.keys(options))next[k]=safe(k,k===key?value:read()[k]);
  try{localStorage.setItem(storage,JSON.stringify(next))}catch{}
  apply(next);status('Your display preferences are saved on this device.');
 }
 function status(message){const target=$('fx33Status');if(target)target.textContent=message}
 const element=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e};
 function field(id,title,choices){
  const container=element('label','fx33-pref-field');
  const name=element('span','',title);
  const select=element('select');select.id=id;
  for(const [value,label] of choices){const o=element('option','',label);o.value=value;select.append(o)}
  container.append(name,select);return container;
 }
 function createSettings(){
  const grid=document.querySelector('#settingsPanel .fx23-settings-grid');
  if(!grid||$('fx33Preferences'))return;
  const card=element('article','fx23-setting-card fx33-preference-card');card.id='fx33Preferences';
  const intro=element('div','fx33-pref-head');
  const copy=element('div');
  copy.append(element('h3','','Signature Studio'),element('p','','Personalise your FlyXJ workspace, web browser and Android WebView.'));
  const icon=element('span','fx23-setting-icon','✦');icon.setAttribute('aria-hidden','true');
  intro.append(copy,icon);
  const form=element('div','fx33-preference-grid');
  form.append(
   field('fx33Accent','Accent collection',[['forest','Heritage Emerald'],['sapphire','Executive Sapphire'],['plum','Royal Plum']]),
   field('fx33Radius','Card design',[['balanced','Signature Balanced'],['soft','Soft Atelier'],['crisp','Crisp Executive']]),
   field('fx33Motion','Motion preference',[['normal','Standard motion'],['reduced','Reduced motion']])
  );
  const actions=element('div','fx33-pref-actions');
  const reset=element('button','fx33-pref-reset','Restore signature defaults');reset.id='fx33Reset';reset.type='button';
  const notice=element('span','fx33-pref-status','Preferences stay on this device.');notice.id='fx33Status';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  actions.append(notice,reset);card.append(intro,form,actions);grid.prepend(card);
  for(const key of Object.keys(options)){
   const id='fx33'+key.charAt(0).toUpperCase()+key.slice(1);
   $(id).addEventListener('change',e=>save(key,e.target.value));
  }
  reset.addEventListener('click',()=>{
   try{localStorage.removeItem(storage)}catch{}
   apply(DEFAULTS);status('Original FlyXJ signature styling restored.');
  });
  apply(read());
 }
 // The existing V8 navigation already handles Home, Orders, Files, Chat and
 // More (which contains Tracking, Finance and Settings). A second fixed nav
 // obscured content on 360–430px Android screens. Reuse V8 instead.
 function unifyBottomNav(){
  const nav=$('fx8Nav');
  if(nav)nav.classList.add('fx34-unified-nav');
 }
 function init(){apply(read());createSettings();unifyBottomNav()}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
 window.FlyxjV33Studio={defaults:()=>({...DEFAULTS}),apply};
})();
