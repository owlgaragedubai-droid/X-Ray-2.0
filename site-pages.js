'use strict';
// One source of page content for initial HTML and browser behaviour.
// This VM runs the tracked public app only; no provider content is executed.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const template = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');
const script = new vm.Script(fs.readFileSync(path.join(__dirname, 'public/app.js'), 'utf8'), { filename: 'bx-public-pages.js' });
const publicPaths = Object.freeze([
  '/', '/about', '/sergey-savinov', '/products', '/projects', '/board',
  '/methodology', '/tools', '/intelligence', '/contact', '/privacy',
  '/quick-scan', '/xray', '/projects/sssr', '/projects/nfs', '/projects/fiton', '/projects/bx',
  '/solutions/xray', '/solutions/execution', '/solutions/operating-partner',
  '/solutions/cash-flow', '/solutions/cost-reduction', '/solutions/profit-growth'
]);
const demoPaths = new Set(['/portal-demo', '/sample-report']);
const protectedRoutes = /^(?:\/api(?:\/|$)|\/demo(?:\/|$)|\/crm-demo(?:\/|$)|\/leads(?:\.html)?(?:\/|$)|\/analytics(?:\.html)?(?:\/|$)|\/radar(?:\.html)?(?:\/|$))/;
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const scriptJson = value => JSON.stringify(value).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');

function approvedArticles(articles) {
  const now=Date.now();
  return (Array.isArray(articles)?articles:[]).filter(a => a && a.review?.status==='approved' && slugPattern.test(a.slug||'') && a.slug.length<=120 && typeof a.title==='string' && Number.isFinite(Date.parse(a.publishedAt)) && Date.parse(a.publishedAt)<=now).map(a => ({
    slug:a.slug,title:a.title,summary:a.summary,category:a.category,kind:a.kind,
    publishedAt:a.publishedAt,updatedAt:a.updatedAt,queryCluster:a.queryCluster,
    sections:a.sections,sources:a.sources,limitations:a.limitations,relatedSolution:a.relatedSolution,
    author:a.author || 'Редакция BX',review:{status:'approved',reviewedAt:a.review.reviewedAt}
  }));
}
function knownPublicPaths() { return [...publicPaths]; }
function sitemapPaths(articles=[]) {
  return [...publicPaths, ...approvedArticles(articles).map(a=>'/intelligence/'+a.slug)];
}
function renderPage(urlPath, options={}) {
  const normalized=String(urlPath||'/').split('?')[0].replace(/\/+$/,'') || '/';
  if(protectedRoutes.test(normalized) || /\.[a-z0-9]{1,6}$/i.test(normalized)) return null;
  const articles=approvedArticles(options.articles);
  let origin='https://bx-ray.com';
  try { const parsed=new URL(options.siteOrigin||origin); if(/^https?:$/.test(parsed.protocol)) origin=parsed.origin; } catch(e) {}
  const canonical=origin+normalized;
  const main={innerHTML:''};
  let description='';
  const document={
    title:'BX — система решений собственника',
    getElementById(id){ return id==='app'?main:null; },
    querySelector(selector){ return selector==='meta[name="description"]'?{setAttribute(name,value){if(name==='content')description=String(value);}}:null; },
    querySelectorAll(){ return []; }
  };
  const window={BX_SERVER_RENDER:true,BX_ARTICLES:articles};
  const context={window,document,location:{pathname:normalized,search:''},URL,URLSearchParams,Intl,Date};
  script.runInNewContext(context,{timeout:250});
  const status=window.BX_PAGE_NOT_FOUND?404:200;
  // Use the same first-party editorial image in the page and link previews.
  // The client picks it from a fixed local catalogue; provider URLs never enter the head.
  const pageImage=window.BX_PAGE_IMAGE;
  const shareImage=status===200 && pageImage && /^\/images\/editorial\/[a-z0-9-]+\.webp$/.test(pageImage.src || '')
    ? {url:origin+pageImage.src,alt:String(pageImage.alt || ''),width:1400,height:875}
    : null;
  const article=articles.find(a=>normalized==='/intelligence/'+a.slug);
  const isArticle=Boolean(article && status===200);
  const clientArticles=articles.map(a => isArticle && a.slug===article.slug ? a : ({
    slug:a.slug,title:a.title,summary:a.summary,category:a.category,kind:a.kind,
    publishedAt:a.publishedAt,updatedAt:a.updatedAt,queryCluster:a.queryCluster,review:{status:'approved'}
  }));
  const noindex=status!==200 || demoPaths.has(normalized);
  const organization={'@context':'https://schema.org','@type':'Organization',name:'BX',url:origin,email:'sv@savinov.club'};
  const structured=isArticle?{
    '@context':'https://schema.org','@type':article.kind==='news'?'NewsArticle':'Article',
    headline:article.title,description:article.summary,url:canonical,
    ...(shareImage?{image:[shareImage.url]}:{}),
    mainEntityOfPage:{'@type':'WebPage','@id':canonical},
    datePublished:article.publishedAt,
    ...(article.updatedAt && Number.isFinite(Date.parse(article.updatedAt))?{dateModified:article.updatedAt}:{}),
    author:{'@type':'Organization',name:article.author||'Редакция BX',url:origin+'/about'},
    publisher:{'@type':'Organization',name:'BX',url:origin},inLanguage:'ru'
  }:organization;
  const imageMeta=shareImage?`\n  <meta property="og:image" content="${escapeHtml(shareImage.url)}">\n  <meta property="og:image:width" content="${shareImage.width}">\n  <meta property="og:image:height" content="${shareImage.height}">\n  <meta property="og:image:alt" content="${escapeHtml(shareImage.alt)}">\n  <meta name="twitter:image" content="${escapeHtml(shareImage.url)}">\n  <meta name="twitter:image:alt" content="${escapeHtml(shareImage.alt)}">`:'';
  const head=`\n  <link rel="canonical" href="${escapeHtml(canonical)}">\n  <meta name="robots" content="${noindex?'noindex, nofollow':'index, follow'}">\n  <meta property="og:locale" content="ru_RU">\n  <meta property="og:site_name" content="BX">\n  <meta property="og:type" content="${isArticle?'article':'website'}">\n  <meta property="og:title" content="${escapeHtml(document.title)}">\n  <meta property="og:description" content="${escapeHtml(description)}">\n  <meta property="og:url" content="${escapeHtml(canonical)}">${imageMeta}\n  <meta name="twitter:card" content="${shareImage?'summary_large_image':'summary'}">\n  <meta name="twitter:title" content="${escapeHtml(document.title)}">\n  <meta name="twitter:description" content="${escapeHtml(description)}">${status===200?`\n  <script type="application/ld+json">${scriptJson(structured)}</script>`:''}\n`;
  let html=template.replace(/<title>[\s\S]*?<\/title>/,()=>`<title>${escapeHtml(document.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/,()=>`<meta name="description" content="${escapeHtml(description)}">`)
    .replace('</head>',()=>head+'</head>')
    .replace('<main id="app"></main>',()=>`<main id="app">${main.innerHTML}</main>`)
    .replace(/<script src="\/app\.js/,()=>`<script>window.BX_ARTICLES=${scriptJson(clientArticles)};</script>\n  <script src="/app.js`);
  return {status,html,title:document.title,description,canonical,noindex};
}
module.exports={renderPage,knownPublicPaths,sitemapPaths,approvedArticles};
