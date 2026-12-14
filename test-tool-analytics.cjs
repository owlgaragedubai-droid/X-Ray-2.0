'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const catalog=require('./public/bx-instruments');
const {createToolAnalytics}=require('./tool-analytics');

test('core tools precede assistants in catalog, page and empty report',async()=>{
  const keys=['company','scan','result','owner','boardroom','radar','crm','inbox','docs','knowledge','hiring'];
  assert.deepEqual(catalog.map(t=>t.id),keys);
  const html=require('./site-pages').renderPage('/tools').html;
  assert.deepEqual([...html.matchAll(/class="bxTry" href="\/tools\/demo#(\w+)"/g)].map(m=>m[1]),keys);
  const db={query:async sql=>({rows:sql.startsWith('SELECT started')?[{started:new Date()}]:[]})};
  const data=await createToolAnalytics(db).report();
  assert.equal(data.status,'available');
  assert.deepEqual(data.rows.map(t=>t.id),keys);
  assert(data.rows.every(t=>!t.visitors&&!t.viewers&&!t.trials&&!t.applicants));
});
test('unknown instruments, malformed visitors and client-supplied leads are rejected',async()=>{
  const stats=createToolAnalytics(null);
  const e={tool:'crm',visitor:crypto.randomUUID(),action:'open',is_test:false};
  for(const p of [{tool:'any'},{visitor:'name'},{action:'lead'},{action:'click'},{is_test:'true'}]){
    assert.equal((await stats.record({...e,...p})).status,400);
  }
  assert.equal((await stats.report()).status,'unavailable');
  assert.equal((await stats.record(e)).status,503);
});
test('browser deduplicates actions and ignores seeks, replays and hidden video',()=>{
  let t=0;
  const document=new EventTarget(),events=[];
  const window={bxInstruments:catalog},store=new Map();
  const storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)};
  window.localStorage=storage;
  vm.runInNewContext(fs.readFileSync(require.resolve('./public/bx-tool-events.js'),'utf8'),{
    document,window,URLSearchParams,crypto,sessionStorage:storage,AbortController,
    navigator:{webdriver:true},location:{search:'?bx_test=1',pathname:'/tools/demo'},
    performance:{now:()=>t},
    fetch:async(url,options)=>{events.push(JSON.parse(options.body));return {ok:true}}
  });
  const api=window.bxToolStats;
  const el=Object.assign(new EventTarget(),{currentTime:0,playbackRate:1,isConnected:true,closest:()=>null});
  const signal=name=>el.dispatchEvent(new Event(name));
  const play=seconds=>{
    signal('playing');
    for(let i=0;i<seconds*4;i++){el.currentTime+=.25;t+=250;signal('timeupdate')}
  };
  document.hidden=true;
  api.open('crm');assert.equal(events.length,0);
  document.hidden=false;document.dispatchEvent(new Event('visibilitychange'));
  api.open('crm');api.open('unknown');api.video(el,'crm','guide');
  play(2);
  signal('seeking');el.currentTime=0;signal('seeked');play(2);
  document.hidden=true;play(10);document.hidden=false;
  signal('seeking');el.currentTime=29;signal('seeked');
  assert.deepEqual(events.map(e=>e.action),['open']);
  signal('seeking');el.currentTime=2;signal('seeked');
  play(1);
  assert.deepEqual(events.map(e=>e.action),['open','guide']);
  play(24);api.trial('crm');api.trial('crm');
  assert.deepEqual(events.map(e=>e.action),['open','guide','guide90','trial']);
  for(const e of events){
    assert.equal(e.is_test,true);assert.equal(e.visitor,api.visitor());
    assert.deepEqual(Object.keys(e).sort(),['action','is_test','tool','visitor']);
  }
});
test('an analytics outage does not block saving a lead',async()=>{
  const calls=[];
  const stats=createToolAnalytics({query:async(sql,params)=>{
    if(sql.startsWith('CREATE'))throw Error('offline');
    calls.push([sql,params]);return {rows:[{id:'one'}]};
  }});
  const result=await stats.saveLead('INSERT example',['one'],{toolId:'owner'},new Date());
  assert.equal(result.rows[0].id,'one');
  assert.deepEqual(calls,[['INSERT example',['one']]]);
});
