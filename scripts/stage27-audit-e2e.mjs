import pg from 'pg';
import fs from 'node:fs';
const BASE=process.env.TUTOR_API_URL||'http://127.0.0.1:3001';
const EMAIL='stage27.teacher@example.test';
const PASS=process.env.T27_PASSWORD;
const NEXT='Audit-Changed-2026-Synthetic-Key';
if(!PASS) throw new Error('T27_PASSWORD required');
let checks=0; const assert=(ok,msg)=>{checks++;if(!ok)throw new Error(msg)};
const login=async(password)=>{const r=await fetch(BASE+'/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:EMAIL,password})});const text=await r.text();return {status:r.status,cookie:(r.headers.get('set-cookie')||'').split(';')[0],json:text?JSON.parse(text):null}};
const getAudit=async(cookie,limit='')=>{const r=await fetch(BASE+'/api/v1/auth/me/audit'+limit,{headers:cookie?{cookie}:{}});return {status:r.status,body:await r.json().catch(()=>null)}};
try{
 let a=await login(PASS); assert(a.status===200&&a.cookie,'login'); assert(!a.cookie.includes('Bearer'),'cookie opaque');
 let audit=await getAudit(a.cookie); assert(audit.status===200,'audit GET'); assert(audit.body.events.length===1&&audit.body.events[0].action==='session.login','login recorded'); assert(audit.body.events[0].actorEmail===undefined,'no email in public audit') // SELECT excludes actor_email
 let anon=await getAudit(''); assert(anon.status===401,'anon 401');
 let bad=await getAudit(a.cookie,'?limit=0'); assert(bad.status===400,'limit zero 400');
 let huge=await getAudit(a.cookie,'?limit=101'); assert(huge.status===400,'limit too high 400');
 let frac=await getAudit(a.cookie,'?limit=1.5'); assert(frac.status===400,'fraction rejected');
 const post=(path,cookie,body)=>fetch(BASE+path,{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
 let wrong=await post('/api/v1/auth/change-password',a.cookie,{currentPassword:'Wrong-Synthetic-Password',newPassword:NEXT}); assert(wrong.status===400,'wrong password rejected');
 let change=await post('/api/v1/auth/change-password',a.cookie,{currentPassword:PASS,newPassword:NEXT}); assert(change.status===200,'change password 200');
 audit=await getAudit(a.cookie); assert(audit.body.events.map(e=>e.action).join(',')==='security.password_changed,session.login','password event newest');
 let out=await fetch(BASE+'/api/v1/auth/logout-all',{method:'POST',headers:{cookie:a.cookie}}); assert(out.status===200,'logout all 200');
 assert((await getAudit(a.cookie)).status===401,'revoked cookie 401');
 let b=await login(NEXT); assert(b.status===200,'new password login');
 audit=await getAudit(b.cookie); assert(audit.body.events[0].action==='session.login'&&audit.body.events.length===4,'new login event');
 let c=await fetch(BASE+'/api/v1/auth/sessions',{headers:{cookie:b.cookie}}).then(r=>r.json()); const current=c.sessions.find(s=>s.current); let revoke=await fetch(BASE+'/api/v1/auth/sessions/revoke',{method:'POST',headers:{cookie:b.cookie,'content-type':'application/json'},body:JSON.stringify({sessionId:current.id})}); assert(revoke.status===200,'revoke current'); audit=await getAudit(b.cookie); assert(audit.status===401,'self-revoked session denied');
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL}); const raw=await pool.query('SELECT actor_user_id,actor_email,actor_role,action,metadata,request_id FROM audit_events'); assert(raw.rows.length===5,'exactly five audit events');
 const serialized=JSON.stringify(raw.rows); assert(!serialized.includes(PASS)&&!serialized.includes(NEXT)&&!serialized.includes(b.cookie.split('=')[1]||'__never__'),'secrets absent'); assert(raw.rows.every(r=>r.actor_user_id&&r.actor_email===EMAIL&&r.actor_role==='teacher'&&r.request_id),'actor snapshot and request id');
 let deniedUpdate=false,deniedDelete=false; try{await pool.query("UPDATE audit_events SET action='tampered'")}catch(e){deniedUpdate=e.code==='55000'} try{await pool.query('DELETE FROM audit_events')}catch(e){deniedDelete=e.code==='55000'} assert(deniedUpdate&&deniedDelete,'append-only DB'); await pool.end();
 const report={passed:true,checks,events:5,appendOnly:true,secretLeak:false,limitValidation:true}; fs.writeFileSync('docs/rewrite/checks/stage27-audit-report.json',JSON.stringify(report,null,2)); console.log(`STAGE27 AUDIT API PASSED checks=${checks} events=${raw.rows.length} appendOnly=true secretsLogged=false`);
}catch(e){console.error('STAGE27 AUDIT FAILED',e.message);process.exitCode=1}
