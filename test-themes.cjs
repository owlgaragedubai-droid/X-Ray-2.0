'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {THEMES,STORAGE_KEY,resolveTheme}=require('./public/themes');

test('seven allowed themes keep unknown query values out of the DOM',()=>{
  assert.equal(THEMES.length,7);
  assert.equal(new Set(THEMES.map(t=>t.id)).size,7);
  assert.equal(resolveTheme('?theme=midnight','sage'),'midnight');
  assert.equal(resolveTheme('?theme=%3Cscript%3E','sage'),'sage');
  assert.equal(resolveTheme('?theme=unknown','invalid'),'copper');
  assert.equal(resolveTheme('?utm_source=yandex','graphite'),'graphite');
});

function earlyLoad({search='',saved=null,denied=false}={}){
  const attributes={},meta={},writes=[],listeners=[];
  const document={
    documentElement:{setAttribute:(k,v)=>{attributes[k]=v;}},
    querySelector:()=>({setAttribute:(k,v)=>{meta[k]=v;}}),
    readyState:'loading',addEventListener:(name,fn)=>listeners.push(name)
  };
  const window={document,location:{search},localStorage:{
    getItem(){if(denied)throw Error('Storage disabled');return saved;},
    setItem(k,v){if(denied)throw Error('Storage disabled');writes.push([k,v]);}
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve('./public/themes'),'utf8'),{window,URLSearchParams,Object,Array});
  return {attributes,meta,writes,listeners};
}

test('a direct theme link is applied before DOMContentLoaded and retained for navigation',()=>{
  const r=earlyLoad({search:'?theme=atelier',saved:'cobalt'});
  assert.equal(r.attributes['data-theme'],'atelier');
  assert.equal(r.meta.content,'#f0e5d6');
  assert.deepEqual(r.writes,[[STORAGE_KEY,'atelier']]);
  assert.deepEqual(r.listeners,['DOMContentLoaded']);
});

test('storage denial does not break the page or prevent the default theme',()=>{
  const r=earlyLoad({denied:true});
  assert.equal(r.attributes['data-theme'],'copper');
  assert.equal(r.meta.content,'#f4f0e9');
  assert.deepEqual(r.writes,[]);
  assert.deepEqual(r.listeners,['DOMContentLoaded']);
});
