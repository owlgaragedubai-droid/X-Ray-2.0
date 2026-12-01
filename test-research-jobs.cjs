'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createResearchJobs}=require('./research-jobs');
const {isValidInn}=require('./company-intel');
const inn='7707083893', other='7736050003';
const tick=()=>new Promise(r=>setImmediate(r));
function runner(overrides={}){return createResearchJobs({isValidInn,enrichCompany:async({inn})=>({inn,company:'Company '+inn,dataQuality:{identityVerified:true}}),enrichMarket:async input=>({inn:input.inn,context:input,status:'partial'}),...overrides});}

test('reject invalid identifiers and input before any outbound request',()=>{
 let calls=0;const r=runner({enrichCompany:async()=>{calls++;}});
 for(const value of ['0000000000','7707083894','https://host/',''])assert.throws(()=>r.submit({inn:value},'one'));
 assert.throws(()=>r.submit({inn,kind:'market',activity:'',territory:'Москва'},'one'));
 assert.throws(()=>r.submit({inn,kind:'market',activity:'a',territory:'b',candidateInns:['not-inn']},'one'));
 assert.equal(calls,0);
});
test('cache and in-flight deduplication make one source request for same company',async()=>{
 let calls=0,finish;const pending=new Promise(resolve=>{finish=resolve;});const r=runner({enrichCompany:async({inn})=>{calls++;await pending;return {inn,dataQuality:{identityVerified:true}};}});
 const a=r.getCompany(inn),b=r.getCompany(inn);await tick();assert.equal(calls,1);finish();
 assert.deepEqual(await a,await b);await r.getCompany(inn);assert.equal(calls,1);
});
test('bounded concurrency, queue and budget prevent an unbounded upstream fan-out',async()=>{
 const releases=[];const r=runner({maxActive:1,maxWaiting:1,perClientLimit:3,enrichCompany:({inn})=>new Promise(resolve=>releases.push(()=>resolve({inn})))});
 const first=r.submit({inn},'one');const second=r.submit({inn:other},'one');
 assert.equal(first.status,'running');assert.equal(second.status,'queued');
 assert.throws(()=>r.submit({inn},'two'),/Очередь/);await tick();releases.shift()();await tick();
 assert.equal(r.poll(second.id).status,'running');await tick();releases.shift()();await tick();
 assert.equal(r.poll(first.id).status,'done');assert.equal(r.poll(second.id).status,'done');
});
test('reports expire and cannot be attached to a different INN',async()=>{
 let now=Date.now();const r=runner({now:()=>now,jobTtlMs:1000});const job=r.submit({inn},'one');await tick();
 assert.equal(r.getForLead(job.id,other),null);assert.equal(r.getForLead(job.id,inn).research.inn,inn);
 assert.equal(r.poll('not-a-report'),null);now+=2000;assert.equal(r.poll(job.id),null);assert.equal(r.getForLead(job.id,inn),null);
});
test('market context is not silently replaced by legal address and report inputs are retained',async()=>{
 const r=runner();const job=r.submit({inn,kind:'market',activity:'Производство',territory:'Вся Россия',businessScope:'group',candidateInns:[other,other,inn]},'one');await tick();
 const done=r.poll(job.id);assert.equal(done.status,'done');assert.equal(done.result.market.context.territory,'Вся Россия');
 assert.deepEqual(done.result.market.context.candidateInns,[other]);assert.equal(r.getForLead(job.id,inn).context.businessScope,'group');
});
test('per-client budget is independent of cached research and errors disclose no upstream details',async()=>{
 const r=runner({perClientLimit:1,enrichCompany:async()=>{throw new Error('https://secret-host?key=private-value');}});
 const job=r.submit({inn},'one');await tick();assert.equal(r.poll(job.id).status,'error');assert.ok(!JSON.stringify(r.poll(job.id)).includes('private-value'));
 assert.throws(()=>r.submit({inn},'one'),e=>e.status===429);
});
test('explicit provider region and coordinates survive queueing; malformed scope is rejected before research',async()=>{
 const r=runner();
 const input={inn,kind:'market',activity:'Производство',territory:'Рынок продаж',businessScope:'company',wordstatRegionId:101,regionCode:'77',latitude:55.75,longitude:37.62,radiusKm:3};
 const job=r.submit(input,'one');await tick();const context=r.poll(job.id).result.market.context;
 assert.equal(context.wordstatRegionId,101);assert.equal(context.regionCode,'77');assert.equal(context.radiusKm,3);assert.equal(context.latitude,55.75);
 assert.throws(()=>r.submit({...input,wordstatRegionId:-1},'two'));
 assert.throws(()=>r.submit({...input,latitude:200},'two'));
 assert.throws(()=>r.submit({...input,businessScope:'unknown'},'two'));
 assert.throws(()=>r.submit({...input,regionCode:'777'},'two'));
});
