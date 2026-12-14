'use strict';
const {createHash,randomUUID}=require('node:crypto');
const catalog=require('./public/bx-instruments');
const {moscowDay}=require('./traffic-analytics');
const byId=new Map(catalog.map(t=>[t.id,t]));
const events=new Set(['open','guide','report','guide90','report90','trial']);
const visitorRE=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const valid=v=>typeof v==='string'&&visitorRE.test(v);
const key=v=>createHash('sha256').update('BX/tool/v1/'+v.toLowerCase()).digest('hex');
const metrics=['visitors','viewers','trials','applicants','requests','guide','report','guide90','report90','both','converted'];
function counts(row={}){
  return Object.fromEntries(metrics.map(k=>[k,Number(row[k])||0]));
}
// Group by the browser across the full period first. Summing daily unique counts
// would count a returning visitor multiple times. The all-tools row deduplicates across tools.
const REPORT=`WITH users AS (
 SELECT tool, visitor,
 bool_or(action <> 'lead') AS visited,
 bool_or(action IN ('guide','guide90')) AS g,
 bool_or(action IN ('report','report90')) AS r,
 bool_or(action='guide90') AS g90, bool_or(action='report90') AS r90,
 bool_or(action='trial') AS tried, bool_or(action='lead') AS applied,
 sum(CASE WHEN action='lead' THEN qty ELSE 0 END) AS submitted
 FROM bx_tool_activity
 WHERE day >= $1::date AND day <= $2::date AND ($3::boolean OR NOT is_test)
 GROUP BY GROUPING SETS ((tool,visitor),(visitor))
)
SELECT tool, count(*) FILTER(WHERE visited) AS visitors, count(*) FILTER(WHERE g OR r) AS viewers,
 count(*) FILTER(WHERE tried) AS trials, count(*) FILTER(WHERE applied) AS applicants,
 sum(submitted) AS requests, count(*) FILTER(WHERE g) AS guide, count(*) FILTER(WHERE r) AS report,
 count(*) FILTER(WHERE g90) AS guide90,count(*) FILTER(WHERE r90) AS report90,
 count(*) FILTER(WHERE g AND r) AS both,count(*) FILTER(WHERE visited AND applied) AS converted
FROM users GROUP BY tool`;
function createToolAnalytics(pool,{now=()=>new Date()}={}){
 let since=null,connecting=null,lastPurge='',dropped=0;
 const today=()=>moscowDay(now());
 async function prune(){
   const day=today();
   if(lastPurge===day)return;
   await pool.query('DELETE FROM bx_tool_activity WHERE day < $1::date - 89',[day]);
   lastPurge=day;
 }
 async function init(){
   if(since)return true;
   if(!pool)return false;
   if(!connecting)connecting=(async()=>{
     try{
       await pool.query(`CREATE TABLE IF NOT EXISTS bx_tool_activity (
        day date NOT NULL, tool text NOT NULL, visitor text NOT NULL, action text NOT NULL,
        is_test boolean NOT NULL, qty integer NOT NULL DEFAULT 1,
        PRIMARY KEY(day,tool,visitor,action,is_test))`);
       await pool.query('CREATE TABLE IF NOT EXISTS bx_tool_meta (key text PRIMARY KEY, started timestamptz NOT NULL DEFAULT NOW())');
       await pool.query("INSERT INTO bx_tool_meta(key) VALUES ('start') ON CONFLICT DO NOTHING");
       const r=await pool.query("SELECT started FROM bx_tool_meta WHERE key='start'");
       await prune();
       since=new Date(r.rows[0].started).toISOString();
       return true;
     }catch(_){return false}
     finally{connecting=null}
   })();
   return connecting;
 }
 async function record(b){
   if(!b||!events.has(b.action)||!byId.has(b.tool)||typeof b.is_test!=='boolean'||!valid(b.visitor))return {ok:false,status:400};
   if(!await init()){dropped++;return {ok:false,status:503}}
   try{
     if(lastPurge!==today())await prune();
     await pool.query('INSERT INTO bx_tool_activity(day,tool,visitor,action,is_test) VALUES($1::date,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[today(),b.tool,key(b.visitor),b.action,b.is_test]);
     return {ok:true,status:202};
   }catch(_){dropped++;since=null;return {ok:false,status:503}}
 }
 function toolFor(body){
   return byId.get(body?.toolId)||null;
 }
 // Only a new, accepted request produces the lead action. Both operations are
 // one statement. A broken analytics store never blocks the normal intake path.
 async function saveLead(sql,params,body,nowISO){
   const tool=toolFor(body);
   if(!tool)return pool.query(sql,params);
   if(await init()){
     try{
       return await pool.query(`WITH accepted AS (${sql}),
        counted AS (
          INSERT INTO bx_tool_activity(day,tool,visitor,action,is_test)
          SELECT $10::date,$11::text,$12::text,'lead',$13::boolean FROM accepted
          ON CONFLICT(day,tool,visitor,action,is_test) DO UPDATE SET qty=bx_tool_activity.qty+1
        ) SELECT id FROM accepted`,[...params,moscowDay(nowISO),tool.id,key(valid(body.toolVisitor)?body.toolVisitor:randomUUID()),body.is_test===true]);
     }catch(_){since=null}
   }
   dropped++;
   console.error('BX tool statistics unavailable for intake');
   return pool.query(sql,params);
 }
 async function report({days=7,includeTests=false}={}){
   const failed={status:'unavailable'};
   if(!await init())return failed;
   try{
     await prune();
     days=Number.isInteger(+days)?Math.max(1,Math.min(90,+days)):7;
     const end=today(),from=new Date(Date.parse(end+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10);
     const {rows}=await pool.query(REPORT,[from,end,includeTests===true]);
     const indexed=new Map(rows.map(row=>[row.tool,counts(row)]));
     return {status:'available',measuredSince:since,from,through:end,includeTests:includeTests===true,dropped,
       totals:indexed.get(null)||counts(),rows:catalog.map(t=>({...t,...(indexed.get(t.id)||counts())}))};
   }catch(_){since=null;return failed}
 }
 return {init,record,report,saveLead,toolFor,prune};
}
module.exports={createToolAnalytics};
