import type { IncomingMessage, ServerResponse } from "node:http";
import type pg from "pg";
import { z } from "zod";
import type { AuthUser } from "../auth/authorization.js";
import { HttpError } from "../http/httpError.js";
import { readJson, sendJson } from "../http/json.js";
import * as svc from "../courses/service.js";
const uuid=z.string().uuid();
const kind=z.enum(["lesson","practice","checkpoint","boss"]);
const tier=z.object({low:z.number().int().nonnegative(),standard:z.number().int().nonnegative(),high:z.number().int().nonnegative()}).strict();
const reward=z.object({lesson:tier,homework:tier,boss:tier,xp:z.object({lesson:tier,homework:tier,boss:tier}).strict()}).strict();
const courseCreate=z.object({title:z.string().trim().min(1).max(200),description:z.string().max(4000).optional(),isActive:z.boolean().optional(),rewardConfig:reward.optional()}).strict();
const coursePatch=z.object({title:z.string().trim().min(1).max(200).optional(),description:z.string().max(4000).optional(),isActive:z.boolean().optional(),rewardConfig:reward.optional(),expectedRevision:z.number().int().positive()}).strict();
const boss=z.object({attemptsAllowed:z.number().int().positive().nullable().optional(),reward:tier,xp:tier,topics:z.array(z.string()).optional(),requirements:z.array(z.string()).optional(),preparation:z.array(z.string()).optional()}).strict();
const nodeCreate=z.object({title:z.string().trim().min(1).max(200),description:z.string().max(4000).optional(),kind,position:z.number().int().positive(),prerequisiteNodeIds:z.array(uuid).max(100).optional(),requiredLevel:z.number().int().positive().max(1000).optional(),bossConfig:boss.optional()}).strict();
const nodePatch=nodeCreate.partial().extend({expectedRevision:z.number().int().positive()}).strict();
function keyOf(req:IncomingMessage):string|null { const raw=req.headers["x-idempotency-key"]; if(raw===undefined) return null; const k=typeof raw==="string"?raw:raw[0]??""; if(!k.trim()||k.length>128||!/^[\x20-\x7E]+$/.test(k)) throw new HttpError(400,"VALIDATION_ERROR","x-idempotency-key: до 128 ASCII-символов"); return k; }
function parse<T>(s:z.ZodType<T>,v:unknown):T{ const r=s.safeParse(v); if(!r.success) throw new HttpError(400,"VALIDATION_ERROR",r.error.issues.map(i=>`${i.path.join(".")}: ${i.message}`).join("; ")); return r.data; }
async function studentProfile(pool:pg.Pool,userId:string){ const r=await pool.query<{id:string}>("SELECT p.id FROM student_profiles p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1",[userId]); if(!r.rows[0]) throw new HttpError(404,"NOT_FOUND","Профиль ученика не найден"); return r.rows[0].id; }
/** /api/v1/courses — преподаватель; /api/v1/me/courses — только свой назначенный курс ученика. */
export async function handleCoursesRequest(request:IncomingMessage,response:ServerResponse,pool:pg.Pool,user:AuthUser|null,requestId:string):Promise<boolean>{
  const url=new URL(request.url??"/",`http://${request.headers.host??"localhost"}`); const p=url.pathname; const method=request.method??"GET";
  if(!p.startsWith("/api/v1/courses")&&!p.startsWith("/api/v1/me/courses")) return false;
  if(!user) throw new HttpError(401,"UNAUTHENTICATED","Authentication required");
  if(p==="/api/v1/me/courses"||p.startsWith("/api/v1/me/courses/")){
    if(user.role!=="student") throw new HttpError(403,"FORBIDDEN","Student access required"); const sid=await studentProfile(pool,user.id);
    if(p==="/api/v1/me/courses"&&method==="GET"){ sendJson(response,200,await svc.studentCourses(pool,sid),requestId); return true; }
    const m=/^\/api\/v1\/me\/courses\/([^/]+)(?:\/nodes\/([^/]+)\/start)?$/.exec(p);
    if(m&&m[2]){ if(method!=="POST") throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); const r=await svc.startNode(pool,sid,decodeURIComponent(m[1]),decodeURIComponent(m[2]),keyOf(request)); sendJson(response,r.replayed?200:r.status,r.body,requestId); return true; }
    if(m&&m[1]&&method==="GET"){ sendJson(response,200,await svc.studentCourseView(pool,sid,decodeURIComponent(m[1])),requestId); return true; }
    throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed");
  }
  const t=svc.teacherOnly(user);
  if(p==="/api/v1/courses/templates/unity-adventure"&&method==="POST"){ const r=await svc.importUnityAdventureCourse(pool,t.id,keyOf(request)); sendJson(response,r.replayed||r.reused?200:201,{course:r.course,nodes:r.nodes,reused:r.reused,replayed:r.replayed},requestId); return true; }
  if(p==="/api/v1/courses/templates/python-foundations"&&method==="POST"){ const r=await svc.importPythonFoundationsCourse(pool,t.id,keyOf(request)); sendJson(response,r.replayed||r.reused?200:201,{course:r.course,nodes:r.nodes,reused:r.reused,replayed:r.replayed},requestId); return true; }
  if(p==="/api/v1/courses/templates/roblox-studio"&&method==="POST"){ const r=await svc.importRobloxStudioCourse(pool,t.id,keyOf(request)); sendJson(response,r.replayed||r.reused?200:201,{course:r.course,nodes:r.nodes,reused:r.reused,replayed:r.replayed},requestId); return true; }
  if(p==="/api/v1/courses"&&method==="GET"){ sendJson(response,200,{courses:await svc.listCourses(pool,t.id)},requestId); return true; }
  if(p==="/api/v1/courses"&&method==="POST"){ const r=await svc.createCourse(pool,t.id,parse(courseCreate,await readJson(request)),keyOf(request)); sendJson(response,r.replayed?200:201,{course:r.course,replayed:r.replayed},requestId); return true; }
  let m=/^\/api\/v1\/courses\/([^/]+)$/.exec(p); if(m){ const id=decodeURIComponent(m[1]); if(method==="GET"){ sendJson(response,200,await svc.getCourseDetails(pool,t.id,id),requestId); return true; } if(method==="PATCH"){ const r=await svc.updateCourse(pool,t.id,id,parse(coursePatch,await readJson(request)),keyOf(request)); sendJson(response,200,{course:r.course,replayed:r.replayed},requestId); return true; } throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); }
  m=/^\/api\/v1\/courses\/([^/]+)\/nodes$/.exec(p); if(m){ if(method!=="POST") throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); const r=await svc.createNode(pool,t.id,decodeURIComponent(m[1]),parse(nodeCreate,await readJson(request)),keyOf(request)); sendJson(response,r.replayed?200:201,{node:r.node,replayed:r.replayed},requestId); return true; }
  m=/^\/api\/v1\/courses\/([^/]+)\/nodes\/([^/]+)$/.exec(p); if(m){ if(method!=="PATCH") throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); const r=await svc.updateNode(pool,t.id,decodeURIComponent(m[1]),decodeURIComponent(m[2]),parse(nodePatch,await readJson(request)),keyOf(request)); sendJson(response,200,{node:r.node,replayed:r.replayed},requestId); return true; }
  m=/^\/api\/v1\/courses\/([^/]+)\/students$/.exec(p); if(m){ if(method!=="GET") throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); sendJson(response,200,await svc.listAssigned(pool,t.id,decodeURIComponent(m[1])),requestId); return true; }
  m=/^\/api\/v1\/courses\/([^/]+)\/students\/([^/]+)$/.exec(p); if(m){ if(method!=="PUT") throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); const input=parse(z.object({expectedRevision:z.number().int().positive()}).strict(),await readJson(request)); const r=await svc.assignCourse(pool,t.id,decodeURIComponent(m[1]),decodeURIComponent(m[2]),input,keyOf(request)); sendJson(response,200,{assignment:r.assignment,replayed:r.replayed},requestId); return true; }
  m=/^\/api\/v1\/courses\/([^/]+)\/students\/([^/]+)\/progress\/([^/]+)$/.exec(p); if(m){ if(method!=="PUT") throw new HttpError(405,"METHOD_NOT_ALLOWED","Method not allowed"); const input=parse(z.object({status:z.enum(["in_progress","completed","reset"])}).strict(),await readJson(request)); const r=await svc.setTeacherProgress(pool,t.id,decodeURIComponent(m[1]),decodeURIComponent(m[2]),decodeURIComponent(m[3]),input,keyOf(request)); sendJson(response,r.replayed?200:r.status,r.body,requestId); return true; }
  throw new HttpError(404,"NOT_FOUND","Not found");
}
