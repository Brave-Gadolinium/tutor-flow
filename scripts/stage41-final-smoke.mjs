// T16: финальная дымовая проверка всех серверных разделов преподавателя на чистой БД.
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const BASE=process.env.TUTOR_WEB_URL??"http://127.0.0.1:5183",PASS=process.env.T16_PASSWORD;assert.ok(PASS,"T16_PASSWORD required");
const OUT="docs/rewrite/checks/stage41",SHOTS=`${OUT}/shots`;await mkdir(SHOTS,{recursive:true});
const routes=[["/app/teacher","students"],["/app/teacher/schedule","schedule"],["/app/teacher/overview","overview"],["/app/teacher/analytics","analytics"],["/app/teacher/courses","courses"],["/app/teacher/rewards","rewards"],["/app/teacher/homework","homework"],["/app/teacher/shop","shop"],["/app/settings","settings"]];
const report={passes:0,checks:0,axe:0,overflow:0,shots:0,routes:[],errors:[],secretsLogged:false};let checks=0;const ok=(v,m)=>{assert.ok(v,m);checks++};
const browser=await chromium.launch({headless:true});
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(String(e).slice(0,300)));
 await page.goto(`${BASE}/login`,{waitUntil:"domcontentloaded"});await page.locator("#cloud-login-email").fill("stage41.teacher.a@example.test");await page.locator("#cloud-login-password").fill(PASS);await page.getByRole("button",{name:/Войти/}).click();await page.waitForURL(/\/app\/teacher/,{timeout:20000});
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});for(const [route,name] of routes){
   await page.goto(BASE+route,{waitUntil:"domcontentloaded"});await page.locator("h1").first().waitFor({timeout:20000});await page.waitForTimeout(650);
   const body=await page.locator("body").innerText();ok(body.length>40,`${name} ${width}: rendered content`);ok(!/Не удалось показать раздел|Application error|Что-то пошло не так/i.test(body),`${name} ${width}: no crash screen`);
   const overflow=await page.evaluate(()=>Math.max(0,document.documentElement.scrollWidth-window.innerWidth));ok(overflow===0,`${name} ${width}: no horizontal overflow, got ${overflow}`);if(overflow===0)report.overflow++;
   const a=await new AxeBuilder({page}).analyze();const v=a.violations.map(x=>({id:x.id,impact:x.impact,nodes:x.nodes.map(n=>n.target.join(" "))}));ok(v.length===0,`${name} ${width}: axe ${JSON.stringify(v)}`);if(v.length===0)report.axe++;
   report.routes.push({name,width,route,overflow,axe:v.length,h1:(await page.locator("h1").first().innerText()).slice(0,120)});
   if((width===1440&&["students","schedule","overview","analytics","courses","rewards","homework","shop","settings"].includes(name))||(width===390&&["students","schedule","analytics","courses","rewards","homework","shop","settings","overview"].includes(name))){await page.screenshot({path:`${SHOTS}/${name}-${width}.png`,fullPage:true});report.shots++;}
 }}
 ok(errors.length===0,`no page exceptions: ${JSON.stringify(errors)}`);ok(!JSON.stringify(report).includes(PASS),"no password in report");report.passes=routes.length*2;report.checks=checks;report.errors=errors;await writeFile(`${OUT}/final-smoke-report.json`,JSON.stringify(report,null,2));console.log(`STAGE41 FINAL SMOKE PASS routes=${routes.length} viewports=2 passes=${report.passes} checks=${checks} axe=${report.axe} overflow=${report.overflow} shots=${report.shots}`);
}finally{await browser.close();}
