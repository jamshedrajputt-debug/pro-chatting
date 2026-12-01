'use strict';
/* Chromium viewport/browser acceptance tests against the actual FlyXJ HTML/CSS.
   Uses a local *authenticated-looking layout fixture*, never real customer credentials
   or production records. The live site is smoke-tested without signing in. */
const {test}=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const artifacts=path.resolve(__dirname,'../../../artifacts/v34-mobile');
fs.mkdirSync(artifacts,{recursive:true});
const devices=[
 {name:'samsung-ultra-412',width:412,height:915,dpr:3.5},
 {name:'samsung-ultra-430',width:430,height:932,dpr:3.5},
 {name:'infinix-360',width:360,height:800,dpr:3},
 {name:'infinix-393',width:393,height:873,dpr:2.75},
 {name:'android-small-320',width:320,height:720,dpr:2.5},
 {name:'android-large-480',width:480,height:960,dpr:3},
 {name:'android-tablet-768',width:768,height:1024,dpr:2},
 {name:'desktop-1440',width:1440,height:900,dpr:1}
];
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const fixture=html
 .replace(/<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>/gi,'')
 .replace('</body>',`<script>
  window.state={me:{username:'mobile-qa',role:'staff'},view:'settings'};
  document.getElementById('dashboardShell').classList.remove('hidden');
  const nav=document.createElement('nav');nav.id='fx8Nav';nav.className='fx8-bottom-nav';
  nav.setAttribute('aria-label','Mobile bottom navigation');
  for(const label of ['Home','Orders','Files','Chat','More']){
    const b=document.createElement('button');b.type='button';b.textContent=label;
    if(label==='More')b.setAttribute('aria-current','page');
    nav.append(b);
  }
  document.body.append(nav);
  document.getElementById('settingsPanel').classList.remove('hidden');
 </script><script src="/assets/v33-signature-studio.js"></script></body>`)
 .replace('</head>',`<style id="qa-fixture">
  #loginShell{display:none!important}
  #dashboardShell{display:block!important}
  #settingsPanel{display:block!important}
 </style></head>`);
const mime={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'};
const server=http.createServer((req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/qa'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(fixture);return}
 const resource=path.resolve(root,'.'+decodeURIComponent(url.pathname));
 if(!resource.startsWith(root+path.sep)||!fs.existsSync(resource)||!fs.statSync(resource).isFile()){res.writeHead(404);res.end('Not found');return}
 res.writeHead(200,{'Content-Type':mime[path.extname(resource)]||'application/octet-stream'});
 fs.createReadStream(resource).pipe(res);
});
test('Android ultra / Infinix device-scale browser layout, navigation, colors, settings and touch controls',async t=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const url='http://127.0.0.1:'+server.address().port+'/qa';
 let browser;
 try{
  browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  for(const d of devices){
   await t.test(d.name,async()=>{
    const context=await browser.newContext({viewport:{width:d.width,height:d.height},deviceScaleFactor:d.dpr,isMobile:d.width<800,hasTouch:d.width<800});
    const page=await context.newPage();
    await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:')?route.continue():route.abort());
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    try{
     await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
     await page.locator('#fx33Accent').waitFor({state:'attached'});
     await page.locator('#settingsPanel').scrollIntoViewIfNeeded();
     const result=await page.evaluate(()=>{
      const panel=document.querySelector('#settingsPanel');
      const tabs=document.querySelector('#fx8Nav');
      const el=id=>document.getElementById(id);
      const r=panel.getBoundingClientRect();
      const style=window.getComputedStyle(tabs);
      const rects=[...document.querySelectorAll('#settingsPanel :is(input,select,button)')]
       .filter(node=>{const st=getComputedStyle(node);return st.display!=='none'&&st.visibility!=='hidden'})
       .map(node=>({id:node.id||node.textContent.trim().slice(0,30),width:node.getBoundingClientRect().width,
        height:node.getBoundingClientRect().height,right:node.getBoundingClientRect().right}));
      return {screen:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,
       settingsWidth:r.width,settingsLeft:r.left,settingsRight:r.right,navDisplay:style.display,
       navCount:document.querySelectorAll('.fx8-bottom-nav,.fx33-mobile-tabs').length,
       accent:getComputedStyle(document.body).getPropertyValue('--fx33-brand').trim(),
       cards:document.querySelectorAll('#settingsPanel .fx23-setting-card').length,
       controls:rects};
     });
     assert.equal(errors.length,0,'JavaScript errors: '+errors.join('; '));
     assert.equal(result.navCount,1,'Mobile nav must not be duplicated');
     assert.equal(await page.locator('#floatingChatPanel').evaluate(el=>getComputedStyle(el).display),'none','Collapsed chat must not intercept touches');
     assert.ok(result.cards>=5,'Original settings + Signature Studio must all exist');
     assert.ok(result.settingsLeft>=-2&&result.settingsRight<=d.width+2,'Settings must remain inside viewport');
     if(d.width<=780)assert.equal(result.navDisplay,'flex','one accessible mobile bottom nav');
     else assert.equal(result.navDisplay,'none','desktop must not show bottom mobile navigation');
     const bad=result.controls.filter(c=>c.right>d.width+3||c.width<0);
     assert.deepEqual(bad,[],'Visible settings controls must remain inside phone screen');
     await page.locator('#fx33Accent').selectOption('sapphire');
     assert.equal(await page.locator('body').getAttribute('data-fx33-accent'),'sapphire');
     await page.locator('#fx33Radius').selectOption('soft');
     assert.equal(await page.locator('body').getAttribute('data-fx33-radius'),'soft');
     await page.locator('#fx33Motion').selectOption('reduced');
     assert.equal(await page.locator('body').getAttribute('data-fx33-motion'),'reduced');
     await page.reload({waitUntil:'domcontentloaded'});
     assert.equal(await page.locator('#fx33Accent').inputValue(),'sapphire','Theme persists across reload');
     await page.locator('#fx33Reset').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
     await page.locator('#fx33Reset').click({timeout:8000});
     assert.equal(await page.locator('#fx33Accent').inputValue(),'forest','Reset works');
     if(['samsung-ultra-412','infinix-360','android-small-320','desktop-1440'].includes(d.name)){
      await page.locator('#settingsPanel').scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(artifacts,d.name+'.png'),fullPage:false});
     }
     console.log('PASS '+d.name+' '+JSON.stringify({width:result.screen,documentWidth:result.scrollWidth,settingsWidth:Math.round(result.settingsWidth),controls:result.controls.length}));
    }finally{await context.close()}
   });
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
});
