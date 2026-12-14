const http = require('http');
const fs = require('fs');
const path = require('path');
const { randomUUID, createHash } = require('crypto');
const { protectedPath, requireAdmin, intakeFields } = require('./lead-security');
const { createNotifier } = require('./lead-notifications');
const { createMailGateway } = require('./work-mail');
const { Pool } = require('pg');
const { enrichCompany, isValidInn } = require('./company-intel');
const { enrichMarket, getMarketCapabilities, fetchMarketRegions } = require('./market-intel');
const { createResearchJobs, ResearchError } = require('./research-jobs');
const { createTrafficAnalytics } = require('./traffic-analytics');
const { createSourceAnalytics, cleanAttribution } = require('./source-analytics');
const { loadContent, buildPublicSnapshot } = require('./demand-engine');
const { renderPage, sitemapPaths, approvedArticles } = require('./site-pages');

const publicDir = path.join(__dirname, 'public');
const dataDir = path.join(__dirname, 'data');
const leadsFile = path.join(dataDir, 'leads.json');
const port = process.env.PORT || 10000;
const siteOrigin = 'https://bx-ray.com';
const editorial = loadContent(__dirname);

const { serveDemo } = require('./bx-demo-http');
const mime = {
  '.mjs':'application/javascript; charset=utf-8',
  '.html':'text/html; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.js':'application/javascript; charset=utf-8',
  '.json':'application/json; charset=utf-8',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg',
  '.webp':'image/webp',
  '.woff2':'font/woff2',
  '.txt':'text/plain; charset=utf-8'
};

fs.mkdirSync(dataDir,{recursive:true});
if(!fs.existsSync(leadsFile)) fs.writeFileSync(leadsFile,'[]\n','utf8');

const pool = process.env.DATABASE_URL ? new Pool({
  connectionString:process.env.DATABASE_URL,
  max:5,
  connectionTimeoutMillis:5000,
  idleTimeoutMillis:10000
}) : null;
let databaseReady=false;
const notifier=createNotifier(pool);
const workMail=createMailGateway(pool);
const researchJobs=createResearchJobs({enrichCompany,enrichMarket,isValidInn});
const toolsAnalytics=require('./tool-analytics').createToolAnalytics(pool);
const traffic=createTrafficAnalytics(pool,{allowedPaths:[...editorial.articles.map(a=>'/intelligence/'+a.slug),'/privacy','/solutions/cash-flow','/solutions/cost-reduction','/solutions/profit-growth']});
traffic.init().catch(()=>console.error('Analytics storage not ready'));
const sourceAnalytics=createSourceAnalytics(pool);
sourceAnalytics.init().catch(()=>console.error('Source analytics storage not ready'));
const trafficBudgets=new Map();
let trafficGlobal={minute:0,count:0};
const notificationTimer=setInterval(()=>{ if(databaseReady) notifier.drain(); },30000);
notificationTimer.unref();

async function initDb(){
  if(!pool) return false;
  try{
    await pool.query('CREATE TABLE IF NOT EXISTS bx_leads (id TEXT PRIMARY KEY, company TEXT NOT NULL, legal_name TEXT, inn TEXT, demo BOOLEAN NOT NULL DEFAULT FALSE, demo_key TEXT, stage TEXT, qualification TEXT, lead_score INTEGER, payload JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
    await pool.query('CREATE INDEX IF NOT EXISTS bx_leads_inn_idx ON bx_leads (inn)');
    databaseReady=true;
    console.log('PostgreSQL lead storage connected');
    const check=await pool.query('SELECT COUNT(*)::int AS count FROM bx_leads');
    console.log('PostgreSQL lead count:',check.rows[0].count);
    return true;
  }catch(e){
    databaseReady=false;
    console.error('PostgreSQL unavailable:',e.message);
    return false;
  }
}
function readFallback(){
  try{
    const x=JSON.parse(fs.readFileSync(leadsFile,'utf8')||'[]');
    return Array.isArray(x)?x:[];
  }catch(e){ return []; }
}
function writeFallback(rows){ fs.writeFileSync(leadsFile,JSON.stringify(rows,null,2)+'\n','utf8'); }
async function loadLeads(){
  if(databaseReady){
    try{
      const r=await pool.query('SELECT payload FROM bx_leads ORDER BY updated_at DESC');
      return r.rows.map(x=>x.payload);
    }catch(e){ console.error('DB read failed:',e.message); }
  }
  return readFallback();
}
async function saveRows(rows){
  if(databaseReady){
    const c=await pool.connect();
    try{
      await c.query('BEGIN');
      for(const lead of rows){
        const sql='INSERT INTO bx_leads (id,company,legal_name,inn,demo,demo_key,stage,qualification,lead_score,payload,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12) ON CONFLICT (id) DO UPDATE SET company=EXCLUDED.company, legal_name=EXCLUDED.legal_name, inn=EXCLUDED.inn, demo=EXCLUDED.demo, demo_key=EXCLUDED.demo_key, stage=EXCLUDED.stage, qualification=EXCLUDED.qualification, lead_score=EXCLUDED.lead_score, payload=EXCLUDED.payload, updated_at=EXCLUDED.updated_at';
        await c.query(sql,[
          lead.id,lead.company,lead.legalName||'',lead.inn||'',!!lead.demo,lead.demoKey||null,
          lead.stage||'',lead.qualification||'',Number(lead.leadScore||0),JSON.stringify(lead),
          lead.createdAt||new Date().toISOString(),lead.updatedAt||new Date().toISOString()
        ]);
      }
      await c.query('COMMIT');
      return 'PostgreSQL';
    }catch(e){
      await c.query('ROLLBACK');
      console.error('DB write failed:',e.message);
    }finally{ c.release(); }
  }
  writeFallback(rows);
  return 'резервное хранилище';
}

function json(res,status,payload){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(payload));
}
function readBody(req){
  return new Promise((resolve,reject)=>{
    let body='';
    req.on('data',c=>{
      body+=c;
      if(body.length>300000){ reject(new Error('payload too large')); req.destroy(); }
    });
    req.on('end',()=>{ try{ resolve(body?JSON.parse(body):{}); }catch(e){ reject(e); } });
    req.on('error',reject);
  });
}
function event(type,title,detail){ return {type,title,detail,at:new Date().toISOString()}; }

function sameOrigin(req){
  if(!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; }
  catch(e) { return false; }
}
function requireJson(req,res){
  if(!sameOrigin(req)) { json(res,403,{ok:false,error:'Отправьте запрос со страницы BX.'}); return false; }
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||'')) {
    json(res,415,{ok:false,error:'Отправьте запрос через форму сайта.'}); return false;
  }
  return true;
}
function allowTrafficEvent(req){
  const minute=Math.floor(Date.now()/60000), key=researchJobs.clientKey(req);
  if(trafficGlobal.minute!==minute){trafficGlobal={minute,count:0};trafficBudgets.clear();}
  const count=trafficBudgets.get(key)||0;
  if(count>=120 || trafficGlobal.count>=3000) return false;
  trafficBudgets.set(key,count+1);trafficGlobal.count++;
  return true;
}

const questionSchema=[
  {key:'finance_visibility',domain:'Финансы',weight:1.2},
  {key:'profitability',domain:'Финансы',weight:1.1},
  {key:'cash_gaps',domain:'Денежный поток',weight:1.4},
  {key:'receivables',domain:'Денежный поток',weight:1.2},
  {key:'inventory',domain:'Денежный поток',weight:1.1},
  {key:'sales_visibility',domain:'Продажи',weight:1.1},
  {key:'discount_control',domain:'Продажи',weight:1.3},
  {key:'conversion',domain:'Продажи',weight:1.0},
  {key:'operations',domain:'Операции',weight:1.0},
  {key:'owner_dependency',domain:'Управление',weight:1.4},
  {key:'management_kpi',domain:'Управление',weight:1.0},
  {key:'initiative_tracking',domain:'Управление',weight:1.1},
  {key:'market_visibility',domain:'Рынок и риски',weight:.9},
  {key:'risk_control',domain:'Рынок и риски',weight:1}
];
const aluminstarDemoAnswers={
  finance_visibility:2,profitability:1,cash_gaps:1,receivables:1,inventory:1,sales_visibility:2,
  discount_control:1,conversion:2,operations:2,owner_dependency:1,management_kpi:2,initiative_tracking:1,
  market_visibility:2,risk_control:2
};
function healthLabel(score){
  if(score>=72) return {label:'устойчиво',cls:'good'};
  if(score>=52) return {label:'требует внимания',cls:'warn'};
  return {label:'риск',cls:'bad'};
}
function analyzeDiagnostic(answers){
  const domains={}; let answeredWeight=0,totalWeight=0;
  for(const q of questionSchema){
    totalWeight+=q.weight;
    if(Number.isFinite(answers[q.key])){
      const v=Math.max(0,Math.min(3,Number(answers[q.key])));
      if(!domains[q.domain]) domains[q.domain]={sum:0,weight:0};
      domains[q.domain].sum+=(v/3)*100*q.weight;
      domains[q.domain].weight+=q.weight;
      answeredWeight+=q.weight;
    }
  }
  const domainResults=Object.entries(domains).map(([name,v])=>{
    const score=Math.round(v.sum/v.weight);
    return {name,score,...healthLabel(score)};
  }).sort((a,b)=>a.score-b.score);
  const texts={
    'Денежный поток':'Деньги могут застревать в запасах, оплатах клиентов или финансировании роста.',
    'Продажи':'Есть признаки потерь в коммерческой системе.',
    'Управление':'Часть решений может слишком сильно зависеть от собственника.',
    'Финансы':'Нужно повысить прозрачность прибыльности и управленческой картины.',
    'Операции':'Нужно проверить ограничения процессов и стоимость выполнения.',
    'Рынок и риски':'Недостаточно ясна внешняя картина.'
  };
  const actions={
    'Денежный поток':'Проверить запасы, сроки оплаты клиентов и движение денег.',
    'Продажи':'Разобрать скидки, этапы воронки и причины потери сделок.',
    'Управление':'Определить, какие решения можно передать команде.',
    'Финансы':'Собрать прибыльность по направлениям и единый управленческий отчёт.',
    'Операции':'Проверить узкие места процессов.',
    'Рынок и риски':'Дополнить внутреннюю картину внешними данными.'
  };
  const findings=domainResults.slice(0,3).map((d,i)=>({rank:i+1,area:d.name,state:d.label,stateClass:d.cls,finding:texts[d.name],action:actions[d.name]}));
  return {
    engineVersion:'BX Diagnostic Engine v1',
    confidence:'средняя',
    confidenceScore:Math.round(48+(totalWeight?answeredWeight/totalWeight:0)*40),
    contradictions:[],
    coverage:Math.round((totalWeight?answeredWeight/totalWeight:0)*100),
    domains:domainResults,
    findings,
    urgency:60,
    nextStep:'Запросить первичные данные и провести полную диагностику по приоритетным зонам.'
  };
}

function scoreLead(research,fit=70){
  let score=50;
  if(research && research.profile && research.profile.status==='Действующая') score+=15;
  if(research && (research.confidence==='высокая'||research.confidence==='выше средней')) score+=10;
  if(research && Array.isArray(research.signals) && research.signals.some(x=>x.tone==='bad')) score+=10;
  if(research && research.profile && research.profile.status==='Недействующая') score=20;
  score+=Math.round((fit-70)*.2);
  return Math.max(0,Math.min(100,score));
}

async function api(req,res,urlPath){
  if(urlPath==='/api/intelligence' && req.method==='GET'){
    const articles=approvedArticles(editorial.articles);
    const slug=new URL(req.url,'http://localhost').searchParams.get('slug');
    if(slug){const article=articles.find(a=>a.slug===slug);return json(res,article?200:404,article?{ok:true,article}:{ok:false,error:'Материал не найден.'});}
    return json(res,200,{ok:true,articles:articles.map(({sections,sources,limitations,...card})=>card)});
  }
  if(urlPath==='/api/demand-radar' && req.method==='GET'){
    let automation = null;
    try { automation = JSON.parse(fs.readFileSync(path.join(__dirname,'content','automation.json'),'utf8')); } catch (_) {}
    return json(res,200,{ok:true,report:buildPublicSnapshot(editorial.snapshot),automation,articleCount:editorial.articles.length,validationErrors:editorial.errors});
  }
  if(urlPath==='/api/market-capabilities' && req.method==='GET'){
    return json(res,200,{ok:true,capabilities:getMarketCapabilities()});
  }
  if(urlPath==='/api/market-regions' && req.method==='GET'){
    try { return json(res,200,{ok:true,catalog:await fetchMarketRegions()}); }
    catch(e) { return json(res,503,{ok:false,error:'Каталог регионов временно недоступен.'}); }
  }
  if(urlPath==='/api/research-jobs' && req.method==='POST'){
    if(!requireJson(req,res)) return;
    try{
      const body=await readBody(req);
      const job=researchJobs.submit(body,researchJobs.clientKey(req));
      return json(res,202,{ok:true,job});
    }catch(e){ return json(res,e.status||400,{ok:false,error:e instanceof ResearchError?e.message:'Проверьте параметры исследования.'}); }
  }
  if(urlPath.startsWith('/api/research-jobs/') && req.method==='GET'){
    const job=researchJobs.poll(urlPath.slice('/api/research-jobs/'.length));
    if(!job) return json(res,404,{ok:false,error:'Исследование истекло или сервер был обновлён. Запустите проверку снова.'});
    return json(res,200,{ok:true,job});
  }
  if(urlPath==='/api/analytics/tool-event' && req.method==='POST'){
    if(!requireJson(req,res)) return;
    if(!allowTrafficEvent(req)) return json(res,429,{ok:false});
    try{
      const body=await readBody(req);
      if(body.is_test!==true && /bot|spider|crawler|headless|uptime|healthcheck/i.test(req.headers['user-agent']||'')) return json(res,202,{ok:true});
      const result=await toolsAnalytics.record(body);
      if(result.ok && body.is_test===true) console.log('BX tool test',body.tool,body.action);
      return json(res,result.status,{ok:result.ok});
    }catch(_){return json(res,400,{ok:false});}
  }
  if(urlPath==='/api/analytics/event' && req.method==='POST'){
    if(!requireJson(req,res)) return;
    if(!allowTrafficEvent(req)) return json(res,429,{ok:false,error:'Слишком много событий.'});
    try{
      const body=await readBody(req);
      // Low-cost aggregates only. Known automation is excluded; this does not
      // imply that every remaining browser event is a unique human.
      if(/bot|spider|crawler|headless|uptime|healthcheck/i.test(req.headers['user-agent']||'')) return json(res,202,{ok:true,status:'ignored'});
      const result=await traffic.record(body);
      if(result.ok && !result.duplicate) await sourceAnalytics.record(body);
      return json(res,result.ok?202:400,result);
    }catch(e){ return json(res,400,{ok:false,error:'Некорректное событие.'}); }
  }
  if(urlPath==='/api/analytics' && req.method==='GET'){
    try{
      const u=new URL(req.url,'http://localhost');
      const report=await traffic.report({days:Math.min(90,Math.max(1,Number(u.searchParams.get('days'))||7)),includeTests:u.searchParams.get('includeTests')==='1'||u.searchParams.get('tests')==='1'});
      report.sources=await sourceAnalytics.report({days:Number(u.searchParams.get('days'))||7,includeTests:u.searchParams.get('includeTests')==='1'||u.searchParams.get('tests')==='1'});
      report.tools=await toolsAnalytics.report({days:report.period?.days||7,includeTests:report.includeTests===true});
      return json(res,200,{ok:true,report});
    }catch(e){ return json(res,503,{ok:false,error:'Аналитика временно недоступна.'}); }
  }
  if(urlPath==='/api/diagnostic' && req.method==='POST'){
    try{
      const body=await readBody(req);
      const answers=body.profile==='aluminstar-demo'?aluminstarDemoAnswers:(body.answers||{});
      return json(res,200,{ok:true,sessionId:'DX-'+Date.now().toString(36).toUpperCase(),result:analyzeDiagnostic(answers)});
    }catch(e){ return json(res,400,{ok:false,error:'Не удалось обработать ответы.'}); }
  }

  if(urlPath==='/api/company-research' && (req.method==='POST'||req.method==='GET')){
    try{
      if(req.method==='POST' && !requireJson(req,res)) return;
      const body=req.method==='POST'?await readBody(req):{};
      const u=new URL(req.url,'http://localhost');
      const inn=body.inn||u.searchParams.get('inn')||'';
      const job=researchJobs.submit({kind:'company',inn},researchJobs.clientKey(req));
      const {research}=await researchJobs.waitFor(job.id);
      return json(res,200,{ok:true,research});
    }catch(e){
      return json(res,e.status||400,{ok:false,error:e instanceof ResearchError?e.message:'Не удалось выполнить автоматический анализ компании.'});
    }
  }

  if(urlPath==='/api/leads' && req.method==='GET'){
    try {
      if(!pool || (!databaseReady && !await initDb())) throw new Error('database unavailable');
      const result=await pool.query('SELECT payload FROM bx_leads ORDER BY updated_at DESC');
      return json(res,200,{ok:true,storage:'PostgreSQL',leads:result.rows.map(row=>row.payload)});
    } catch(e) {
      return json(res,503,{ok:false,error:'База временно недоступна. Обновите страницу позднее.'});
    }
  }

  if(urlPath==='/api/leads' && req.method==='POST'){
    if(!requireJson(req,res)) return;
    let body, fields;
    try {
      body=await readBody(req);
      fields=intakeFields(body);
    } catch(e) { return json(res,400,{ok:false,error:e.message==='payload too large'?'Слишком большой запрос.':e.message}); }
    const inn=String(body.inn||'').trim();
    if(inn && !isValidInn(inn)) return json(res,400,{ok:false,error:'Проверьте ИНН или оставьте поле пустым.'});
    if(!pool || (!databaseReady && !await initDb())) return json(res,503,{ok:false,error:'Приём обращений временно недоступен. Попробуйте позднее.'});
    try {
      // Each submission is a separate request. An INN is public and cannot identify a person.
      // Never accept a caller-supplied research report, score or internal history.
      const now=new Date().toISOString();
      const submissionKey=typeof body.submissionKey==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.submissionKey)?body.submissionKey.toLowerCase():randomUUID();
      const sourceTool=toolsAnalytics.toolFor(body);
      const submissionHash=createHash('sha256').update(JSON.stringify({inn,...fields,toolId:sourceTool?.id})).digest('hex');
      const linkedReport=inn?researchJobs.getForLead(body.reportId,inn):null;
      const lead={
        id:'BX-'+submissionKey, ...fields, inn, submissionHash,
        ...(sourceTool?{toolId:sourceTool.id,toolName:sourceTool.name}:{}),
        company:fields.company||(inn?'Компания '+inn:'Обращение собственника'), legalName:'',
        source:'Форма сайта BX', sourceType:'Сайт', demo:false,
        attribution:cleanAttribution(body.attribution),
        consent:{purpose:'Ответ на обращение и предварительное обсуждение задачи',version:'2026-12-03',acceptedAt:now},
        stage:'Новая заявка', qualification:'Требует проверки', leadScore:0,
        createdAt:now, updatedAt:now, research:linkedReport?.research||null,
        marketResearch:linkedReport?.market||null,
        reportContext:linkedReport?{id:linkedReport.id,createdAt:linkedReport.createdAt,...linkedReport.context}:null,
        notification:{state:'pending',queuedAt:now},
        events:[event('intake','Получено обращение','Контакт и вопрос сохранены.')]
      };
      const inserted=await toolsAnalytics.saveLead('INSERT INTO bx_leads (id,company,legal_name,inn,demo,stage,qualification,lead_score,payload,created_at,updated_at) VALUES ($1,$2,$3,$4,FALSE,$5,$6,$7,$8::jsonb,$9,$9) ON CONFLICT (id) DO NOTHING RETURNING id',[
        lead.id,lead.company,'',inn,lead.stage,lead.qualification,0,JSON.stringify(lead),now
      ],body,now);
      if(!inserted.rows.length){
        const previous=await pool.query("SELECT payload->>'submissionHash' AS hash FROM bx_leads WHERE id=$1",[lead.id]);
        if(previous.rows[0]?.hash!==submissionHash) return json(res,409,{ok:false,error:'Обновите страницу и повторите отправку.'});
        return json(res,200,{ok:true,requestId:lead.id});
      }
      // Public callers receive only the receipt for their own submission.
      json(res,201,{ok:true,requestId:lead.id});
      traffic.record({event:'lead_created',path:'/contact',is_test:body.is_test===true,token:lead.id},{trusted:true}).catch(()=>{});
      sourceAnalytics.record({event:'lead_created',path:'/contact',is_test:body.is_test===true,attribution:lead.attribution}).catch(()=>{});
      notifier.drain();
      // Saving the contact succeeds even when the public research budget is
      // exhausted. Background enrichment shares the same bounded queue.
      if(inn) Promise.resolve().then(()=>researchJobs.submit({kind:'company',inn},researchJobs.clientKey(req)))
      .then(job=>researchJobs.waitFor(job.id)).then(async ({research})=>{
        await pool.query("UPDATE bx_leads SET payload=jsonb_set(payload,'{research}',$2::jsonb), updated_at=NOW() WHERE id=$1",[lead.id,JSON.stringify(research)]);
      }).catch(()=>console.error('Lead research deferred'));
      return;
    } catch(e) {
      console.error('Lead intake unavailable');
      return json(res,503,{ok:false,error:'Не удалось сохранить обращение. Повторите отправку позднее.'});
    }
  }

  return false;
}

initDb();
toolsAnalytics.report({days:1}).then(check=>{
  if(check.status==='available') console.log('BX tool analytics ready',check.rows.length);
  else console.error('BX tool analytics storage not ready');
}).catch(()=>console.error('BX tool analytics storage not ready'));
if(pool)setInterval(()=>toolsAnalytics.prune().catch(()=>{}),3600000).unref();

http.createServer(async (req,res)=>{
  try {
  let decoded;
  try { decoded=decodeURIComponent((req.url||'/').split('?')[0]); }
  catch(e) { return json(res,400,{ok:false,error:'Некорректный адрес.'}); }
  if(decoded.includes('\\') || decoded.includes('\0')) return json(res,400,{ok:false,error:'Некорректный адрес.'});
  const urlPath=path.posix.normalize('/'+decoded).replace(/\/+$/, '') || '/';
  if(urlPath==='/api/work-mail') return await workMail(req,res);
  if(protectedPath(urlPath,req.method) && !requireAdmin(req,res)) return;
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','same-origin');
  if(protectedPath(urlPath,req.method)) res.setHeader('X-Robots-Tag','noindex, nofollow');
  if(urlPath==='/health') return json(res,200,{ok:true,service:'business-xray',version:'v4.3-organic-radar',storage:databaseReady?'PostgreSQL':'fallback'});
  if(urlPath.startsWith('/api/')){
    const handled=await api(req,res,urlPath);
    if(handled!==false) return;
    return json(res,404,{ok:false,error:'Маршрут не найден.'});
  }
  if(urlPath==='/radar'){
    res.writeHead(302,{'Location':'/radar.html','Cache-Control':'no-store'});return res.end();
  }

  const isPublicRead = (req.method==='GET'||req.method==='HEAD') && !protectedPath(urlPath,req.method);
  const hostname=String(req.headers.host||'').split(':')[0].toLowerCase();
  if(isPublicRead && (hostname==='business-xray-staging-2.onrender.com'||hostname==='www.bx-ray.com')){
    res.writeHead(308,{'Location':siteOrigin+(req.url||'/'),'Cache-Control':'public, max-age=3600'});return res.end();
  }
  if(isPublicRead && (urlPath==='/index.html'||urlPath==='/solutions/xray'||(decoded.length>1&&/\/$/.test(decoded)))){
    const suffix=(req.url||'').includes('?')?'?'+(req.url||'').split('?').slice(1).join('?'):'';
    res.writeHead(308,{'Location':(urlPath==='/index.html'?'/':urlPath==='/solutions/xray'?'/xray':urlPath)+suffix});return res.end();
  }
  if(serveDemo(req,res,urlPath))return;
  if(urlPath==='/robots.txt'){
    res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'public, max-age=300'});
    return res.end('User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /leads\nDisallow: /analytics\nDisallow: /radar\nDisallow: /crm-demo\nDisallow: /demo/\nDisallow: /portal-demo\nSitemap: '+siteOrigin+'/sitemap.xml\n');
  }
  const xml=s=>String(s||'').replace(/[<>&\"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','\"':'&quot;',"'":'&apos;'}[c]));
  if(urlPath==='/sitemap.xml'){
    const paths=[...sitemapPaths(editorial.articles).filter(p=>(typeof p==='string'?p:p.path)!=='/solutions/xray'),'/company-check.html'];
    res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, max-age=300'});
    return res.end('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+paths.map(item=>{
      const p=typeof item==='string'?item:item.path;
      const article=editorial.articles.find(a=>'/intelligence/'+a.slug===p);
      return '<url><loc>'+xml(siteOrigin+p)+'</loc>'+(article?'<lastmod>'+xml(article.updatedAt||article.publishedAt)+'</lastmod>':'')+'</url>';
    }).join('')+'</urlset>');
  }
  if(urlPath==='/feed.xml'){
    res.writeHead(200,{'Content-Type':'application/rss+xml; charset=utf-8','Cache-Control':'public, max-age=300'});
    return res.end('<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>BX — разборы и новости бизнеса</title><link>'+siteOrigin+'/intelligence</link><description>Прибыль, расходы, денежный поток и решения собственника. Источники и ограничения — в каждом материале.</description><language>ru</language>'+editorial.articles.map(a=>'<item><title>'+xml(a.title)+'</title><link>'+xml(siteOrigin+'/intelligence/'+a.slug)+'</link><guid isPermaLink="true">'+xml(siteOrigin+'/intelligence/'+a.slug)+'</guid><description>'+xml(a.summary)+'</description><pubDate>'+new Date(a.publishedAt).toUTCString()+'</pubDate></item>').join('')+'</channel></rss>');
  }

  const requested=path.resolve(publicDir,'.'+urlPath);
  const relative=path.relative(publicDir,requested);
  const safe=relative!=='' && !relative.startsWith('..') && !path.isAbsolute(relative);
  if(safe&&fs.existsSync(requested)&&fs.statSync(requested).isFile()){
    const ext=path.extname(requested).toLowerCase();
    res.writeHead(200,{'Content-Type':mime[ext]||'application/octet-stream','Cache-Control':ext==='.html'?'no-store':'public, max-age=120'});
    return fs.createReadStream(requested).pipe(res);
  }
  const page=renderPage(urlPath,{articles:editorial.articles,siteOrigin});
  if(page){
    if(page.status===404) res.setHeader('X-Robots-Tag','noindex');
    res.writeHead(page.status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
    return res.end(req.method==='HEAD'?'':page.html);
  }
  if(protectedPath(urlPath,req.method)||urlPath==='/portal-demo'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex,nofollow'});
    return fs.createReadStream(path.join(publicDir,'index.html')).pipe(res);
  }
  res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex'});
  res.end('Страница не найдена.');
  } catch(e) {
    if(!res.headersSent) return json(res,500,{ok:false,error:'Запрос временно недоступен.'});
    res.end();
  }
}).listen(port,'0.0.0.0',()=>console.log('Business X-Ray v4.3 listening on',port));

