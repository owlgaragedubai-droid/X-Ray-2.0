'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const {createSourceAnalytics,cleanAttribution}=require('./source-analytics');
test('Attribution drops private fields, URLs and ambiguous campaign identifiers',()=>{
  const a=cleanAttribution({source:'google',medium:'organic',campaign:'test@example.com',landingPath:'/contact?inn=7707083893',email:'private@example.com',ip:'127.0.0.1'});
  assert.deepEqual(a,{source:'google',medium:'organic',campaign:'',landingPath:'',basis:'browser_reported'});
  assert.equal(cleanAttribution({campaign:'client7707083893'}).campaign,'');
  assert.equal(cleanAttribution({source:'<img>',medium:'invented',landingPath:'/leads.html'}).source,'unknown');
});
test('Browser retains first organic article while moving to contact; no raw referrer retained',()=>{
  const storage=new Map();
  function run(path,referrer,search=''){
    const window={location:{pathname:path,hostname:'bx-ray.com',search},document:{referrer},sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)}};
    vm.runInNewContext(fs.readFileSync(require.resolve('./public/attribution'),'utf8'),{window,URL,URLSearchParams,Date});
    return JSON.parse(JSON.stringify(window.bxAttribution()));
  }
  const first=run('/intelligence/cash-flow','https://yandex.ru/search/?text=private-query');
  assert.equal(first.source,'yandex');assert.equal(first.medium,'organic');
  assert.equal(run('/contact','https://bx-ray.com/intelligence/cash-flow').landingPath,'/intelligence/cash-flow');
  assert.ok(!JSON.stringify([...storage.values()]).includes('private-query'));
});
test('Unavailable storage never means zero traffic',async()=>{
  const a=createSourceAnalytics(null);
  await a.record({event:'page_view',path:'/',attribution:{source:'google',medium:'organic'}});
  const r=await a.report();assert.equal(r.status,'unavailable');assert.equal(r.droppedEvents,1);
});
test('Source counters persist only bounded source categories and approved paths',async()=>{
  const calls=[];
  const pool={query:async(sql,params=[])=>{calls.push({sql,params});if(sql.startsWith('SELECT value'))return {rows:[{value:'2026-12-03T08:00:00Z'}]};if(sql.startsWith('SELECT source'))return {rows:[{source:'google',medium:'organic',event:'page_view',count:'1'}]};return {rows:[]};}};
  const a=createSourceAnalytics(pool,{now:()=>new Date('2026-12-03T08:00:00Z')});
  await a.record({event:'page_view',path:'/intelligence/profit',attribution:{source:'google',medium:'organic',campaign:'valid-campaign',email:'private@example.com'},is_test:false});
  const writes=calls.filter(x=>x.sql.startsWith('INSERT INTO bx_sources_daily'));
  assert.deepEqual(writes[0].params,['2026-12-03','/intelligence/profit','page_view','google','organic',false]);
  assert.ok(!JSON.stringify(calls).includes('private@example.com'));
  assert.ok(!JSON.stringify(calls).includes('valid-campaign'));
  assert.equal((await a.report()).rows[0].count,1);
});
