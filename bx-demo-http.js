'use strict';
const fs=require('node:fs');
const path=require('node:path');
const demo=path.join(__dirname,'public','bx-demo');
const moviePattern=/^\/bx-demo\/media\/(inbox|docs|knowledge|hiring|company|scan|result|owner|boardroom|radar|crm)-(guide|report)\.mp4$/;
function send(req,res,file,start,end){
  if(req.method==='HEAD')return res.end();
  const stream=fs.createReadStream(file,{start,end});
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
}
function serveDemo(req,res,urlPath){
  const html=urlPath==='/tools/demo'||urlPath==='/bx-demo/start.html';
  if(!html&&!moviePattern.test(urlPath))return false;
  if(req.method!=='GET'&&req.method!=='HEAD'){
    res.writeHead(405,{'Allow':'GET, HEAD'});res.end();return true;
  }
  const file=html?path.join(demo,'start.html'):path.join(demo,'media',path.basename(urlPath));
  const size=fs.statSync(file).size;
  if(html){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':size,'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex,nofollow','Content-Security-Policy':"frame-ancestors 'self'; form-action 'none'; object-src 'none'"});
    send(req,res,file,0,size-1);return true;
  }
  const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'public, max-age=3600'};
  let start=0,end=size-1;
  const range=req.headers.range;
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/i.exec(range);
    if(match&&match[1]){start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
    else if(match&&match[2])start=Math.max(0,size-Number(match[2]));
    else start=size;
    if(start>end||start>=size||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)){
      res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return true;
    }
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  headers['Content-Length']=end-start+1;
  res.writeHead(range?206:200,headers);
  send(req,res,file,start,end);return true;
}
module.exports={serveDemo};

