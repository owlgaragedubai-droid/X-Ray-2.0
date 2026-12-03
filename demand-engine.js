'use strict';

// Editorial records are data, never executable markup. This module deliberately
// does not invent search volumes or silently replace missing values with zero.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const DAY_MS = 86400000;
const KINDS = new Set(['frequency', 'relative_index', 'own_site_impressions', 'search_signals']);
const SOURCE_STATES = new Set(['ready', 'not_connected', 'not_available', 'stale', 'error']);
const HIGH_RISK = new Set(['legal', 'tax', 'medical', 'company_allegations', 'investment_recommendation']);
const REVIEW_CHECKS = ['factsChecked', 'calculationsChecked', 'redTeamChecked', 'sourceLinksChecked', 'duplicateChecked'];
const DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function safeText(value, max = 5000) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function safeUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.') || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.)/i.test(url.hostname)) return null;
    if (/^(\[|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.hostname)) return null;
    if ([...url.searchParams.keys()].some(k => /token|secret|password|api.?key|authorization/i.test(k))) return null;
    return url.href;
  } catch { return null; }
}
function dateTime(value) {
  if (typeof value !== 'string' || !DATE.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  if (value.slice(0,10) !== new Date(Date.parse(value.slice(0,10))).toISOString().slice(0,10)) return null;
  return ms;
}
function day(value) { const ms = dateTime(value); return ms === null ? null : new Date(ms).toISOString().slice(0,10); }
function nowMs(options = {}) { const n = options.now instanceof Date ? options.now.getTime() : Date.parse(options.now || new Date().toISOString()); return Number.isFinite(n) ? n : Date.now(); }
function checkDate(value, label, errors, now, required = true) {
  const ms = dateTime(value);
  if (ms === null) { if (required) errors.push(`${label}: требуется действительная дата ISO`); return null; }
  if (ms > now + 5 * 60000) errors.push(`${label}: дата находится в будущем`);
  return ms;
}
function arrText(value, maxItems=30, maxLength=5000) { return Array.isArray(value) ? value.slice(0,maxItems).map(x=>safeText(x,maxLength)).filter(Boolean) : []; }
function hasSecretField(value, depth=0) {
  if (depth > 12 || !value || typeof value !== 'object') return false;
  return Object.entries(value).some(([k,v]) => /^(?:api[_-]?key|token|password|secret|authorization|cookie|credentials)$/i.test(k) || hasSecretField(v,depth+1));
}
function topicKey(text) { return safeText(text,160).toLocaleLowerCase('ru').replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim(); }
function contentHash(article) {
  const sources=(article.sources||[]).map(({title,url,publisher,note})=>({title,url,publisher,note}));
  return createHash('sha256').update(JSON.stringify([article.title,article.summary,article.sections,sources,article.limitations])).digest('hex');
}
function visibleText(article) {
  return [article.title,article.summary,article.category,article.queryCluster,article.author,...article.limitations,
    ...article.sections.flatMap(s=>[s.heading,...s.paragraphs,...(s.bullets||[]),...(s.table?.headers||[]),...(s.table?.rows||[]).flat()]),
    ...article.sources.flatMap(s=>[s.title,s.publisher,s.note||''])].join(' ');
}
function measuredDemandEvidence(article,snapshot,options={}) {
  if(article.selectionBasis!=='measured_demand')return true;
  const result=validateSnapshot(snapshot,options);
  if(!result.ok || result.value.runId!==article.demandRunId)return false;
  const topic=result.value.topics.find(t=>t.id===article.queryCluster||topicKey(t.label)===topicKey(article.queryCluster));
  const observed=(topic?.observations||[]).filter(o=>o.kind==='frequency'&&o.fresh&&o.value!==null);
  if(!observed.length)return false;
  if(!article.demandEvidence)return false;
  const proof=validateSnapshot(article.demandEvidence,{now:article.demandEvidence.generatedAt});
  if(!proof.ok || proof.value.runId!==article.demandRunId)return false;
  const proofTopic=proof.value.topics.find(t=>t.id===article.queryCluster||topicKey(t.label)===topicKey(article.queryCluster));
  return (proofTopic?.observations||[]).some(p=>p.kind==='frequency'&&p.fresh&&p.value!==null&&observed.some(o=>comparableKey(p)===comparableKey(o)&&p.query===o.query&&p.value===o.value&&p.observedAt===o.observedAt&&proof.value.sources.find(s=>s.id===p.sourceId)?.url===result.value.sources.find(s=>s.id===o.sourceId)?.url));
}

function validateArticle(input, options={}) {
  const errors = [], now = nowMs(options);
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {ok:false,errors:['Материал должен быть объектом'],value:null};
  if (hasSecretField(input)) errors.push('Секретные поля нельзя хранить в редакционном материале');
  const a = {
    slug:safeText(input.slug,120), title:safeText(input.title,180), summary:safeText(input.summary,700),
    category:safeText(input.category,80), kind:input.kind, publishedAt:input.publishedAt, updatedAt:input.updatedAt,
    queryCluster:safeText(input.queryCluster,160), author:safeText(input.author,120),
    riskLevel:input.riskLevel || 'general_business', selectionBasis:input.selectionBasis === 'measured_demand' ? 'measured_demand' : 'editorial_hypothesis',
    sections:[], sources:[], limitations:arrText(input.limitations,12,1000),
    relatedSolution:safeText(input.relatedSolution,100), review:{},
  };
  if (!SLUG.test(a.slug)) errors.push('Некорректный slug материала');
  if (a.title.length<15 || a.summary.length<40 || !a.queryCluster || !a.category) errors.push('Нужны содержательные заголовок, описание, тема и категория');
  if (!['guide','news'].includes(a.kind)) errors.push('kind должен быть guide или news');
  if (!a.author) errors.push('Нужно указать авторство');
  if (!/^\/solutions\/(?:cash-flow|cost-reduction|profit-growth)$/.test(a.relatedSolution)) errors.push('Недопустимая связанная страница');
  const published=checkDate(a.publishedAt,'publishedAt',errors,now), updated=checkDate(a.updatedAt,'updatedAt',errors,now);
  if (published!==null && updated!==null && updated<published) errors.push('updatedAt раньше publishedAt');
  const sourceIds=new Set();
  for (const raw of Array.isArray(input.sources)?input.sources.slice(0,20):[]) {
    const url=safeUrl(raw.url), checked=checkDate(raw.checkedAt,'source.checkedAt',errors,now);
    if (!url || !safeText(raw.title,200) || !safeText(raw.publisher,120)) { errors.push('У источника нужны безопасная HTTPS-ссылка, название и издатель'); continue; }
    if (sourceIds.has(url)) continue;
    sourceIds.add(url);
    const source={title:safeText(raw.title,200),url,publisher:safeText(raw.publisher,120),checkedAt:raw.checkedAt};
    if (raw.publishedAt) { checkDate(raw.publishedAt,'source.publishedAt',errors,now); source.publishedAt=raw.publishedAt; }
    if (raw.note) source.note=safeText(raw.note,700);
    a.sources.push(source);
  }
  if (a.sources.length<1) errors.push('Нужен хотя бы один проверяемый первичный источник');
  for (const raw of Array.isArray(input.sections)?input.sections.slice(0,20):[]) {
    const section={heading:safeText(raw.heading,180),paragraphs:arrText(raw.paragraphs,15,6000)};
    if (!section.heading) errors.push('У раздела нет заголовка');
    if (raw.bullets) section.bullets=arrText(raw.bullets,20,1600);
    if (raw.table) {
      const headers=arrText(raw.table.headers,8,200);
      const rows=Array.isArray(raw.table.rows)?raw.table.rows.slice(0,30).map(row=>Array.isArray(row)?row.slice(0,8).map(x=>safeText(x,700)):[]):[];
      if (headers.length<2 || !rows.length || rows.some(row=>row.length!==headers.length)) errors.push('Некорректная таблица');
      section.table={headers,rows};
    }
    a.sections.push(section);
  }
  const words=[a.title,a.summary,...a.sections.flatMap(s=>[s.heading,...s.paragraphs,...(s.bullets||[])])].join(' ').split(/\s+/).length;
  if (a.sections.length<3 || words<320) errors.push('Материал слишком короткий: нужны минимум 3 раздела и 320 слов');
  if (!a.limitations.length) errors.push('Нужно указать ограничения выводов');
  const rawReview=input.review || {};
  a.review={status:rawReview.status,mode:rawReview.mode,type:rawReview.mode==='automated'?'automated_editorial':'manual_editorial',reviewedAt:rawReview.reviewedAt,reviewer:safeText(rawReview.reviewer,160)};
  for (const key of REVIEW_CHECKS) a.review[key]=rawReview[key]===true;
  checkDate(a.review.reviewedAt,'review.reviewedAt',errors,now);
  if (a.review.status!=='approved' || !['automated','manual'].includes(a.review.mode) || !a.review.reviewer || REVIEW_CHECKS.some(key=>!a.review[key])) errors.push('Материал не прошёл полный редакционный контроль');
  if (HIGH_RISK.has(a.riskLevel)) {
    if (a.review.mode!=='manual' || rawReview.humanApproved!==true || !safeText(rawReview.specialist,160)) errors.push('Тема требует проверки профильным человеком и ручного допуска');
    a.review.humanApproved=rawReview.humanApproved===true;
    a.review.specialist=safeText(rawReview.specialist,160);
  } else if (a.riskLevel!=='general_business') errors.push('Неизвестная категория риска');
  const riskyPatterns=/(?<![\p{L}\p{N}])(?:НДС|НДФЛ|УСН)(?![\p{L}\p{N}]).{0,80}(?:ставк|процент|освобожд|обязан|должен)|(?<![\p{L}\p{N}])(?:избежать налог|схема дробления|лечени[ея](?![\p{L}\p{N}])|диагноз|мошенническ|незаконн[а-я]+ деятельност)/iu;
  if (a.review.mode==='automated' && riskyPatterns.test(visibleText(a))) errors.push('В автоматическом материале обнаружена тема для ручной проверки');
  if (a.kind==='news') {
    a.eventAt=input.eventAt;
    const event=checkDate(a.eventAt,'eventAt',errors,now);
    const publicationBoundary=published===null?null:published+(String(a.publishedAt).length===10?DAY_MS-1:0);
    if (event!==null && publicationBoundary!==null && publicationBoundary-event>14*DAY_MS) errors.push('Новостной повод был старше 14 дней на дату публикации; нужен аналитический материал');
    if (event!==null && publicationBoundary!==null && event>publicationBoundary) errors.push('Событие позднее даты публикации новости');
    if (a.sources.length<2 || a.sources.filter(s=>s.publishedAt).length<2) errors.push('Для новости нужны 2 датированных первичных источника');
  }
  if (a.selectionBasis==='measured_demand' && !safeText(input.demandRunId,120)) errors.push('Для связи с измеренным спросом нужен demandRunId');
  if (input.demandRunId) a.demandRunId=safeText(input.demandRunId,120);
  if(a.selectionBasis==='measured_demand'){
    const proof=validateSnapshot(input.demandEvidence,{now:input.demandEvidence?.generatedAt||options.now});
    const proofDate=checkDate(input.demandEvidence?.generatedAt,'demandEvidence.generatedAt',errors,now);
    if(!proof.ok)errors.push('Нужен проверяемый неизменяемый снимок demandEvidence');
    else {
      a.demandEvidence=proof.value;
      if(updated!==null&&proofDate!==null&&proofDate>=updated+DAY_MS)errors.push('Доказательство спроса позднее публикации материала');
      if(!measuredDemandEvidence(a,a.demandEvidence,{now:a.demandEvidence.generatedAt}))errors.push('Измеренный спрос не подтверждён для темы и даты публикации');
    }
  }
  a.contentHash=contentHash(a);
  return {ok:errors.length===0,errors,value:a};
}

function validateSnapshot(input, options={}) {
  const errors=[], now=nowMs(options);
  if (!input || typeof input!=='object' || Array.isArray(input)) return {ok:false,errors:['Снимок должен быть объектом'],value:null};
  if (hasSecretField(input)) errors.push('Секретные поля нельзя хранить в снимке');
  const s={schemaVersion:1,runId:safeText(input.runId,120),generatedAt:input.generatedAt,intervalDays:3,region:safeText(input.region,80),language:'ru',sources:[],topics:[],notes:arrText(input.notes,15,1800),executionStatus:['source_availability_checked','observations_collected','collection_failed'].includes(input.executionStatus)?input.executionStatus:'source_availability_checked'};
  const generated=checkDate(s.generatedAt,'generatedAt',errors,now);
  if (!s.runId || !s.region) errors.push('Нужны runId и регион');
  if (generated!==null) s.nextRunAt=new Date(generated+3*DAY_MS).toISOString();
  const sourceIds=new Set();
  for (const raw of Array.isArray(input.sources)?input.sources.slice(0,20):[]) {
    const source={id:safeText(raw.id,80),name:safeText(raw.name,150),kind:raw.kind,status:raw.status,url:safeUrl(raw.url),checkedAt:raw.checkedAt,note:safeText(raw.note,1800)};
    if (!SLUG.test(source.id.replace(/_/g,'-')) || sourceIds.has(source.id)) errors.push('Повторяющийся или некорректный идентификатор источника');
    sourceIds.add(source.id);
    if (!source.name || !KINDS.has(source.kind) || !SOURCE_STATES.has(source.status) || !source.url) errors.push(`Некорректный источник ${source.id}`);
    checkDate(source.checkedAt,'source.checkedAt',errors,now);
    if (raw.latestDataAt) { checkDate(raw.latestDataAt,'latestDataAt',errors,now); source.latestDataAt=raw.latestDataAt; }
    s.sources.push(source);
  }
  const ids=new Set(), sourceMap=new Map(s.sources.map(x=>[x.id,x]));
  for (const raw of Array.isArray(input.topics)?input.topics.slice(0,100):[]) {
    const t={id:safeText(raw.id,100),label:safeText(raw.label,200),queries:arrText(raw.queries,30,250),intent:safeText(raw.intent,80)||'owner_problem',businessFit:Number.isInteger(raw.businessFit)&&raw.businessFit>=0&&raw.businessFit<=3?raw.businessFit:0,observations:[]};
    if (!SLUG.test(t.id) || ids.has(t.id) || !t.label || !t.queries.length) errors.push(`Некорректная или повторная тема ${t.id}`);
    ids.add(t.id);
    for (const ro of Array.isArray(raw.observations)?raw.observations.slice(0,30):[]) {
      const o={sourceId:safeText(ro.sourceId,80),kind:ro.kind,query:safeText(ro.query,250),region:safeText(ro.region,80),period:{start:ro.period?.start,end:ro.period?.end},observedAt:ro.observedAt,value:ro.value===null?null:ro.value,unit:safeText(ro.unit,80),matchType:safeText(ro.matchType,80)||'unspecified',comparisonSet:safeText(ro.comparisonSet,160)};
      const source=sourceMap.get(o.sourceId);
      if (!source || !KINDS.has(o.kind) || source.kind!==o.kind || !o.query || !o.region || !o.unit) errors.push(`Некорректное наблюдение ${t.id}`);
      const start=checkDate(o.period.start,'period.start',errors,now),end=checkDate(o.period.end,'period.end',errors,now),observed=checkDate(o.observedAt,'observedAt',errors,now);
      if (start!==null && end!==null && start>end) errors.push('Начало периода позднее конца');
      if (end!==null && observed!==null && end>observed) errors.push('Данные за период, который ещё не завершился к сбору');
      if (o.kind==='search_signals') {
        if (o.value!==null) errors.push('Поисковые сигналы не имеют измеренной частотности; value должен быть null');
        o.evidenceUrl=safeUrl(ro.evidenceUrl);
        o.note=safeText(ro.note,1200);
        if (!o.evidenceUrl || !o.note) errors.push('Сигнал должен иметь ссылку и пояснение');
      } else if (o.value!==null && (!Number.isFinite(o.value) || o.value<0 || (['frequency','own_site_impressions'].includes(o.kind)&&!Number.isInteger(o.value)))) errors.push('Недопустимое числовое значение наблюдения');
      if (o.value===undefined) errors.push('Отсутствующее значение нужно записывать как null');
      if (o.kind==='relative_index' && (!o.comparisonSet || (o.value!==null && o.value>100))) errors.push('Относительный индекс требует общей базы сравнения и значения 0–100');
      if (['frequency','own_site_impressions'].includes(o.kind) && !['exact','phrase','broad','site_query'].includes(o.matchType)) errors.push('Для числовой частотности нужен тип соответствия');
      if (source?.latestDataAt && end!==null && end>Date.parse(source.latestDataAt)+DAY_MS-1) errors.push('Конец наблюдаемого периода позднее последней доступной даты источника');
      o.fresh=Boolean(source?.status==='ready' && end!==null && now-end<=45*DAY_MS && observed!==null && now-observed<=7*DAY_MS);
      t.observations.push(o);
    }
    s.topics.push(t);
  }
  const measured=s.topics.some(t=>t.observations.some(o=>o.kind==='frequency'&&o.fresh&&o.value!==null));
  const signals=s.topics.some(t=>t.observations.some(o=>o.fresh));
  s.status=measured?'measured':signals?'signals_only':'unavailable';
  s.coverage='Только проверенные темы и доступные источники; не полный рынок поисковых запросов.';
  return {ok:errors.length===0,errors,value:s};
}

function comparableKey(o) { return JSON.stringify([o.sourceId,o.kind,o.region,o.period.start,o.period.end,o.unit,o.matchType,o.comparisonSet||'']); }
function rankTopics(snapshot, options={}) {
  const checked=validateSnapshot(snapshot,options);
  if (!checked.ok) return {groups:[],hypotheses:[],errors:checked.errors};
  const groups=new Map(), hypotheses=[];
  for (const topic of checked.value.topics) {
    const observations=topic.observations.filter(o=>o.fresh && o.kind!=='search_signals' && o.value!==null);
    if (!observations.length) hypotheses.push({id:topic.id,label:topic.label,queries:topic.queries,businessFit:topic.businessFit,demand:null,basis:'editorial_hypothesis'});
    for (const o of observations) {
      const key=comparableKey(o);
      if (!groups.has(key)) groups.set(key,{sourceId:o.sourceId,kind:o.kind,region:o.region,period:o.period,unit:o.unit,matchType:o.matchType,comparisonSet:o.comparisonSet,items:[]});
      groups.get(key).items.push({topicId:topic.id,label:topic.label,query:o.query,value:o.value,businessFit:topic.businessFit});
    }
  }
  for (const group of groups.values()) group.items.sort((a,b)=>b.value-a.value || a.label.localeCompare(b.label,'ru'));
  hypotheses.sort((a,b)=>b.businessFit-a.businessFit || a.label.localeCompare(b.label,'ru'));
  return {groups:[...groups.values()],hypotheses,errors:[],note:'Ранги сопоставимы только внутри одной группы. Индексы, показы своего сайта и частотности не складываются.'};
}
function percentageChange(previous,current) {
  if (![previous,current].every(n=>Number.isFinite(n)&&n>=0)) return {value:null,reason:'missing_or_invalid'};
  if (previous===0) return {value:null,reason:current===0?'both_zero':'zero_baseline'};
  return {value:(current-previous)/previous*100,reason:null};
}
function validatePublicationBatch(previous,next,options={}) {
  const errors=[], previousMap=new Map((previous||[]).map(a=>[a.slug,a])), nextSlugs=new Set(),clusters=new Map(), valid=[];
  let newCount=0;
  for (const raw of next||[]) {
    const result=validateArticle(raw,options);
    errors.push(...result.errors.map(e=>`${raw.slug||'?'}: ${e}`));
    if (!result.value) continue;
    const a=result.value, cluster=topicKey(a.queryCluster),before=previousMap.get(a.slug);
    const demandClaimChanged=!before || contentHash(a)!==contentHash(before) || a.selectionBasis!==before.selectionBasis || a.demandRunId!==before.demandRunId || JSON.stringify(a.demandEvidence)!==JSON.stringify(before.demandEvidence);
    if(demandClaimChanged && !measuredDemandEvidence(a,options.snapshot,options))errors.push(`${a.slug}: измеренный спрос не подтверждён соответствующим свежим снимком`);
    if (nextSlugs.has(a.slug)) errors.push(`Повторный slug: ${a.slug}`);
    if (clusters.has(cluster) && clusters.get(cluster)!==a.slug) errors.push(`Тема уже имеет каноническую страницу ${clusters.get(cluster)}; обновите её`);
    nextSlugs.add(a.slug); clusters.set(cluster,a.slug);
    if (!before) newCount++;
    if (!before && a.kind==='news' && nowMs(options)-dateTime(a.eventAt)>14*DAY_MS) errors.push(`${a.slug}: новый материал не может выдавать старое событие за свежую новость`);
    if (before && a.publishedAt!==before.publishedAt) errors.push(`Нельзя менять первоначальную дату ${a.slug}`);
    if (before && dateTime(a.updatedAt)<dateTime(before.updatedAt)) errors.push(`Нельзя сдвигать обновление назад: ${a.slug}`);
    if (before && contentHash(a)===contentHash(before) && a.updatedAt!==before.updatedAt) errors.push(`Нельзя освежать дату без изменения содержания: ${a.slug}`);
    if (result.ok) valid.push(a);
  }
  const maxNew=options.bootstrap===true?3:2;
  if (newCount>maxNew) errors.push(`За цикл разрешено не более ${maxNew} новых материалов`);
  for (const old of previousMap.values()) if (!nextSlugs.has(old.slug)) errors.push(`Существующую страницу нельзя молча удалить: ${old.slug}`);
  return {ok:errors.length===0,errors,articles:valid,newCount};
}
function loadContent(baseDir=__dirname,options={}) {
  const errors=[];
  const read=(name,fallback)=>{try{return JSON.parse(fs.readFileSync(path.join(baseDir,'content',name),'utf8'));}catch(e){errors.push(`${name}: ${e.code||'invalid_json'}`);return fallback;}};
  const raw=read('articles.json',[]), articles=[];
  if(!Array.isArray(raw))errors.push('articles.json: требуется массив');
  const snapshotResult=validateSnapshot(read('demand-snapshot.json',{}),options);
  errors.push(...snapshotResult.errors);
  const seenSlugs=new Set(),seenClusters=new Set();
  for (const a of Array.isArray(raw)?raw:[]) {
    const r=validateArticle(a,options), key=topicKey(a.queryCluster);
    if (!r.ok || seenSlugs.has(a.slug) || seenClusters.has(key)) {errors.push(...(r.ok?[`${a.slug}: duplicate`]:r.errors.map(e=>`${a.slug}: ${e}`)));continue;}
    if(!measuredDemandEvidence(r.value,r.value.demandEvidence,{now:r.value.demandEvidence?.generatedAt||options.now})){errors.push(`${a.slug}: измеренный спрос не подтверждён снимком на дату публикации`);continue;}
    seenSlugs.add(a.slug);seenClusters.add(key);articles.push(r.value);
  }
  const policy=read('editorial-policy.json',{});
  articles.sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)||a.slug.localeCompare(b.slug));
  return {articles,snapshot:snapshotResult.ok?snapshotResult.value:null,policy,errors};
}
function buildPublicSnapshot(snapshot,options={}) {
  const result=validateSnapshot(snapshot,options);
  if (!result.ok) return {status:'unavailable',message:'Данные спроса ещё не подтверждены.',topics:[],sources:[]};
  const s=result.value;
  return {status:s.status,runId:s.runId,executionStatus:s.executionStatus,generatedAt:s.generatedAt,nextRunAt:s.nextRunAt,intervalDays:3,region:s.region,coverage:s.coverage,notes:s.notes,message:s.status==='measured'?'Доступны измерения отдельных групп запросов.':s.status==='signals_only'?'Доступны отдельные сигналы; свежая абсолютная частотность не подтверждена.':'Темы — редакционные гипотезы; свежая абсолютная частотность пока не подтверждена.',sources:s.sources.map(({id,name,kind,status,url,latestDataAt,checkedAt,note})=>({id,name,kind,status,url,latestDataAt,checkedAt,note})),topics:s.topics.map(t=>({id:t.id,label:t.label,queries:t.queries,demand:null})),rankings:rankTopics(s,options)};
}
module.exports={loadContent,validateArticle,validateSnapshot,rankTopics,buildPublicSnapshot,validatePublicationBatch,percentageChange,contentHash,safeUrl,escapeHtml,DAY_MS};
