import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
const BASE=process.env.TUTOR_WEB_URL||'http://127.0.0.1:5183';
const EMAIL='stage28.teacher@example.test', PASSWORD=process.env.T28_PASSWORD;
if(!PASSWORD) throw new Error('T28_PASSWORD required');
fs.mkdirSync('docs/rewrite/checks/stage28/shots',{recursive:true});
const report={startedAt:new Date().toISOString(),base:BASE,checks:0,axe:[],screenshots:[],errors:[],consoleErrors:[]};
let pass=0; const eq=(ok,msg)=>{report.checks++;if(!ok)throw new Error(msg)}; const passed=()=>{report.checks++;pass++;console.log(`PASS ${pass}`)};
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();
 page.on('pageerror',e=>report.errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')report.consoleErrors.push(m.text())});
 await page.goto(`${BASE}/login`,{waitUntil:'domcontentloaded'});
 await page.locator('#cloud-login-email').fill(EMAIL);await page.locator('#cloud-login-password').fill(PASSWORD);await page.getByRole('button',{name:/Войти/}).click();
 await page.waitForSelector('[data-testid="cloud-shell"]');
 await page.locator('a.tf-nav-item[href="/app/settings"]').click();
 const log=page.getByRole('list',{name:'Журнал безопасности'});await log.waitFor();
 let text=await log.innerText();eq(text.includes('Вход в аккаунт'),'login event visible');eq(!text.includes(PASSWORD),'password not shown');eq(await log.locator('li').count()===1,'one own event');
 passed();
 for(const width of [1440,768,390,320]){
  await page.setViewportSize({width,height:1000});await page.waitForTimeout(300);
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1);eq(!overflow,`overflow ${width}`);
  const result=await new AxeBuilder({page}).analyze();const violations=result.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>n.target.join(' '))}));report.axe.push({name:`audit-${width}`,violations});eq(violations.length===0,`axe ${width}: ${JSON.stringify(violations)}`);
 }
 await page.setViewportSize({width:390,height:1000});await page.waitForTimeout(250);await page.screenshot({path:'docs/rewrite/checks/stage28/shots/audit-390.png',fullPage:true});report.screenshots.push('audit-390.png');
 await page.setViewportSize({width:1440,height:1000});await page.waitForTimeout(250);await page.screenshot({path:'docs/rewrite/checks/stage28/shots/audit-1440.png',fullPage:true});report.screenshots.push('audit-1440.png');
 await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('list',{name:'Журнал безопасности'}).waitFor();eq((await page.getByRole('list',{name:'Журнал безопасности'}).locator('li').count())>=1,'log after reload new login');
 eq(report.errors.length===0,'no page errors');eq(report.consoleErrors.length===0,'no console errors');passed();
 await context.close();
 report.passed=true;console.log(`STAGE28 AUDIT BROWSER PASSED passes=${pass} checks=${report.checks} axe=${report.axe.length} overflow=4 screenshots=${report.screenshots.length} secretsLogged=false`);
}catch(e){report.errors.push(String(e));console.error('STAGE28 AUDIT BROWSER FAILED',e.message);process.exitCode=1;try{await (await browser.contexts()[0]).pages()[0].screenshot({path:'docs/rewrite/checks/stage28/shots/failure-debug.png',fullPage:true})}catch{}}
finally{await browser.close();fs.writeFileSync('docs/rewrite/checks/stage28/browser-report.json',JSON.stringify(report,null,2))}
