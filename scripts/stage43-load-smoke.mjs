// T16: ограниченный локальный нагрузочный дым по чтению. Не является SLA-испытанием.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const BASE=process.env.TUTOR_API_URL??"http://127.0.0.1:3104", PASS=process.env.T16_PASSWORD;assert.ok(PASS,"T16_PASSWORD required");
const login=await fetch(BASE+"/api/v1/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:"stage42.teacher@example.test",password:PASS})});assert.equal(login.status,200,"synthetic teacher login");const cookie=login.headers.getSetCookie()[0].split(";")[0];
const paths=["/api/v1/students","/api/v1/courses","/api/v1/overview?tz=Europe/Moscow","/api/v1/analytics?from=2027-01-01&to=2027-12-31&granularity=month&tz=Europe/Moscow"];
for(const p of paths){const r=await fetch(BASE+p,{headers:{cookie}});assert.equal(r.status,200,`warmup ${p}`);await r.arrayBuffer();}
const workers=Number(process.env.T16_LOAD_WORKERS??"12"),perWorker=Number(process.env.T16_LOAD_PER_WORKER??"15");const samples=[],errors=[];let next=0;
async function worker(){for(let i=0;i<perWorker;i++){const p=paths[(next++)%paths.length],t=performance.now();try{const r=await fetch(BASE+p,{headers:{cookie}});await r.arrayBuffer();const ms=performance.now()-t;if(r.status!==200)errors.push(`HTTP ${r.status} ${p}`);else samples.push(ms);}catch(e){errors.push(`${e?.message??e} ${p}`)}}}
const started=performance.now();await Promise.all(Array.from({length:workers},worker));const elapsed=performance.now()-started;assert.equal(errors.length,0,`request errors: ${errors.slice(0,5).join("; ")}`);assert.equal(samples.length,workers*perWorker,"all requests completed");
const sorted=[...samples].sort((a,b)=>a-b),at=q=>sorted[Math.min(sorted.length-1,Math.floor(q*sorted.length))];const report={requests:samples.length,concurrency:workers,durationMs:+elapsed.toFixed(1),throughputRps:+(samples.length*1000/elapsed).toFixed(1),latencyMs:{p50:+at(.5).toFixed(1),p95:+at(.95).toFixed(1),max:+sorted.at(-1).toFixed(1)},paths:paths.length,errors:errors.length,secretsLogged:false};
console.log("STAGE43 LOAD SMOKE PASSED "+JSON.stringify(report));
