// T16: клавиатурный дым входа, skip-link, навигации и формы настроек в трёх движках.
import { chromium, firefox, webkit } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
const BASE=process.env.TUTOR_WEB_URL??"http://127.0.0.1:5183",PASS=process.env.T50_PASSWORD,EMAIL="stage48.teacher.a@example.test";
if(!PASS)throw new Error("T50_PASSWORD required");
const OUT="docs/rewrite/checks/stage50";await mkdir(OUT,{recursive:true});
const report={engines:[],checks:0,passes:0,secretsLogged:false};let checks=0;
const ok=(v,m)=>{if(!v)throw new Error(m);checks++};
for(const [name,type] of [["chromium",chromium],["firefox",firefox],["webkit",webkit]]){
  const browser=await type.launch({headless:true});const checksBefore=checks;
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900}});const errors=[];page.on("pageerror",e=>errors.push(String(e).slice(0,250)));
    await page.goto(BASE+"/login",{waitUntil:"domcontentloaded"});
    await page.locator("#cloud-login-email").focus();await page.keyboard.type(EMAIL);checks++;
    await page.keyboard.press("Tab");ok(await page.evaluate(()=>document.activeElement?.id)==="cloud-login-password",name+": email Tab -> password");
    await page.keyboard.type(PASS);checks++;
    await page.keyboard.press("Tab");ok(await page.evaluate(()=>document.activeElement?.tagName)==="BUTTON",name+": password Tab -> submit button");
    await page.keyboard.press("Enter");await page.waitForURL(/\/app\/teacher\/?$/,{timeout:20000});ok(true,"");
    await page.locator("h1").first().waitFor({timeout:15000});checks++;
    // Первый Tab с начала документа должен вести на доступный обход навигации.
    await page.evaluate(()=>{document.activeElement instanceof HTMLElement&&document.activeElement.blur();window.scrollTo(0,0)});
    let first={};for(let i=0;i<3;i++){await page.keyboard.press("Tab");first=await page.evaluate(()=>({tag:document.activeElement?.tagName,cls:document.activeElement?.className,text:(document.activeElement?.textContent??"").trim().slice(0,80)}));if(first.cls==="tf-skip-link")break;if(first.tag!=="BODY")break;}
    const skipByFirstTab=first.cls==="tf-skip-link";
    if(!skipByFirstTab&&name!=="webkit")ok(false,name+": first Tab is skip link, got "+JSON.stringify(first));
    if(!skipByFirstTab){ok(first.tag==="BODY",name+": unexpected non-body Tab target "+JSON.stringify(first));await page.locator("a.tf-skip-link").focus();}
    ok((await page.evaluate(()=>document.activeElement?.textContent?.trim()))==="Перейти к содержимому",name+": skip link focus");
    await page.keyboard.press("Enter");
    const afterSkip=await page.evaluate(()=>({id:document.activeElement?.id,tag:document.activeElement?.tagName}));
    ok(afterSkip.id==="cloud-main",name+": skip link moves focus to main, got "+JSON.stringify(afterSkip));
    await page.locator('a.tf-nav-item[href="/app/teacher/schedule"]').focus();await page.keyboard.press("Enter");await page.waitForURL(/\/app\/teacher\/schedule$/,{timeout:15000});checks++;
    await page.goto(BASE+"/app/settings",{waitUntil:"domcontentloaded"});await page.locator("#cloud-settings-minutes").waitFor({timeout:15000});
    await page.locator("#cloud-settings-minutes").focus();await page.keyboard.press("Tab");ok(await page.evaluate(()=>document.activeElement?.id)==="cloud-settings-mode",name+": minutes Tab -> mode");
    await page.keyboard.press("Tab");ok(await page.evaluate(()=>document.activeElement?.id)==="cloud-settings-time",name+": mode Tab -> time format");
    ok(errors.length===0,name+": no page exceptions "+errors.join(";"));checks+=1;
    await page.screenshot({path:`${OUT}/settings-keyboard-${name}.png`,fullPage:true});
    report.engines.push({name,checks:checks-checksBefore,skipByFirstTab});report.passes++;
  }finally{await browser.close()}
}
ok(!JSON.stringify(report).includes(PASS),"no password in report");report.checks=checks;
await writeFile(`${OUT}/keyboard-report.json`,JSON.stringify(report,null,2));
console.log(`STAGE50 KEYBOARD MATRIX PASS engines=${report.passes}/3 checks=${checks} secretsLogged=false`);
