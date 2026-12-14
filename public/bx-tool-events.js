(function(){
  'use strict';
  const allowed=new Set((window.bxInstruments||[]).map(t=>t.id));
  const query=new URLSearchParams(location.search).get('bx_test');
  let test=query==='1';
  try{
    if(query==='0'||query==='1')sessionStorage.setItem('bx_traffic_test',query);
    test=sessionStorage.getItem('bx_traffic_test')==='1';
  }catch(_){}
  const tokenKey='bx_tool_visitor_v1';
  let memory;
  function visitor(){
    const now=Date.now();
    if(memory?.until>now)return memory.id;
    for(const store of ['localStorage','sessionStorage']){
      try{
        const saved=JSON.parse(window[store].getItem(tokenKey));
        if(saved?.until>now && /^[0-9a-f-]{36}$/.test(saved.id)){
          memory=saved;
          return memory.id;
        }
        memory={id:crypto.randomUUID(),until:now+90*86400000};
        window[store].setItem(tokenKey,JSON.stringify(memory));
        return memory.id;
      }catch(_){}
    }
    try{memory={id:crypto.randomUUID(),until:now+90*86400000};return memory.id}catch(_){return null}
  }
  const sent=new Set();
  function track(tool,action){
    if(!allowed.has(tool)||typeof fetch!=='function'||(!test&&navigator.webdriver))return;
    const k=[tool,action,Math.floor((Date.now()+10800000)/86400000)].join('/');
    if(sent.has(k))return;
    const id=visitor();
    if(!id)return;
    sent.add(k);
    const send=()=>fetch('/api/analytics/tool-event',{
      method:'POST',keepalive:true,referrerPolicy:'origin',credentials:'omit',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({tool,action,visitor:id,is_test:test})
    }).then(res=>{if(!res.ok)throw Error()});
    send().catch(()=>setTimeout(()=>send().catch(()=>sent.delete(k)),1500));
  }
  let pending=null;
  function open(tool){
    pending=document.hidden?tool:null;
    if(!document.hidden)track(tool,'open');
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&pending)open(pending)});
  function video(el,tool,kind){
    if(!el||!allowed.has(tool)||!['guide','report'].includes(kind))return;
    open(tool);
    // Count distinct played segments, excluding seeks, hidden tabs and pauses.
    const seen=new Set();
    let last=null;
    const reset=()=>{last=null};
    const start=()=>{last=document.hidden?null:[el.currentTime,performance.now()]};
    const sample=()=>{
      if(el.seeking||document.hidden||!el.isConnected||el.closest('dialog:not([open])'))return reset();
      const prev=last;
      start();
      if(!prev)return;
      const elapsed=(last[1]-prev[1])/1000;
      const delta=last[0]-prev[0];
      if(delta<=0||delta>elapsed*el.playbackRate+0.12||elapsed>2)return;
      for(let i=Math.ceil(prev[0]*100);i<Math.ceil(last[0]*100);i++)seen.add(i);
      if(seen.size>=300)track(tool,kind);
      if(seen.size>=2700)track(tool,kind+'90');
    };
    el.addEventListener('playing',start);
    el.addEventListener('timeupdate',()=>{if(!el.paused)sample()});
    for(const event of ['pause','ended','waiting','seeking','ratechange','emptied'])el.addEventListener(event,reset);
    el.addEventListener('seeked',()=>{if(!el.paused)start()});
    const controller=new AbortController();
    document.addEventListener('visibilitychange',reset,{signal:controller.signal});
    el.closest('dialog')?.addEventListener('close',()=>controller.abort(),{once:true});
  }
  window.bxToolStats={open,trial:tool=>track(tool,'trial'),video,visitor};
  const page=({'/company-check.html':'company','/quick-scan':'scan','/sample-report':'result','/portal-demo':'owner'})[location.pathname];
  if(page){
    open(page);
    document.addEventListener('DOMContentLoaded',()=>{
      document.querySelectorAll('a[href="/contact"]').forEach(a=>a.href='/contact?tool='+page);
    });
  }
})();
