'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs');
const path=require('path');
const {loadContent,validateArticle,validateSnapshot,rankTopics,buildPublicSnapshot,validatePublicationBatch,percentageChange,contentHash,safeUrl,escapeHtml,DAY_MS}=require('./demand-engine');
const now='2026-12-03T12:00:00Z';
const opts={now};
const clone=x=>JSON.parse(JSON.stringify(x));
// Regression inputs are immutable snapshots. Production content is validated
// separately by scripts/demand-radar.cjs --check using its real execution time.
const fixtureRoot=path.join(__dirname,'test-fixtures','demand');
const articles=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'content/articles.json'),'utf8'));
const baseline=JSON.parse(fs.readFileSync(path.join(fixtureRoot,'content/demand-snapshot.json'),'utf8'));
function measuredSnapshot(){
 return {schemaVersion:1,runId:'measured-test',generatedAt:now,region:'RU',sources:[{id:'sample',name:'Test source',kind:'frequency',status:'ready',url:'https://example.com/data',checkedAt:now,latestDataAt:'2026-11-30'}],topics:[{id:'cost-reduction',label:'Сокращение расходов организации',queries:['расходы'],businessFit:3,observations:[{sourceId:'sample',kind:'frequency',query:'расходы',region:'RU',period:{start:'2026-11-01',end:'2026-11-30'},observedAt:now,value:0,unit:'queries',matchType:'phrase',comparisonSet:''}]}]};
}
test('baseline fixture contains three valid guides and no invented measured frequency',()=>{
 const content=loadContent(fixtureRoot,opts);
 assert.deepEqual(content.errors,[]);
 assert.equal(content.articles.length,3);
 assert.equal(content.snapshot.status,'unavailable');
 assert.equal(rankTopics(content.snapshot,opts).groups.length,0);
 assert.equal(content.snapshot.nextRunAt,new Date(Date.parse(content.snapshot.generatedAt)+3*DAY_MS).toISOString());
});
test('actual zero remains zero and a missing measurement is excluded',()=>{
 const s=measuredSnapshot();
 assert.equal(validateSnapshot(s,opts).value.topics[0].observations[0].value,0);
 assert.equal(rankTopics(s,opts).groups[0].items[0].value,0);
 s.topics[0].observations[0].value=null;
 assert.equal(rankTopics(s,opts).groups.length,0);
 delete s.topics[0].observations[0].value;
 assert.equal(validateSnapshot(s,opts).ok,false);
});
test('old snapshots stay valid but observations stop ranking',()=>{
 const s=measuredSnapshot(),later={now:'2027-01-03T12:00:00Z'};
 assert.equal(validateSnapshot(s,later).ok,true);
 assert.equal(rankTopics(s,later).groups.length,0);
 assert.equal(buildPublicSnapshot(s,later).status,'unavailable');
});
test('a successful stale source never ranks as current demand',()=>{
 const s=measuredSnapshot();s.sources[0].status='stale';
 assert.equal(validateSnapshot(s,opts).ok,true);
 assert.equal(rankTopics(s,opts).groups.length,0);
});
test('period after stated provider cutoff is rejected',()=>{
 const s=measuredSnapshot();s.sources[0].latestDataAt='2026-10-07';
 assert.equal(validateSnapshot(s,opts).ok,false);
});
test('future and reversed periods are rejected',()=>{
 const s=measuredSnapshot();s.topics[0].observations[0].period={start:'2026-12-01',end:'2026-11-30'};
 assert.equal(validateSnapshot(s,opts).ok,false);
 s.topics[0].observations[0].period={start:'2026-11-01',end:'2026-12-31'};
 assert.equal(validateSnapshot(s,opts).ok,false);
});
test('regions and matching types create separate comparison groups',()=>{
 const s=measuredSnapshot(),t=clone(s.topics[0]);t.id='cash-flow';t.label='Деньги';t.observations[0].region='Moscow';t.observations[0].value=1000;s.topics.push(t);
 assert.equal(rankTopics(s,opts).groups.length,2);
 t.observations[0].region='RU';t.observations[0].matchType='exact';
 assert.equal(rankTopics(s,opts).groups.length,2);
});
test('relative indices cannot be mixed or accepted without a comparison set',()=>{
 const s=measuredSnapshot();s.sources[0].kind='relative_index';
 const o=s.topics[0].observations[0];o.kind='relative_index';o.unit='index';o.value=90;
 assert.equal(validateSnapshot(s,opts).ok,false);
 o.comparisonSet='same-export-RU-Nov2026';
 assert.equal(validateSnapshot(s,opts).ok,true);
 assert.equal(buildPublicSnapshot(s,opts).status,'signals_only');
 o.value=101;assert.equal(validateSnapshot(s,opts).ok,false);
});
test('search signals need evidence and cannot pretend to be frequency',()=>{
 const s=measuredSnapshot();s.sources[0].kind='search_signals';
 const o=s.topics[0].observations[0];o.kind='search_signals';o.value=350;
 assert.equal(validateSnapshot(s,opts).ok,false);
 o.value=null;o.evidenceUrl='https://example.com/question';o.note='Вопрос обсуждается, объём неизвестен';
 assert.equal(validateSnapshot(s,opts).ok,true);
 assert.equal(rankTopics(s,opts).groups.length,0);
});
test('unsafe source URLs and secret fields are rejected',()=>{
 for(const url of ['javascript:alert(1)','http://example.com','https://user:pass@example.com/','https://127.0.0.1/','https://example.com/?token=hidden'])assert.equal(safeUrl(url),null);
 const a=clone(articles[0]);a.sources[0].url='javascript:alert(1)';assert.equal(validateArticle(a,opts).ok,false);
 a.sources[0].url='https://example.com/';a.api_key='secret';assert.equal(validateArticle(a,opts).ok,false);
 assert.equal(escapeHtml('<script>"&'),'&lt;script&gt;&quot;&amp;');
});
test('review does not pass merely because status says approved',()=>{
 const a=clone(articles[0]);delete a.review.sourceLinksChecked;assert.equal(validateArticle(a,opts).ok,false);
 a.review.sourceLinksChecked=true;a.riskLevel='tax';assert.equal(validateArticle(a,opts).ok,false);
});
test('Cyrillic risky terms are detected in bullets, tables and limitations',()=>{
 for(const field of ['bullets','table','limitations']){
  const a=clone(articles[0]),text='НДС: ставка 20 процентов применяется автоматически';
  if(field==='bullets')a.sections[0].bullets=[text];
  if(field==='table')a.sections[0].table={headers:['Тема','Правило'],rows:[['Совет',text]]};
  if(field==='limitations')a.limitations.push(text);
  assert.equal(validateArticle(a,opts).ok,false,field);
 }
});
test('medical word boundaries do not block привлечение клиентов',()=>{
 const a=clone(articles[0]);a.sections[0].paragraphs.push('Стоимость привлечения клиентов включается в расчёт.');
 assert.equal(validateArticle(a,opts).ok,true);
 a.sections[0].paragraphs.push('Для лечения заболевания рекомендуется процедура.');
 assert.equal(validateArticle(a,opts).ok,false);
});
test('news without an event and two dated sources fails closed',()=>{
 const a=clone(articles[0]);a.kind='news';assert.equal(validateArticle(a,opts).ok,false);
});
test('an old published news page stays available; a backdated new publication is blocked',()=>{
 const a=clone(articles[0]);a.kind='news';a.eventAt='2026-12-01';
 a.sources[0].publishedAt='2026-12-01';
 a.sources.push({...a.sources[0],url:'https://example.com/primary-source-2',publisher:'Second primary source'});
 assert.equal(validateArticle(a,opts).ok,true);
 const later={now:'2027-03-03T12:00:00Z'};
 assert.equal(validateArticle(a,later).ok,true);
 assert.equal(validatePublicationBatch([a],[a],later).ok,true);
 assert.equal(validatePublicationBatch([],[a],later).ok,false);
});
test('duplicates, publication deletion and more than two new pages are rejected',()=>{
 assert.equal(validatePublicationBatch([],articles,opts).ok,false);
 assert.equal(validatePublicationBatch([],articles,{...opts,bootstrap:true}).ok,true);
 assert.equal(validatePublicationBatch(articles,articles.slice(1),opts).ok,false);
 const next=clone(articles),duplicate=clone(next[0]);duplicate.slug='same-topic-another-title';next.push(duplicate);
 assert.equal(validatePublicationBatch(articles,next,opts).ok,false);
});
test('checking source dates alone cannot refresh article updatedAt',()=>{
 const before=clone(articles[0]),after=clone(before);after.updatedAt='2026-12-04';after.sources[0].checkedAt='2026-12-04';after.review.reviewedAt='2026-12-04';
 assert.equal(contentHash(before),contentHash(after));
 assert.equal(validatePublicationBatch([before],[after],{now:'2026-12-04T12:00:00Z'}).ok,false);
 after.updatedAt=before.updatedAt;
 assert.equal(validateArticle(after,{now:'2026-12-04T12:00:00Z'}).ok,true);
 assert.equal(validatePublicationBatch([before],[after],{now:'2026-12-04T12:00:00Z'}).ok,true);
});
test('measured claim requires topic, run and matching immutable evidence',()=>{
 const a=clone(articles[0]);a.selectionBasis='measured_demand';a.demandRunId='measured-test';
 assert.equal(validateArticle(a,opts).ok,false);
 const s=measuredSnapshot();a.demandEvidence=clone(s);
 assert.equal(validateArticle(a,opts).ok,true);
 assert.equal(validatePublicationBatch([], [a], {...opts,snapshot:s}).ok,true);
 a.demandEvidence.topics[0].observations[0].value=99999;
 assert.equal(validatePublicationBatch([], [a], {...opts,snapshot:s}).ok,false);
 a.demandEvidence=clone(s);a.demandRunId='other-run';assert.equal(validateArticle(a,opts).ok,false);
});
test('measured evidence remains valid in a historical article after its publication',()=>{
 const a=clone(articles[0]);a.selectionBasis='measured_demand';a.demandRunId='measured-test';a.demandEvidence=measuredSnapshot();
 assert.equal(validateArticle(a,{now:'2027-03-03T12:00:00Z'}).ok,true);
 const normalized=validateArticle(a,opts).value;
 assert.equal(validatePublicationBatch([normalized],[normalized],{now:'2027-03-03T12:00:00Z',snapshot:baseline}).ok,true);
});
test('zero baseline is not an infinite growth percentage',()=>{
 assert.deepEqual(percentageChange(0,20),{value:null,reason:'zero_baseline'});
 assert.deepEqual(percentageChange(0,0),{value:null,reason:'both_zero'});
 assert.deepEqual(percentageChange(null,20),{value:null,reason:'missing_or_invalid'});
 assert.equal(percentageChange(100,120).value,20);
});
