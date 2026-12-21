'use strict';
// Optional UI smoke test. Requires Playwright and Chromium; no real DB is modified.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dir=path.resolve(__dirname,'../admin');
let authenticated=false, fail=false, sqlCalls=0;
const table=n=>({name:n,type:'table',engine:'InnoDB',rows:1,size:100,collation:'utf8mb4_unicode_ci'});
const dbs=['alpha','beta'].map(name=>({name,tables:1,size:100,collation:'utf8mb4_unicode_ci'}));
const server=http.createServer(async(req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname.startsWith('/jsadmin/api/')){
    const r=u.pathname.slice(13);
    const db=u.searchParams.get('db');
    let data, status=200;
    if(r==='ui-prefs') data={theme:'dark',skin:'midnight',lang:'en'};
    else if(r==='auth/status') data={authenticated,username:'root',isDefault:false};
    else if(r==='auth/login'){authenticated=true;data={username:'root',isDefault:false};}
    else if(r==='auth/logout'){authenticated=false;data={ok:true};}
    else if(!authenticated){status=401;data={error:'Unauthorized'};}
    else if(r==='databases'){if(fail){status=500;data={error:'Database offline'};}else data=dbs;}
    else if(r==='tables'){await new Promise(ok=>setTimeout(ok,db==='alpha'?350:20));data=[table(db+'_rows')];}
    else if(r==='collations')data=['utf8mb4_unicode_ci'];
    else if(r==='server')data={version:'11.4 fixture',port:3306,status:{Uptime:100,Threads_connected:1,Questions:4}};
    else if(r==='schema')data={tables:{}};
    else if(r==='sql'){sqlCalls++;await new Promise(ok=>setTimeout(ok,300));data={results:[{columns:['n'],rows:[[1]]}],ms:10};}
    else {status=404;data={error:'Fixture endpoint not implemented: '+r};}
    res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return;
  }
  const f=path.resolve(dir,u.pathname.slice(9)||'index.html');
  if(!f.startsWith(dir+path.sep)||!fs.existsSync(f)){res.writeHead(404);res.end();return;}
  const type={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'}[path.extname(f)];
  res.writeHead(200,{'Content-Type':type,'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'"});res.end(fs.readFileSync(f));
});
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:900},colorScheme:'dark',reducedMotion:'no-preference'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/jsadmin/');
  await page.locator('.login-card').waitFor();
  const mode=page.locator('.appearance-select');
  const root=page.locator('html');
  await mode.selectOption('light');
  assert.equal(await root.getAttribute('data-theme'),'light');
  assert.equal(await root.getAttribute('data-skin'),'macos');
  assert.equal(await page.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(245, 245, 247)');
  await page.reload();await page.locator('.login-card').waitFor();
  assert.equal(await root.getAttribute('data-theme'),'light');
  await mode.selectOption('dark');
  assert.equal(await root.getAttribute('data-theme'),'dark');
  assert.equal(await root.getAttribute('data-skin'),'midnight');
  await mode.selectOption('auto');await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
  await page.locator('.appearance-settings').click();
  await page.locator('dialog select').nth(0).selectOption('paper');
  assert.equal(await root.getAttribute('data-skin'),'paper');
  await page.locator('dialog select').nth(1).selectOption('off');
  assert.equal(await root.getAttribute('data-motion'),'off');
  assert.equal(await page.locator('dialog').evaluate(e=>getComputedStyle(e).animationName),'none');
  await page.locator('dialog button').filter({hasText:'Reset to macOS Light'}).click();
  await page.locator('dialog').getByRole('button',{name:'Close',exact:true}).count() ? await page.locator('dialog').getByRole('button',{name:'Close',exact:true}).click() : await page.locator('dialog').locator('.bar button').last().click();
  await page.locator('dialog').waitFor({state:'detached'});
  if(process.env.STUDIO_SCREENSHOT) await page.screenshot({path:process.env.STUDIO_SCREENSHOT+'-login.png'});
  await page.evaluate(()=>{
    window.authAnimations=[];
    document.addEventListener('animationstart',e=>window.authAnimations.push(e.animationName));
  });
  await page.locator('input[type=password]').fill('fixture');
  await page.locator('.login-btn').click();
  await page.locator('.kpi-grid').waitFor();
  const motion = selector => page.locator(selector).evaluate(e=>getComputedStyle(e).animationName);
  await page.waitForFunction(()=>['auth-main','auth-side','auth-draw','auth-orbit','auth-ripple','auth-glint']
    .every(n=>window.authAnimations.includes(n)));
  const result = page.locator('.auth-result');
  await page.locator('.auth-in .auth-check').waitFor();
  const card = await page.locator('.auth-card').boundingBox();
  assert.ok(Math.abs(card.x + card.width / 2 - 720) < 2);
  await result.waitFor({state:'detached'});
  await page.locator('.logout-btn').click();
  await page.locator('.login-card').waitFor();
  await page.waitForFunction(()=>['auth-return','auth-lock'].every(n=>window.authAnimations.includes(n)));
  await page.locator('.auth-out .auth-card').click();
  await result.waitFor({state:'detached'});
  assert.equal(await page.locator('#side').evaluate(e=>e.childElementCount),0);
  assert.equal(await page.locator('input[type=password]').inputValue(),'');
  await page.locator('input[type=password]').fill('fixture');
  await page.locator('.login-btn').click();
  await page.locator('.kpi-grid').waitFor();
  await page.keyboard.press('Escape');
  await result.waitFor({state:'detached'});
  if(process.env.STUDIO_SCREENSHOT) await page.screenshot({path:process.env.STUDIO_SCREENSHOT+'-light.png'});
  assert.equal(await page.locator('tbody tr').first().evaluate(e=>getComputedStyle(e).animationName),'none');
  await page.evaluate(()=>{location.hash='#/alpha';});
  await page.waitForTimeout(50);
  await page.evaluate(()=>{location.hash='#/beta';});
  await page.waitForFunction(()=>document.querySelector('h1')?.textContent==='beta');
  await page.waitForTimeout(450);
  assert.equal(await page.locator('h1').textContent(),'beta');
  assert.ok((await page.locator('#main').innerText()).includes('beta_rows'));
  assert.ok(!(await page.locator('#main').innerText()).includes('alpha_rows'));
  await page.locator('#topbar button').filter({hasText:'SQL'}).click();
  await page.locator('textarea.sql').waitFor();
  await page.locator('textarea.sql').fill('SELECT 1;');
  await page.locator('textarea.sql').press('Control+Enter');
  await page.locator('textarea.sql').press('Control+Enter');
  await page.waitForTimeout(450);
  assert.equal(sqlCalls,1);
  fail=true;await page.evaluate(()=>{location.hash='#/';});
  await page.getByRole('alert').filter({hasText:'Database offline'}).waitFor();
  fail=false;await page.locator('#main button').click();
  await page.locator('.kpi-grid').waitFor();
  await page.setViewportSize({width:650,height:850});
  assert.equal(await page.locator('.app').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),1);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.panel').evaluate(e=>getComputedStyle(e).animationName),'none');
  await page.locator('.logout-btn').click();
  await page.locator('.login-card').waitFor();
  assert.equal(await motion('.login-card'),'none');
  assert.equal(await motion('.auth-shackle'),'none');
  await page.locator('input[type=password]').fill('fixture');
  await page.locator('.login-btn').click();
  await page.locator('.kpi-grid').waitFor();
  assert.equal(await motion('#main'),'none');
  assert.deepEqual(errors,[]);
  console.log('DB Studio Chromium UI smoke PASS: light/dark/system, persistence, appearance, motion, sign-in/out, navigation race, SQL duplicate guard, retry, narrow layout, no page errors.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
