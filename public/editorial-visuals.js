(function(){
  'use strict';
  var root=document.getElementById('app');
  if(!root) return;
  var reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  if(reduced.matches || !('IntersectionObserver' in window) || !Element.prototype.animate) return;
  var observed=new WeakSet();
  var running=new Set();
  var observer=new IntersectionObserver(function(entries){
    entries.forEach(function(entry){
      if(!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      if(reduced.matches || document.visibilityState==='hidden') return;
      var animation=entry.target.animate([
        {opacity:.55,transform:'translateY(12px)'},
        {opacity:1,transform:'translateY(0)'}
      ],{duration:560,easing:'cubic-bezier(.2,.7,.2,1)',fill:'none'});
      running.add(animation);
      animation.onfinish=animation.oncancel=function(){running.delete(animation);};
    });
  },{threshold:.12,rootMargin:'0px 0px -24px 0px'});
  function collect(){
    root.querySelectorAll('[data-bx-reveal]').forEach(function(element){
      if(observed.has(element)) return;
      observed.add(element);
      // Above-fold images are stable from the first paint. Only later visuals reveal.
      if(element.getBoundingClientRect().top < window.innerHeight*.88) return;
      observer.observe(element);
    });
  }
  collect();
  // The article list may arrive after the initial HTML; no content is kept hidden.
  var mutations=new MutationObserver(collect);
  mutations.observe(root,{childList:true,subtree:true});
  function stopMotion(){
    if(!reduced.matches) return;
    observer.disconnect();
    running.forEach(function(animation){animation.cancel();});
    mutations.disconnect();
  }
  if(reduced.addEventListener) reduced.addEventListener('change',stopMotion);
  else if(reduced.addListener) reduced.addListener(stopMotion);
  window.addEventListener('pagehide',function(){observer.disconnect();mutations.disconnect();running.forEach(function(animation){animation.cancel();});},{once:true});
})();
