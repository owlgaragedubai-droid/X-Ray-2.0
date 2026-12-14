const app = document.getElementById('app');
const path = location.pathname.replace(/\/+$/,'') || '/';
const serverRender = window.BX_SERVER_RENDER === true;
const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeSlug = value => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(value || '')) && String(value).length <= 120;
const safeSourceUrl = value => { try { const u = new URL(value); return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : ''; } catch(e) { return ''; } };
const publicArticles = () => (Array.isArray(window.BX_ARTICLES) ? window.BX_ARTICLES : []).filter(a => a && safeSlug(a.slug) && a.review?.status === 'approved' && a.title && a.publishedAt && Number.isFinite(Date.parse(a.publishedAt)) && Date.parse(a.publishedAt) <= Date.now()).sort((a,b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
const dateLabel = value => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('ru-RU',{year:'numeric',month:'long',day:'numeric',timeZone:'Europe/Moscow'}).format(new Date(value)) : '';
// Local editorial photography is selected by subject, never by client identity.
const editorialPhotos = Object.freeze({
  "growth": {
    "alt": "Специалист обсуждает с коллегами графики продаж на большом экране",
    "label": "Прибыль и развитие"
  },
  "diagnosis": {
    "alt": "Трое коллег вместе изучают документ за столом",
    "label": "Диагностика бизнеса"
  },
  "clients": {
    "alt": "Деловые партнёры обсуждают отчёт и диаграммы на ноутбуке",
    "label": "Клиенты и продажи"
  },
  "reporting": {
    "alt": "Экран с графиками и показателями аналитической отчётности",
    "label": "Управленческие данные"
  },
  "cash-flow": {
    "alt": "Расчёт финансовых показателей на калькуляторе поверх печатного отчёта",
    "label": "Денежный поток"
  },
  "people": {
    "alt": "Команда сопоставляет диаграммы и обсуждает рабочий проект",
    "label": "Команда и процессы"
  },
  "investment": {
    "alt": "Деловая встреча: обсуждение проекта с ноутбуком и документами",
    "label": "Инвестиции и решения"
  },
  "automation": {
    "alt": "Ноутбук с панелью аналитики, графиками и таблицами показателей",
    "label": "Автоматизация"
  },
  "strategy": {
    "alt": "Совместное планирование за столом переговоров с ноутбуками и таблицей на экране",
    "label": "Стратегия и управление"
  },
  "costs": {
    "alt": "Руки специалиста за расчётом на настольном калькуляторе",
    "label": "Расходы и эффективность"
  }
});
function articleVisualKey(article) {
  const text=[article.slug,article.title,article.queryCluster,article.category].filter(Boolean).join(' ').toLowerCase();
  // Specific intentions precede broad clusters so future monthly articles stay distinct.
  if(/автоматизац|внедрени[ея] ии|automation/.test(text)) return 'automation';
  if(/персонал|команд|производительност|фонд.{0,12}оплат|people/.test(text)) return 'people';
  if(/антикризис|кризис|оздоровлен|strategy/.test(text)) return 'strategy';
  if(/финансов.{0,8}модел|инвестици|нов.{0,8}проект|investment/.test(text)) return 'investment';
  if(/отч[её]тност|управленческ.{0,8}уч[её]т|reporting/.test(text)) return 'reporting';
  if(/дебитор|отсрочк|кассов|денег нет|денежн|cash-flow/.test(text)) return 'cash-flow';
  if(/рентабельност.{0,12}клиент|клиентск.{0,8}портфел|отдел.{0,8}продаж|воронк|clients/.test(text)) return 'clients';
  if(/диагностик|финансов.{0,8}анализ|diagnosis/.test(text)) return 'diagnosis';
  if(/расход|затрат|издерж|cost-reduction|costs/.test(text)) return 'costs';
  if(/прибыл|маржин|скидк|выручк|profit-growth|growth/.test(text)) return 'growth';
  if(/стратег/.test(text)) return 'strategy';
  return 'diagnosis';
}
function pathVisualKey(urlPath) {
  const keys={
    '/about':'strategy', '/products':'diagnosis', '/projects':'investment',
    '/board':'people', '/methodology':'reporting', '/tools':'automation',
    '/xray':'diagnosis', '/solutions/xray':'diagnosis', '/solutions/execution':'strategy',
    '/solutions/operating-partner':'people', '/solutions/cash-flow':'cash-flow',
    '/solutions/cost-reduction':'costs', '/solutions/profit-growth':'growth'
  };
  if(keys[urlPath]) return keys[urlPath];
  if(/^\/projects\//.test(urlPath)) return {'sssr':'reporting','nfs':'strategy','fiton':'costs','bx':'automation'}[urlPath.split('/').pop()] || null;
  return null;
}
function setPagePhoto(key) {
  if(!editorialPhotos[key]) return;
  window.BX_PAGE_IMAGE={src:'/images/business/'+key+'-1400.webp',alt:editorialPhotos[key].alt,width:1400,height:875};
}
function editorialPhoto(key, options={}) {
  const photo=editorialPhotos[key] || editorialPhotos.diagnosis;
  const safeKey=editorialPhotos[key]?key:'diagnosis';
  const isCard=options.card===true;
  const eager=options.eager===true;
  const sizes=isCard?'(max-width: 760px) calc(100vw - 48px), (max-width: 1100px) 45vw, 390px':options.full?'(max-width: 480px) calc(100vw - 32px), (max-width: 850px) calc(100vw - 40px), (max-width: 1150px) calc(100vw - 64px), 1100px':'(max-width: 920px) calc(100vw - 40px), (max-width: 1240px) 44vw, 520px';
  const tag=isCard?'span':'figure';
  return '<'+tag+' class="bxPhoto '+(isCard?'bxPhoto--card':options.full?'bxPhoto--cover':'bxPhoto--feature')+'" data-bx-photo="'+safeKey+'" data-bx-reveal>'+
    '<img src="/images/business/'+safeKey+(isCard?'-720.webp':'-1400.webp')+'" srcset="/images/business/'+safeKey+'-720.webp 720w, /images/business/'+safeKey+'-1400.webp 1400w" sizes="'+sizes+'" width="1400" height="875" alt="'+escapeHtml(photo.alt)+'" loading="'+(eager?'eager':'lazy')+'" decoding="async"'+(eager?' fetchpriority="high"':'')+'>'+
    '</'+tag+'>';
}

function articleCards(items){ return items.map(a => `<a class="panel articleCard articleCard--visual" href="/intelligence/${encodeURIComponent(a.slug)}">${editorialPhoto(articleVisualKey(a),{card:true})}<div class="articleCardContent"><div class="articleMeta"><span>${escapeHtml(a.category || 'Решения собственника')}</span><span>${a.kind === 'news' ? 'Новость с разбором' : 'Практический разбор'}</span></div><h3>${escapeHtml(a.title)}</h3><p>${escapeHtml(a.summary)}</p><div class="articleCardFoot"><time datetime="${escapeHtml(a.publishedAt)}">${escapeHtml(dateLabel(a.publishedAt))}</time><b>Читать разбор</b></div></div></a>`).join(''); }
function latestArticles(){ const items=publicArticles().slice(0,3); return items.length ? `<section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">АНАЛИТИКА ДЛЯ СОБСТВЕННИКА</div><h2>Вопрос. Данные. Следующий шаг.</h2></div><p class="sectionIntro">Разбираем расходы, прибыль и движение денег. В каждом материале — исходные данные, ограничения и вопросы для проверки в своей компании.</p></div><div class="articleGrid">${articleCards(items)}</div><div class="actions"><a class="btn ghost" href="/intelligence">Все материалы</a></div></div></section>` : ''; }

const state = (label, cls='warn') => `<span class="state ${cls}">${label}</span>`;
const status = (label, cls='analysis') => `<span class="statusLabel ${cls}">${label}</span>`;
const actions = (primaryHref='/company-check.html', primaryLabel='ПРОВЕРИТЬ КОМПАНИЮ', secondaryHref='/products', secondaryLabel='ПОСМОТРЕТЬ ПРОДУКТЫ') => `
  <div class="actions">
    <a class="btn primary" href="${primaryHref}">${primaryLabel}</a>
    <a class="btn ghost" href="${secondaryHref}">${secondaryLabel}</a>
  </div>`;
const pageHero = (section,title,lead,extra='') => {
  const photoKey=section==='404'?null:pathVisualKey(path);
  if(photoKey) setPagePhoto(photoKey);
  const photo=photoKey?editorialPhoto(photoKey,{eager:true}):'';
  return '<section class="pageHero shell'+(photoKey?' pageHero--visual':'')+'">'+
    '<div class="pageHeroCopy"><div class="crumb"><a href="/">BX</a> / '+section+'</div>'+
    '<div class="eyebrow">'+section+'</div><h1>'+title+'</h1><p class="lead">'+lead+'</p>'+extra+'</div>'+photo+'</section>';
};
const scopeList = items => `<div class="projectScope">${items.map(x=>`<div><i></i><span>${x}</span></div>`).join('')}</div>`;

const projects = [
  {
    slug:'sssr',
    name:'С.С.С.Р.',
    type:'Сеть фитнес-клубов',
    title:'Антикризисный X-Ray и маркетинговая стратегия 2027',
    status:'Аналитический проект',
    cls:'analysis',
    summary:'Карта экономики сети, слабых и сильных клубов, расходов, маркетинга, персональных тренировок, корпоративных продаж и 90-дневного контура внедрения.',
    tasks:['Нормализация экономики по каждому объекту','Сравнение сильных и слабых клубов','Маркетинговая стратегия по 26 объектам','Реестр решений и контроль подтверждённого эффекта'],
    caveat:'Рассчитанный потенциал не является реализованным эффектом до подтверждения финансовым контуром и внедрения.'
  },
  {
    slug:'nfs',
    name:'НФС',
    type:'Национальное фитнес-сообщество',
    title:'Модель отраслевой платформы: данные, поставщики и управление',
    status:'Публичный X-Ray',
    cls:'analysis',
    summary:'Разбор НФС и связанного коммерческого контура: влияние, данные, образование, мероприятия, поставщики, монетизация и границы между общественной миссией и бизнесом.',
    tasks:['Карта экосистемы НФС и Fit Hit','Модель отраслевой платформы данных','Проверка правовых и налоговых границ','100-дневный пилот трёх коммерческих продуктов'],
    caveat:'Выводы основаны на открытых данных и требуют внутреннего финансового и юридического Data Room.'
  },
  {
    slug:'fiton',
    name:'Fiton Store',
    type:'B2B-фитнес-оборудование',
    title:'Восстановление продаж, Sales Radar и продуктовая экономика',
    status:'Действующий проект собственника',
    cls:'active',
    summary:'Рынок, целевые компании, открытия и реконструкции клубов, тендеры, линейка оборудования, сервисные продукты и коммерческая система Fiton / Power Trend.',
    tasks:['Sales Radar по новым объектам и переоснащению','База целевых B2B-компаний и ЛПР','Анализ продуктовой линейки и цен','Сервисный прайс и дополнительные продукты'],
    caveat:'Коммерческий результат должен подтверждаться фактически полученными заказами, а не количеством найденных лидов.'
  },
  {
    slug:'bx',
    name:'BX',
    type:'Собственный продукт',
    title:'Система решений собственника: сайт, Совет BX и Boardroom',
    status:'Пилот',
    cls:'pilot',
    summary:'Создание продукта диагностики бизнеса: Совет из 12 функций, независимая проверка, реестр решений, анализ компаний по ИНН, CRM и ежедневный BX-радар.',
    tasks:['Продуктовая архитектура Business X-Ray','Совет BX и независимая проверка','Boardroom, реестр решений и контроль эффекта','Проверка компаний по ИНН и квалификация лидов'],
    caveat:'Продукт находится на стадии проверки спроса: задача — провести первые два платных пилота до масштабирования команды.'
  }
];

function setMeta(title, description){
  document.title = title;
  const m = document.querySelector('meta[name="description"]');
  if(m) m.setAttribute('content',description);
}

function home(){
  setPagePhoto('strategy');
  setMeta('BX — система решений собственника','Диагностика бизнеса, независимая проверка гипотез и управляемое внедрение решений собственника.');
  app.innerHTML = `
    <section class="hero shell">
      <div class="heroCopy">
        <div class="eyebrow">СИСТЕМА РЕШЕНИЙ СОБСТВЕННИКА</div>
        <h1 class="heroTitle"><span class="heroTitleLine">Понять бизнес.</span> <span class="heroTitleLine heroTitleLineAccent">Проверить решение.</span></h1>
        <p class="lead">Где теряются деньги, какие расходы требуют проверки и что учесть перед вложением. BX помогает собственнику связать цифры, риски и конкретные действия.</p>
        ${actions('/contact','ОБСУДИТЬ ЗАДАЧУ СОБСТВЕННИКА','/company-check.html','ПРОВЕРИТЬ ПО ИНН')}
        <div class="micro">Сначала доказательства. Потом вывод. Потом действие.</div>
      </div>
      <figure class="heroArt">
        <div class="heroArtKicker"><span>БИЗНЕС В ПЕРСПЕКТИВЕ</span><span class="heroArtSignature" aria-hidden="true">BX</span></div>
        <svg class="heroSculpture" viewBox="0 0 640 600" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="bxArtWarm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="artStopLight"/><stop offset=".42" class="artStopAccent"/><stop offset="1" class="artStopShadow"/></linearGradient>
            <linearGradient id="bxArtPale" x1="0" y1="0" x2="1" y2="1"><stop offset="0" class="artStopLight"/><stop offset=".68" class="artStopPaper"/><stop offset="1" class="artStopAccent"/></linearGradient>
            <linearGradient id="bxArtEdge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="artStopAccent"/><stop offset="1" class="artStopShadow"/></linearGradient>
            <linearGradient id="bxArtNight" x1="0" y1="1" x2="1" y2="0"><stop offset="0" class="artStopShadow"/><stop offset=".42" class="artStopAccent"/><stop offset=".78" class="artStopLight"/><stop offset="1" class="artStopAccent"/></linearGradient>
            <filter id="bxArtShadow" x="-60%" y="-100%" width="220%" height="300%"><feGaussianBlur stdDeviation="12"/></filter>
            <pattern id="bxArtHatch" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(40)"><path d="M0 0V9" class="artHatch"/></pattern>
            <g id="bxFold">
              <path class="artEdge" d="M104 410 197 482 197 521 104 448Z"/>
              <path class="artDeep" d="M197 482 512 164 512 203 197 521Z"/>
              <path fill="url(#bxArtPale)" d="M104 410 418 92 512 164 197 482Z"/>
              <path class="artFrontEdge" d="M119 131 119 169 426 487 426 449Z"/>
              <path class="artDeep" d="M426 449 520 414 520 452 426 487Z"/>
              <path fill="url(#bxArtWarm)" d="M119 131 213 96 520 414 426 449Z"/>
              <path class="artHighlight" d="M104 410 418 92 512 164M119 131 213 96 520 414"/>
            </g>
          </defs>
          <g class="sculptureGroup artCopper">
            <path class="artFloor" d="M48 502 340 350 598 490"/>
            <ellipse class="artGround" cx="324" cy="512" rx="173" ry="22" filter="url(#bxArtShadow)"/>
            <g class="artObject"><use href="#bxFold"/></g>
            <path class="artFloor" d="M44 546H596"/>
          </g>
          <g class="sculptureGroup artGraphite">
            <path class="artFloor" d="M52 492 320 348 592 492M320 348V72"/>
            <ellipse class="artGround" cx="324" cy="506" rx="176" ry="22" filter="url(#bxArtShadow)"/>
            <g class="artObject" transform="translate(0 6)">
              <path class="artDeep" d="M117 404 407 104 501 155 501 181 211 481 117 430Z"/>
              <path fill="url(#bxArtNight)" d="M117 404 407 104 501 155 211 455Z"/>
              <path class="artGraphiteGroove" d="M140 416 430 116M163 428 453 128M187 441 477 141"/>
              <path class="artDeep" d="M134 150 220 119 509 417 509 444 423 475 134 177Z"/>
              <path fill="url(#bxArtWarm)" d="M134 150 220 119 509 417 423 448Z"/>
              <path class="artGraphiteGroove" d="M155 143 444 440M177 135 466 433M199 127 487 424"/>
              <path class="artHighlight" d="M134 150 220 119 509 417M117 404 407 104 501 155"/>
            </g>
          </g>
          <g class="sculptureGroup artCobalt">
            <path class="artDraftGrid" d="M80 120H560M80 210H560M80 300H560M80 390H560M80 480H560M140 70V530M230 70V530M320 70V530M410 70V530M500 70V530"/>
            <path class="artDraftOutline" d="M128 443 445 111 533 194 216 526ZM128 161 215 107 531 430 444 486Z"/>
            <path class="artDraftPale" d="M106 421 423 89 511 172 194 504Z"/>
            <path fill="url(#bxArtHatch)" d="M106 421 423 89 511 172 194 504Z"/>
            <path class="artDraftAccent" d="M106 139 193 85 509 408 422 464Z"/>
            <path class="artDraftOutline" d="M106 139 193 85 509 408 422 464ZM106 421 423 89 511 172 194 504Z"/>
            <path class="artDraftFine" d="M76 548H564M76 542V554M564 542V554M576 80V507M570 80H582M570 507H582"/>
          </g>
          <g class="sculptureGroup artSage">
            <ellipse class="artGround" cx="322" cy="504" rx="171" ry="22" filter="url(#bxArtShadow)"/>
            <path class="artOrganicBack" d="M123 428C235 393 219 154 339 126C441 102 443 326 508 391"/>
            <path class="artOrganicLine" d="M123 428C235 393 219 154 339 126C441 102 443 326 508 391"/>
            <path class="artOrganicFront" d="M142 166C235 124 250 331 340 383C410 424 451 373 500 438"/>
            <path class="artOrganicFine" d="M142 153C235 111 250 318 340 370C410 411 451 360 500 425M142 180C235 138 250 345 340 397C410 438 451 387 500 452"/>
            <path class="artContour" d="M96 448C234 410 210 124 336 97C460 70 461 322 531 376M96 465C250 433 228 159 343 151C422 146 417 340 486 408"/>
          </g>
          <g class="sculptureGroup artAtelier">
            <ellipse class="artGround" cx="328" cy="498" rx="169" ry="18" filter="url(#bxArtShadow)"/>
            <path class="artPaperBack" d="M116 132 443 83 531 441 204 490Z"/>
            <path class="artPaperFold" d="M116 132 317 302 204 490Z"/>
            <path class="artPaperLight" d="M116 132 443 83 317 302Z"/>
            <path class="artPaperFront" d="M317 302 531 441 204 490Z"/>
            <path class="artPaperCrease" d="M116 132 317 302 531 441M443 83 317 302 204 490"/>
            <path class="artPaperRibbon" d="M128 375 459 164 481 235 151 446Z"/>
            <path class="artPaperRibbonEdge" d="M151 446 481 235 481 253 151 464Z"/>
            <path class="artHighlight" d="M128 375 459 164 481 235"/>
          </g>
          <g class="sculptureGroup artMidnight">
            <ellipse class="artGround" cx="325" cy="506" rx="156" ry="18" filter="url(#bxArtShadow)"/>
            <g class="artNightObject">
              <path class="artNightBack" d="M128 423C47 314 422 54 511 166C596 274 210 530 128 423Z"/>
              <path class="artNightFront" d="M129 175C212 62 594 325 507 427C420 530 45 280 129 175Z"/>
              <path class="artNightHighlight" d="M129 175C212 62 594 325 507 427"/>
              <path class="artNightBridge" d="M128 423C93 377 141 310 214 252"/>
              <path class="artNightGlint" d="M144 432C110 389 148 331 209 279"/>
            </g>
            <path class="artNightTrace" d="M68 470C-4 329 452 1 567 118"/>
          </g>
          <g class="sculptureGroup artSignal">
            <path class="artSignalRail" d="M64 471 460 72M102 529 550 80M92 80 554 542"/>
            <path class="artSignalShadow" d="M103 418 417 100 518 177 204 495Z"/>
            <path class="artSignalPale" d="M103 392 417 74 518 151 204 469Z"/>
            <path class="artSignalEdge" d="M204 469 518 151 518 177 204 495Z"/>
            <path class="artSignalAccent" d="M124 115 205 87 512 405 431 433Z"/>
            <path class="artSignalAccent" d="M101 154 182 126 489 444 408 472Z"/>
            <path class="artSignalEdge" d="M408 472 489 444 489 468 408 496Z"/>
            <path class="artSignalHighlight" d="M124 115 205 87 512 405M101 154 182 126 489 444"/>
            <path class="artSignalRail" d="M80 548H564"/>
          </g>
        </svg>
        <figcaption class="heroArtCaption"><span>Факты.</span><span>Смысл.</span><strong>Решение.</strong></figcaption>
      </figure>
    </section>

    <section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">С ЧЕМ ПРИЙТИ</div><h2>Начните с задачи своего бизнеса.</h2></div><p class="sectionIntro">Работаем с компаниями разных отраслей. Глубина анализа, необходимые данные и состав специалистов зависят от конкретного вопроса.</p></div><div class="problemGrid">
      <a class="panel problemCard problemCard--visual" href="/solutions/cash-flow">${editorialPhoto('cash-flow',{card:true})}<div class="eyebrow">ДЕНЬГИ</div><h3>Выручка есть, денег не хватает</h3><p>Проверить платежи, запасы, задолженность и причины кассовых разрывов.</p><span>Разобраться с денежным потоком</span></a>
      <a class="panel problemCard problemCard--visual" href="/solutions/cost-reduction">${editorialPhoto('costs',{card:true})}<div class="eyebrow">РАСХОДЫ</div><h3>Затраты растут быстрее результата</h3><p>Найти расходы для проверки и оценить последствия изменений.</p><span>Проверить расходы</span></a>
      <a class="panel problemCard problemCard--visual" href="/solutions/profit-growth">${editorialPhoto('growth',{card:true})}<div class="eyebrow">ПРИБЫЛЬ</div><h3>Продаж больше, прибыли меньше</h3><p>Разобрать цену, скидки, ассортимент и экономику направлений.</p><span>Разобраться с прибылью</span></a>
    </div></div></section>
    ${latestArticles()}

    <section class="section"><div class="shell">
      <div class="sectionHead"><div><div class="eyebrow">ЧТО ТАКОЕ BX</div><h2>Партнёр собственника в сложных решениях.</h2></div><p class="sectionIntro">Мы не подменяем руководителей и не продаём универсальные рецепты. Мы помогаем увидеть систему бизнеса, проверить гипотезу и собрать маршрут исполнения.</p></div>
      <div class="productGrid">
        <a class="panel productCard" href="/xray"><div class="n">01</div><h3>Полная диагностика</h3><p>Где создаётся и теряется стоимость, что подтверждено данными и какое решение приоритетно.</p><span class="arrow">Открыть продукт →</span></a>
        <a class="panel productCard" href="/board"><div class="n">02</div><h3>Совет BX</h3><p>Независимые позиции финансов, продаж, операций, рынка, права, людей и критического контура.</p><span class="arrow">Как работает Совет →</span></a>
        <a class="panel productCard" href="/solutions/execution"><div class="n">03</div><h3>90 дней изменений</h3><p>Владельцы, сроки, условия, контроль эффекта и регулярные решения собственника.</p><span class="arrow">Посмотреть формат →</span></a>
        <a class="panel productCard" href="/tools"><div class="n">04</div><h3>Цифровые инструменты</h3><p>Проверка компании по ИНН, быстрая диагностика, Boardroom, CRM и BX-радар.</p><span class="arrow">Открыть инструменты →</span></a>
      </div>
    </div></section>

    <section class="section"><div class="shell">
      <div class="profileHero">
        <div class="panel profileVisual"><div class="profileMonogram">СС</div><h2>Сергей<br>Савинов</h2><p>Соучредитель сети «С.С.С.Р.», предприниматель и управляющий партнёр BX. Чемпион России по дрэг-рейсингу 2026 года.</p><div class="profileRole">Управляющий партнёр</div></div>
        <div class="panel profileContent"><div class="eyebrow">ЛИЧНАЯ ОТВЕТСТВЕННОСТЬ</div><h2>Ключевое решение принимает собственник.</h2><p class="lead">Сергей ведёт первую стратегическую встречу, формулирует вопрос собственника, защищает итоговый вывод и отвечает за границы обещаний клиенту.</p><div class="factGrid"><div class="fact"><b>20+ лет</b><span>управленческого опыта в фитнес-индустрии</span></div><div class="fact"><b>12 функций</b><span>в составе Совета BX</span></div><div class="fact"><b>Никакой магии</b><span>эффект только после данных и внедрения</span></div></div>${actions('/sergey-savinov','ПОДРОБНЕЕ О СЕРГЕЕ','/contact','ОБСУДИТЬ ЗАДАЧУ')}</div>
      </div>
    </div></section>

    <section class="section"><div class="shell">
      <div class="sectionHead"><div><div class="eyebrow">ПРОЕКТЫ</div><h2>Не витрина обещаний. Карта реальной работы.</h2></div><p class="sectionIntro">На сайте разделены действующие проекты собственника, публичные аналитические разборы и демонстрационные сценарии. Потенциал никогда не выдаётся за реализованный результат.</p></div>
      <div class="projectGrid">
        ${projects.slice(0,3).map((p,i)=>`<a class="panel projectCard ${i===0?'featured':''}" href="/projects/${p.slug}"><div><div class="projectMeta"><span>${p.type}</span>${status(p.status,p.cls)}</div><h3>${p.title}</h3><p>${p.summary}</p><div class="projectLink">Открыть проект →</div></div>${i===0?`<div>${scopeList(p.tasks)}</div>`:''}</a>`).join('')}
      </div>
      <div class="actions"><a class="btn ghost" href="/projects">ВСЕ ПРОЕКТЫ →</a></div>
    </div></section>

    <section class="section"><div class="shell">
      <div class="sectionHead"><div><div class="eyebrow">МЕТОД</div><h2>Сильная идея должна пережить несогласие.</h2></div><p class="sectionIntro">BX не ищет подтверждение замыслу собственника. Он проверяет экономику, данные, способность выполнить решение и возможный ущерб.</p></div>
      <div class="methodFlow">
        ${[['01','Вопрос','Что именно должен решить собственник'],['02','Данные','Чему можно доверять'],['03','Анализ','Независимые позиции функций'],['04','Конфликт','Где выводы расходятся'],['05','Проверка','Почему идея может не сработать'],['06','Решение','Запускать, проверять, отложить или отказаться']].map(x=>`<div class="methodStep"><div class="n">${x[0]}</div><b>${x[1]}</b><span>${x[2]}</span></div>`).join('')}
      </div>
      <div class="actions"><a class="btn ghost" href="/methodology">ПОЛНАЯ МЕТОДОЛОГИЯ →</a></div>
    </div></section>

    <section class="section tight"><div class="shell"><div class="panel ctaBand"><div><div class="eyebrow">НАЧАТЬ С ПРОСТОГО</div><h2>Проверьте компанию или сформулируйте вопрос собственника.</h2></div><div><p>По ИНН BX соберёт доступные сведения и поможет сравнить компании. Источники и пропуски видны в отчёте. Подробный разбор начинается с данных и вопроса собственника.</p>${actions('/company-check.html','ПРОВЕРИТЬ ПО ИНН','/contact','ЗАПРОСИТЬ РАЗБОР')}</div></div></div></section>`;
}

function about(){
  setMeta('О проекте BX — история и принципы','Как появился BX, зачем нужен Совет из 12 функций и почему независимая проверка встроена в каждый проект.');
  app.innerHTML = pageHero('О ПРОЕКТЕ','BX вырос из практической потребности собственника: видеть не отчёты, а последствия решений.','Проект соединяет управленческий опыт Сергея Савинова, независимую функциональную аналитику и систему контроля исполнения.',actions('/sergey-savinov','СЕРГЕЙ САВИНОВ','/projects','ПРОЕКТЫ')) + `
  <section class="section"><div class="shell"><div class="storyGrid">
    <div class="panel storyLead"><div class="eyebrow">ИСТОРИЯ</div><h3>От управления бизнесом — к системе, которая помогает собственнику думать яснее.</h3><p>BX создаётся не как классическая консалтинговая компания с красивыми обещаниями. На старте это компактная партнёрская модель: Сергей, Совет BX, существующий ресурс и внешние специалисты только под оплаченный проект.</p><div class="notice">Главная задача пилотной стадии — подтвердить спрос, цену, качество результата, доступность данных и реальную экономику первых двух проектов.</div></div>
    <div class="timeline">
      <div class="timelineStep"><div class="year">20+ лет</div><div><h3>Практика управления</h3><p>Опыт в фитнес-индустрии, операционном управлении, продажах, развитии сети и работе собственника.</p></div></div>
      <div class="timelineStep"><div class="year">2026</div><div><h3>Business X-Ray</h3><p>Сформирована методология диагностики, которая связывает деньги, продажи, операции, рынок, людей и риски.</p></div></div>
      <div class="timelineStep"><div class="year">2026</div><div><h3>Совет из 12 функций</h3><p>Финансы, коммерция, операции, рынок, данные, право, налоги, люди, инвестиции, внедрение и независимая проверка.</p></div></div>
      <div class="timelineStep"><div class="year">Сейчас</div><div><h3>Проверка продукта</h3><p>Первые платные диагностические пилоты, Boardroom, цифровые инструменты, CRM и рабочая панель собственника.</p></div></div>
    </div>
  </div></div></section>
  <section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">ПРИНЦИПЫ</div><h2>Чего BX не делает.</h2></div><p class="sectionIntro">Доверие важнее краткосрочной конверсии. Поэтому ограничения продукта сформулированы так же ясно, как и преимущества.</p></div><div class="roleGrid">
    ${[['Не гарантирует прибыль без данных','Мы обещаем качество процесса и доказательность, но не результат, который зависит от действий клиента.'],['Не прячет неопределённость','Факт, расчёт, предположение, внешние данные и неизвестное маркируются отдельно.'],['Не начинает масштабирование с веры','Если гипотезу можно проверить дешёвым пилотом, сначала проводится пилот.'],['Не считает презентацию внедрением','Эффект разделяется на найденный, утверждённый, внедрённый, реализованный и подтверждённый.']].map(x=>`<div class="panel roleCard"><div class="eyebrow">ОГРАНИЧЕНИЕ</div><h3>${x[0]}</h3><p>${x[1]}</p></div>`).join('')}
  </div></div></section>`;
}

function sergey(){
  setMeta('Сергей Савинов — предприниматель, соучредитель «С.С.С.Р.» и управляющий партнёр BX','Сергей Савинов — соучредитель сети «С.С.С.Р.», член правления Национального фитнес-сообщества и управляющий партнёр BX. Предприниматель и чемпион России по дрэг-рейсингу.');
  app.innerHTML = `
  <section class="pageHero shell"><div class="crumb"><a href="/">BX</a> / Сергей Савинов</div><div class="profileHero">
    <div class="panel profileVisual"><div class="profileMonogram" aria-hidden="true">СС</div><h2>Сергей<br>Савинов</h2><p>Предприниматель.<br>Соучредитель сети «С.С.С.Р.».<br>Член правления Национального фитнес-сообщества.<br>Управляющий партнёр BX.</p><div class="profileRole">Опыт собственника</div></div>
    <div class="panel profileContent"><div class="eyebrow">ПРЕДПРИНИМАТЕЛЬ И УПРАВЛЕНЕЦ</div><h1>Знает бизнес со стороны собственника.</h1><p class="lead">Сергей Савинов — соучредитель сети фитнес-клубов «С.С.С.Р.» и член правления Национального фитнес-сообщества. Его предпринимательская практика объединяет развитие клубного бизнеса, поставки оборудования Fiton / Power Trend и создание BX — системы поддержки решений собственника.</p><p class="muted">В центре этой работы — экономика проекта, продажи, команда и ответственность за вложенные деньги. В автоспорте Сергей выступает за Owl Garage; в 2026 году стал чемпионом России по дрэг-рейсингу в классе 4.5.</p>${actions('/contact','ОБСУДИТЬ ЗАДАЧУ','/projects','ПОСМОТРЕТЬ ПРОЕКТЫ')}</div>
  </div></section>
  <section class="section" aria-labelledby="industry-role-title"><div class="shell"><div class="panel storyLead"><div class="eyebrow">РОЛЬ В ОТРАСЛИ</div><h2 id="industry-role-title">В числе лидеров российской фитнес-индустрии.</h2><p>Сергей Савинов — представитель предпринимательской элиты российской фитнес-индустрии. За этим стоят опыт создания и развития сети «С.С.С.Р.» и работа в составе правления Национального фитнес-сообщества.</p><p>Национальное фитнес-сообщество объединяет операторов фитнес-отрасли России, представляет интересы профессионального сообщества и развивает диалог бизнеса с органами власти. Членство в правлении дополняет практический опыт Сергея отраслевым взглядом на задачи и перспективы рынка.</p><div class="actions"><a class="btn ghost" href="https://nationalfitness.ru/" target="_blank" rel="noopener noreferrer">Состав правления на сайте сообщества<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M4 3h9v9"/></svg></a></div></div></div></section>
  <section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">ПРЕДПРИНИМАТЕЛЬСКИЙ ПУТЬ</div><h2>Проекты, за которыми стоит практика.</h2></div><p class="sectionIntro">Клубный бизнес, оборудование и инструменты управления — три стороны опыта, который Сергей приносит в работу BX.</p></div><div class="roleGrid">
    <article class="panel roleCard"><div class="eyebrow">СОУЧРЕДИТЕЛЬ</div><h3>Сеть фитнес-клубов «С.С.С.Р.»</h3><p>Участие в создании и развитии Сети Спортивных Сооружений России. Практика сетевого бизнеса, где решения о продажах, расходах, команде и качестве сервиса связаны с экономикой каждого клуба.</p><p style="margin-top:16px"><a class="btn ghost" href="https://fithitcompany.ru/wp-content/uploads/2025/04/Spisok-uchastnikov-Plenarnogo-zasedaniya_16.04.pdf" target="_blank" rel="noopener noreferrer">Профиль на съезде отрасли, 2025<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M4 3h9v9"/></svg></a></p></article>
    <article class="panel roleCard"><div class="eyebrow">ОПЫТ РАЗВИТИЯ СЕТЕЙ</div><h3>Проекты «Зебры»</h3><p>В профессиональном пути Сергея — работа с сетью «Зебра». В материалах отраслевого съезда 2015 года он представлен как соучредитель и управляющий проектами «Зебры» и «С.С.С.Р.».</p><p style="margin-top:16px"><a class="btn ghost" href="https://www.sovsport.ru/lifestyle/articles/865829-v-moskve-sostojalsja-s-ezd-specialistov-po-fitnesu" target="_blank" rel="noopener noreferrer">Публикация «Советского спорта»<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M4 3h9v9"/></svg></a></p></article>
    <article class="panel roleCard"><div class="eyebrow">СОБСТВЕННЫЙ БИЗНЕС</div><h3>Fiton / Power Trend</h3><p>Поставки силового, кардио- и пилатес-оборудования для клубов. Задачи собственника здесь — ассортимент, закупки и логистика, ценообразование, продажи и сервис.</p><p style="margin-top:16px"><a class="btn ghost" href="/projects/fiton">Подробнее о направлении →</a></p></article>
    <article class="panel roleCard"><div class="eyebrow">УПРАВЛЯЮЩИЙ ПАРТНЁР</div><h3>BX — система решений собственника</h3><p>Проект объединяет предпринимательский опыт и анализ с помощью ИИ. Его задача — помочь собственнику разобраться в экономике бизнеса, проверить гипотезы и определить последовательность действий.</p><p style="margin-top:16px"><a class="btn ghost" href="/about">Как устроен BX →</a></p></article>
  </div></div></section>
  <section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">ПРАКТИКА В РАБОТЕ BX</div><h2>С какими вопросами к Сергею.</h2></div><p class="sectionIntro">Разговор начинается с конкретной ситуации в бизнесе и решения, которое предстоит принять.</p></div><div class="evidenceGrid">
    <article class="panel evidenceCard"><h3>Экономика бизнеса</h3><p>Почему рост выручки не превращается в прибыль, какие расходы требуют внимания и где бизнесу не хватает денег.</p></article>
    <article class="panel evidenceCard"><h3>Продажи и продукт</h3><p>Как связаны спрос, предложение, скидки и доходность. Какие изменения стоит проверить до масштабных вложений.</p></article>
    <article class="panel evidenceCard"><h3>Команда и исполнение</h3><p>Кто отвечает за решение, какие ресурсы нужны и как проверить, что изменения дали результат.</p></article>
  </div></div></section>
  <section class="section"><div class="shell"><div class="panel storyLead"><div class="eyebrow">АВТОСПОРТ · OWL GARAGE</div><h3>Чемпион России по дрэг-рейсингу.</h3><p>Более десяти лет Сергей участвует в дрэг-рейсинге. В сезоне 2026 года он завоевал титул чемпиона России в классе 4.5. Победа на заключительном этапе стала второй за сезон и определила итог чемпионата.</p><p>Автоспорт — отдельная важная часть его жизни: работа с командой, подготовка техники и личная ответственность за действия на трассе.</p><div class="actions"><a class="btn ghost" href="https://www.infosport.ru/news/10-09-2026-stali-izvestni-imena-chempionov-rdrc-2026-goda" target="_blank" rel="noopener noreferrer">Итоги чемпионата России 2026<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M4 3h9v9"/></svg></a></div></div></div></section>
  <section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">РОЛЬ В BX</div><h2>Что Сергей делает лично.</h2></div><p class="sectionIntro">Технология ускоряет анализ, но ключевое доверие и ответственность остаются человеческими.</p></div><div class="roleGrid">
    ${[['Формулирует вопрос собственника','Отделяет симптом от решения, которое действительно влияет на капитал и свободный денежный поток.'],['Проводит ключевые интервью','Собственник, генеральный директор, финансовый и коммерческий контур.'],['Защищает итоговое решение','Объясняет не только что делать, но и почему альтернативы слабее.'],['Имеет право отказаться','Проект не принимается, если клиент не даёт данные, полномочия или требует необоснованной гарантии.']].map(x=>`<div class="panel roleCard"><div class="eyebrow">ОТВЕТСТВЕННОСТЬ</div><h3>${x[0]}</h3><p>${x[1]}</p></div>`).join('')}
  </div></div></section>
  <section class="section"><div class="shell"><div class="panel ctaBand"><div><div class="eyebrow">ПРИНЦИП РАБОТЫ</div><h2>Сначала разобраться. Затем принимать решение.</h2></div><div><p>Обсудите ситуацию с Сергеем: что происходит в бизнесе, какой вопрос нужно решить и каких данных для этого не хватает.</p>${actions('/contact','ОБСУДИТЬ ЗАДАЧУ','/methodology','МЕТОД РАБОТЫ BX')}</div></div></div></section>`;
}

function products(){
  setMeta('Продукты BX','Полная диагностика, Совет BX, 90 дней изменений, партнёр собственника и цифровые инструменты.');
  app.innerHTML = pageHero('ПРОДУКТЫ','Начать с одного вопроса. Продолжить системой управления решениями.','Продуктовая лестница устроена так, чтобы не продавать клиенту больше, чем он готов доказать и внедрить.',actions('/contact','ОБСУДИТЬ ЗАДАЧУ','/tools','ОТКРЫТЬ ИНСТРУМЕНТЫ')) + `
  <section class="section"><div class="shell"><div class="productGrid">
    ${[
      ['01','Разбор одного управленческого решения','Согласованный вопрос, необходимые данные, варианты действий и риски. Объём, срок и стоимость фиксируются до начала работы.','/contact'],
      ['02','Business X-Ray','3–5 недель: данные, независимые заключения, карта потерь, риски и план на 90 дней.','/xray'],
      ['03','Совет BX','Проверка отдельной инвестиционной или управленческой гипотезы до запуска.','/board'],
      ['04','90 дней изменений','Управляемое внедрение с владельцами, условиями, контролем эффекта и критериями остановки.','/solutions/execution'],
      ['05','Партнёр собственника','Регулярный Boardroom и поддержка ключевых решений компании.','/solutions/operating-partner'],
      ['06','Аналитика и радар','Отраслевые сигналы, анализ компаний, лиды и инструменты собственника.','/tools']
    ].map(x=>`<a class="panel productCard" href="${x[3]}"><div class="n">${x[0]}</div><h3>${x[1]}</h3><p>${x[2]}</p><span class="arrow">Подробнее →</span></a>`).join('')}
  </div></div></section>`;
}

function projectsPage(){
  setMeta('Проекты BX','С.С.С.Р., НФС, Fiton Store и развитие продукта BX — с честным разделением аналитики, гипотез и реализованного результата.');
  app.innerHTML = pageHero('ПРОЕКТЫ','Что мы уже разбираем и строим.','Каждый проект маркируется по типу: действующая работа, публичный аналитический X-Ray или пилот собственного продукта.',actions('/contact','ОБСУДИТЬ СВОЙ ПРОЕКТ','/methodology','КАК МЫ РАБОТАЕМ')) + `
  <section class="section"><div class="shell"><div class="projectGrid">${projects.map(p=>`<a class="panel projectCard" href="/projects/${p.slug}"><div class="projectMeta"><span>${p.type}</span>${status(p.status,p.cls)}</div><h3>${p.title}</h3><p>${p.summary}</p><div class="projectLink">Открыть проект →</div></a>`).join('')}</div></div></section>`;
}

function projectDetail(slug){
  const p = projects.find(x=>x.slug===slug);
  if(!p) return notFound();
  setMeta(`${p.name} — проект BX`,p.summary);
  app.innerHTML = pageHero(p.name,p.title,p.summary,`<div class="actions">${status(p.status,p.cls)}<a class="btn ghost" href="/projects">ВСЕ ПРОЕКТЫ</a></div>`) + `
  <section class="section"><div class="shell"><div class="caseLayout">
    <aside class="panel caseAside"><div class="eyebrow">КАРТОЧКА ПРОЕКТА</div><h3>${p.name}</h3><p>${p.type}</p><div class="miniList"><div><b>Статус</b><br>${p.status}</div><div><b>Фокус</b><br>${p.tasks[0]}</div><div><b>Принцип</b><br>Эффект только после подтверждения</div></div></aside>
    <div class="caseBody">
      <div class="panel caseSection"><div class="eyebrow">ЧТО РАЗБИРАЕМ</div><h2>Система, а не отдельная функция.</h2>${scopeList(p.tasks)}</div>
      <div class="panel caseSection"><div class="eyebrow">КАКОЙ РЕЗУЛЬТАТ СОЗДАН</div><h2>Артефакты для решения собственника.</h2><p>Карта бизнеса, ключевые конфликты, независимая проверка, условия запуска, риски, план действий и формат контроля эффекта.</p></div>
      <div class="panel caseSection"><div class="eyebrow">ЧЕСТНАЯ ГРАНИЦА</div><h2>Что нельзя выдавать за факт.</h2><div class="warning">${p.caveat}</div></div>
      <div class="panel caseSection"><div class="eyebrow">СЛЕДУЮЩИЙ ШАГ</div><h2>От аналитики — к проверяемому пилоту.</h2><p>Следующий этап начинается только после согласования исходной точки, владельцев, данных и критериев остановки.</p>${actions('/contact','ОБСУДИТЬ ПОДОБНЫЙ ПРОЕКТ','/board','ПОСМОТРЕТЬ СОВЕТ BX')}</div>
    </div>
  </div></div></section>`;
}

function board(){
  setMeta('Совет BX — 12 независимых функций','Как Совет BX проверяет бизнес-гипотезы, фиксирует конфликты и формирует решение собственника.');
  const members = [
    ['01','Управляющий партнёр','Формулирует вопрос и собирает единое решение.'],['02','Финансы','Проверяет прибыль, деньги, устойчивость и исходную точку.'],['03','Коммерция','Спрос, цена, продажи, клиенты и рост.'],['04','Операции','Способность реально выполнить решение.'],['05','Рынок','Конкуренты, спрос, изменения и внешние ограничения.'],['06','Независимый критик','Ищет причины отказаться от привлекательной идеи.'],['07','Налоги и учёт','Налоговые и бухгалтерские последствия.'],['08','Люди и организация','Роли, мотивация, загрузка и зависимость от ключевых людей.'],['09','Инвестиции и сделки','Капитал, альтернативы, доходность и стоимость бизнеса.'],['10','Данные и доказательства','Качество источников, расчётов и предположений.'],['11','Право и регулирование','Договоры, обязательства, лицензии и репутационные риски.'],['12','Внедрение','План, владельцы, сроки, эффект и дисциплина исполнения.']
  ];
  app.innerHTML = pageHero('СОВЕТ BX','Одно решение. Двенадцать независимых взглядов.','Функции сначала формируют позиции независимо. Затем фиксируются конфликты, проводится критическая проверка и только после этого собственник получает итог.',actions('/contact','ВЫНЕСТИ ВОПРОС НА СОВЕТ','/methodology','МЕТОДОЛОГИЯ')) + `
  <section class="section"><div class="shell"><div class="boardGrid">${members.map(x=>`<div class="panel boardMember"><small>${x[0]}</small><h3>${x[1]}</h3><p>${x[2]}</p></div>`).join('')}</div></div></section>
  <section class="section"><div class="shell"><div class="panel redTeam"><div class="eyebrow">НЕЗАВИСИМАЯ ПРОВЕРКА</div><h3>Задача критического контура — не улучшить презентацию, а попытаться остановить плохое решение.</h3><p>Он проверяет экономику, качество данных, способность внедрить решение, юридические обязательства и максимальный downside.</p><div class="redList"><div><b>Финансовое veto</b><br><span class="muted">нет исходной точки или формулы</span></div><div><b>Veto данных</b><br><span class="muted">вывод стоит на гипотезах</span></div><div><b>Veto внедрения</b><br><span class="muted">нет владельца и полномочий</span></div></div></div></div></section>`;
}

function methodology(){
  setMeta('Методология BX','Доказательства, уровень уверенности, независимые заключения, конфликт, критическая проверка и решение.');
  app.innerHTML = pageHero('МЕТОДОЛОГИЯ','Уверенность должна быть доказуемой.','BX отделяет факт от расчёта и предположения, а найденный потенциал — от реально подтверждённого эффекта.',actions('/board','СОВЕТ BX','/tools','ИНСТРУМЕНТЫ')) + `
  <section class="section"><div class="shell"><div class="evidenceGrid">
    ${[['ФАКТ','Подтверждён первичным источником компании.'],['РАСЧЁТ','Получен понятной формулой из известных данных.'],['ВНЕШНИЕ ДАННЫЕ','Рынок, государственные реестры и публичные источники.'],['ПРЕДПОЛОЖЕНИЕ','Гипотеза, которую ещё нужно проверить.'],['ЭКСПЕРТНАЯ ОЦЕНКА','Профессиональная интерпретация, не замаскированная под факт.'],['НЕИЗВЕСТНО','Данных недостаточно — уверенный вывод запрещён.']].map(x=>`<div class="panel evidenceCard"><span class="evidenceTag">${x[0]}</span><h3>${x[0]}</h3><p>${x[1]}</p></div>`).join('')}
  </div></div></section>
  <section class="section"><div class="shell"><div class="sectionHead"><div><div class="eyebrow">ПОЛНЫЙ ЦИКЛ</div><h2>От вопроса до подтверждённого результата.</h2></div><p class="sectionIntro">Ни одна цифра эффекта не считается достигнутой до финансового подтверждения.</p></div><div class="methodFlow">${[['01','Постановка','цель, горизонт, бюджет, ограничения'],['02','Данные','качество источников и пробелы'],['03','Заключения','независимые позиции функций'],['04','Конфликт','расхождения и альтернативы'],['05','Проверка','возражения, veto, downside'],['06','Решение','условия, действия, эффект, review']].map(x=>`<div class="methodStep"><div class="n">${x[0]}</div><b>${x[1]}</b><span>${x[2]}</span></div>`).join('')}</div></div></section>`;
}

function tools(){
 setPagePhoto('automation');
 setMeta('Инструменты BX — демоверсии для бизнеса','Семь инструментов для собственника и четыре ИИ-помощника для команды. Примеры, видео и отчёты без регистрации.');
 const suite=[
  ['inbox','Обращения','Определите, кому передать запрос клиента. Проверьте приоритет и черновик ответа.','Какие обращения ждут проверки?'],
  ['docs','Документы','Загрузите тестовый счёт или договор. Сверьте сумму, срок и контрагента с оригиналом.','Какие реквизиты пропущены?'],
  ['knowledge','База знаний','Задайте вопрос о правилах компании. Откройте ответ вместе с фрагментом регламента.','Где не хватает источников?'],
  ['hiring','Массовый найм','Разберите опыт по тестовым анкетам. Получите вопросы для интервью без рейтинга соискателей.','Что уточнить на интервью?'],
  ['company','Компания и её рынок','Сравните рентабельность продаж с рынком на примере компании с вымышленным ИНН.','Кто ниже ориентира?','/company-check.html','Проверка по ИНН'],
  ['scan','Быстрая диагностика','Ответьте на восемь вопросов о бизнесе. Определите, что стоит проверить в первую очередь.','Какие сигналы повторяются?','/quick-scan','Пошаговая анкета'],
  ['result','Пример результата','Посчитайте, сколько денег можно высвободить из запасов и неоплаченных счетов.','Где остаются деньги?','/sample-report','Посмотреть разбор BX'],
  ['owner','Кабинет собственника','Сопоставьте план и факт. Посмотрите, какие направления отстают и кто за них отвечает.','Какие направления в зоне риска?','/portal-demo','Обзор кабинета'],
  ['boardroom','Boardroom','Ведите реестр решений. Назначьте ответственного, задайте срок и проверьте исполнение.','У каких решений прошёл срок?'],
  ['radar','BX-радар','Проверьте рыночный сигнал. Узнайте, каких сведений о событии не хватает для разговора с клиентом.','Какие сигналы проверить?'],
  ['crm','CRM · Сделки','Добавьте сделку, измените её этап и назначьте следующий контакт. Проверьте сроки и сумму открытых сделок.','Какие контакты просрочены?']
 ];
 const drawCards=(first,end)=>`<div class="bxTools ${first===8?'bxThree':''}">
   ${suite.slice(first,end).map(([id,name,desc,question,original,caption],j)=>`<article class="bxItem item${j+first}">
    <a class="bxMain" href="/tools/demo#${id}"><img width="472" height="280" src="/bx-demo/media/${id}.webp" alt=""><h2>${name}</h2><p>${desc}</p></a>
    <a class="bxTry" href="/tools/demo#${id}" aria-label="Попробовать инструмент «${name}»">Попробовать</a>
    <div class="bxFilms">${[['guide','Как пользоваться'],['report','Как читать отчёт']].map(([type,title])=>`<a href="/tools/demo#${id}/${type}" class="bxWatch" data-clip="${type}" data-pick="${j+first}" aria-label="${name}. ${title}, 30 секунд"><i></i>${title}<span>0:30</span></a>`).join('')}</div>
    <a class="bxSample" href="/tools/demo#reports/${id}/samples">${question}</a>
    ${original?`<a class="bxSource" href="${original}">${caption}<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M4 3h9v9"/></svg></a>`:''}
   </article>`).join('')}
  </div>`;
 app.innerHTML = `<link rel="stylesheet" href="/bx-demo/catalog.css?v=2">
 <section class="shell bxShelf" id="instruments">
  <div class="bxIntro">
   <div><div class="eyebrow">Инструменты для бизнеса</div>
    <h1>Инструменты BX</h1>
    <p>Семь основных инструментов для диагностики бизнеса, управления и продаж. Попробуйте их на примерах и посмотрите, как меняется отчёт.</p>
   </div>
   <div class="bxIntroActions"><a class="btn primary" href="/tools/demo">Открыть общую панель</a></div>
  </div>
  <div class="bxJump" role="navigation" aria-label="Разделы каталога">
   <a href="#diagnostics">Диагностика и управление <b>4</b></a><a href="#sales">Решения и продажи <b>3</b></a><a href="#support">ИИ-помощники <b>4</b></a>
  </div>
  <div class="bxGroup" id="diagnostics"><h2>Диагностика и управление</h2>${drawCards(4,8)}</div>
  <div class="bxGroup" id="sales"><h2>Решения и продажи</h2>${drawCards(8,11)}</div>
  <div class="bxGroup" id="support"><h2 id="assistants">ИИ-помощники для команды</h2>${drawCards(0,4)}</div>
  <div class="bxPrivacy"><p><b>Демо работает в браузере.</b> Используйте только вымышленные данные. Введённые материалы удалятся при выходе, обновлении страницы или через 15 минут бездействия.</p>
   <a class="btn ghost" href="/contact">Обсудить внедрение</a></div>
  <dialog id="bxFilm" aria-labelledby="bxFilmTitle"></dialog>
 </section>`;
  if(serverRender)return;
  const film=document.getElementById('bxFilm');
  if(!film||typeof film.showModal!=='function')return;
  film.addEventListener('close',()=>film.replaceChildren());
  document.querySelectorAll('.bxWatch').forEach(a=>a.addEventListener('click',e=>{
    if(e.ctrlKey||e.shiftKey||e.metaKey||e.altKey||e.button!==0)return;
    const [id,name]=suite[Number(a.dataset.pick)];
    const type=a.dataset.clip==='report'?'report':'guide';
    const url='/bx-demo/media/'+id+'-'+type;
    const target=type==='guide'?id:'reports/'+id+'/samples';
    e.preventDefault();
    film.innerHTML=`<div class="bxFilmHeading"><h3 id="bxFilmTitle">${name} · ${type==='guide'?'Как пользоваться':'Как читать отчёт'}</h3><button aria-label="Закрыть" type="button">×</button></div>
     <video controls playsinline autoplay poster="${url}.jpg" src="${url}.mp4" aria-labelledby="bxFilmTitle"></video>
     <div class="bxFilmActions"><a href="/tools/demo#${target}" class="btn primary">${type==='guide'?'Попробовать':'Открыть отчёт'}</a><a class="btn ghost" href="/contact?tool=${id}">Обсудить внедрение</a><a class="bxSave" href="${url}.mp4" download>Скачать MP4</a></div>`;
    film.querySelector('button').onclick=()=>film.close();
    film.showModal();
    window.bxToolStats?.video(film.querySelector('video'),id,type);
  }));
}


function intelligence(){
  setPagePhoto('reporting');
  setMeta('Аналитика BX — расходы, прибыль и решения собственника','Практические разборы о сокращении затрат, росте прибыли и движении денег. Источники, расчёты и ограничения каждого вывода.');
  const items=publicArticles();
  app.innerHTML = pageHero('АНАЛИТИКА','Вопросы бизнеса — с разбором по существу.','Расходы, прибыль, денежные разрывы и решения собственника. Материалы с источниками, примерами и понятным следующим шагом.') + `<section class="section noLine"><div class="shell"><div class="articleGrid">${items.length ? articleCards(items) : '<div class="panel articleEmpty"><h2>Материалы временно недоступны</h2><p>Попробуйте открыть страницу позже или напишите свой вопрос редакции BX.</p><a class="btn ghost" href="/contact">Задать вопрос</a></div>'}</div></div></section>`;
}

function articleDetail(slug){
  const article=publicArticles().find(a=>a.slug===slug);
  if(!article) return notFound();
  setPagePhoto(articleVisualKey(article));
  setMeta(`${article.title} — BX`,article.summary || 'Практический разбор BX для собственника бизнеса.');
  const sourceRows=(Array.isArray(article.sources)?article.sources:[]).filter(s=>safeSourceUrl(s.url));
  const solutionHref=['/solutions/cash-flow','/solutions/cost-reduction','/solutions/profit-growth'].includes(article.relatedSolution) ? article.relatedSolution : '/contact';
  app.innerHTML=`<article class="shell editorialArticle"><header class="editorialHeader"><div class="crumb"><a href="/">BX</a> / <a href="/intelligence">Аналитика</a></div><div class="eyebrow">${escapeHtml(article.category || 'Решения собственника')} · ${article.kind==='news'?'НОВОСТЬ С РАЗБОРОМ':'ПРАКТИЧЕСКИЙ РАЗБОР'}</div><h1>${escapeHtml(article.title)}</h1><p class="lead">${escapeHtml(article.summary)}</p><div class="articleByline"><span>${escapeHtml(article.author || 'Редакция BX')}</span><span>Опубликовано: <time datetime="${escapeHtml(article.publishedAt)}">${escapeHtml(dateLabel(article.publishedAt))}</time></span>${article.updatedAt && Date.parse(article.updatedAt)>Date.parse(article.publishedAt)?`<span>Обновлено: <time datetime="${escapeHtml(article.updatedAt)}">${escapeHtml(dateLabel(article.updatedAt))}</time></span>`:''}</div></header>${editorialPhoto(articleVisualKey(article),{eager:true,full:true})}<div class="editorialLayout"><div class="articleBody panel">${(Array.isArray(article.sections)?article.sections:[]).map(section=>`<section class="articleSection"><h2>${escapeHtml(section.heading)}</h2>${(Array.isArray(section.paragraphs)?section.paragraphs:[]).map(p=>`<p>${escapeHtml(p)}</p>`).join('')}${Array.isArray(section.bullets)&&section.bullets.length?`<ul>${section.bullets.map(p=>`<li>${escapeHtml(p)}</li>`).join('')}</ul>`:''}${section.table&&Array.isArray(section.table.headers)&&Array.isArray(section.table.rows)?`<div class="articleTableWrap" tabindex="0" role="region" aria-label="Таблица: ${escapeHtml(section.heading)}"><table><thead><tr>${section.table.headers.map(c=>`<th scope="col">${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${section.table.rows.map(row=>`<tr>${(Array.isArray(row)?row:[]).map(c=>`<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:''}</section>`).join('')}<section class="articleSection articleLimits"><h2>Границы вывода</h2><ul>${(Array.isArray(article.limitations)&&article.limitations.length?article.limitations:['Материал носит общий аналитический характер. Решение по конкретной компании требует проверки её данных и условий.']).map(p=>`<li>${escapeHtml(p)}</li>`).join('')}</ul></section><section class="articleSection articleSources"><h2>Источники и проверка</h2>${sourceRows.length?`<ol>${sourceRows.map(source=>`<li><a href="${escapeHtml(safeSourceUrl(source.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title || source.publisher || source.url)}</a>${source.publisher?`<span> · ${escapeHtml(source.publisher)}</span>`:''}${source.checkedAt?`<small>Проверено: ${escapeHtml(dateLabel(source.checkedAt))}</small>`:''}</li>`).join('')}</ol>`:'<p>Методический разбор редакции BX. Расчёты и допущения приведены в тексте.</p>'}</section></div><aside class="panel articleAside"><div class="eyebrow">ПРИМЕНИТЬ К СВОЕЙ КОМПАНИИ</div><h2>Сформулируйте один вопрос.</h2><p>Обсудим задачу, необходимые данные и границы работы. Условия разбора согласуем до начала проекта.</p><a class="btn primary" href="/contact">Обсудить задачу</a><a class="articleRelated" href="${solutionHref}">Как проходит работа</a><a class="articleRelated" href="/intelligence">Все материалы BX</a></aside></div></article>`;
}

function privacy(){
  setMeta('Обращения и персональные данные — BX','Какие данные передаются через форму BX, для чего они используются и как связаться по вопросам обработки обращения.');
  app.innerHTML=pageHero('ДАННЫЕ И ОБРАЩЕНИЯ','Как мы используем данные вашего обращения.','Форма нужна для ответа на ваш вопрос и обсуждения возможной работы.')+`<section class="section noLine"><div class="shell policyWrap panel"><h2>Что вы передаёте</h2><p>Имя, выбранный контакт — электронную почту или телефон — и текст вопроса. Название компании, ИНН, роль и формат работы можно указать по желанию. Пожалуйста, не отправляйте через общую форму пароли, банковские реквизиты или документы с данными третьих лиц.</p><h2>Для чего используются данные</h2><p>Для регистрации обращения, ответа по указанному контакту, уточнения задачи и согласования следующего шага. Согласие на ответ не означает подписку на рекламную рассылку.</p><h2>Учёт работы сайта</h2><p>Сайт учитывает открытия страниц и действия в агрегированном виде. В счётчик не передаются текст вашего вопроса, контакты и ИНН. Для оценки источника обращения могут сохраняться ограниченные метки перехода; они не должны содержать персональные данные.</p><p>Чтобы исключить повторы, сайт создаёт случайный код браузера, действующий до 90 дней. Для каждого инструмента мы учитываем открытие, просмотр видео, получение результата в демоверсии и сохранение заявки. Статистика хранится до 90 дней с хешем кода, без содержимого демоверсии и контактных данных. Название выбранного инструмента сохраняется в заявке.</p><h2>Контакт по вопросам данных</h2><p>Управляющий партнёр BX — Сергей Савинов. По вопросам обращения, уточнения или удаления переданных данных напишите на <a href="mailto:sv@savinov.club">sv@savinov.club</a>. Укажите контакт, с которого обращались, и номер обращения, если он сохранился.</p><p class="muted">Информация о странице обновлена 14 декабря 2026 года. Условия передачи документов и работы с конфиденциальными данными согласуются отдельно перед проектом.</p><a class="btn ghost" href="/contact">Вернуться к обращению</a></div></section>`;
}

function contact(){
  setMeta('Связаться с BX','Оставить заявку на диагностику бизнеса или проверку управленческой гипотезы.');
  app.innerHTML = pageHero('ЗАПРОСИТЬ РАЗБОР','Начните с вопроса, который нельзя решить ещё одной планёркой.','Опишите вопрос и оставьте контакт. Название компании и ИНН можно добавить позже.') + `
  <section class="section noLine"><div class="shell"><div class="contactLayout">
    <div class="panel contactIntro"><div class="eyebrow">КАК НАЧАТЬ</div><h2>Три шага до содержательного разговора.</h2><p>Заявка не означает автоматическую продажу проекта. Сначала BX проверяет, есть ли задача, данные и основания двигаться дальше.</p><div class="contactSteps"><div><i>1</i><span><b>Ваш вопрос</b><br><span class="muted">что происходит и какое решение нужно принять</span></span></div><div><i>2</i><span><b>Короткое обсуждение</b><br><span class="muted">уточняем задачу и необходимые данные</span></span></div><div><i>3</i><span><b>Согласованный формат</b><br><span class="muted">объём, сроки, стоимость и границы результата</span></span></div></div></div>
    <form class="panel contactForm" id="leadForm"><div class="eyebrow">ЗАЯВКА</div><div class="formGrid"><label>Компания <span class="optional">необязательно</span><input id="company" maxlength="200" placeholder="Название компании"></label><label>ИНН <span class="optional">необязательно</span><input id="inn" inputmode="numeric" maxlength="12" placeholder="10 или 12 цифр, если известен"></label><label>Ваше имя<input id="contactName" required autocomplete="name" maxlength="120" placeholder="Как к вам обращаться"></label><label>Ваша роль<input id="role" maxlength="120" placeholder="Собственник / директор / финансовый руководитель"></label><label>Email<input id="email" type="email" autocomplete="email" maxlength="254" placeholder="Для ответа на ваш вопрос"></label><label>Телефон<input id="phone" type="tel" autocomplete="tel" maxlength="40" placeholder="Можно указать вместо email"></label><label>Инструмент BX <span class="optional">необязательно</span><select id="toolChoice"><option value="">Общий вопрос</option></select></label><label>Формат<select id="request"><option>Разбор одного управленческого решения</option><option>Полная диагностика бизнеса</option><option>Экспертный разбор компании и рынка</option><option>Проверка отдельного решения</option><option>90 дней изменений</option><option>Партнёр собственника</option></select></label></div><label>Главный вопрос<textarea id="note" rows="5" required maxlength="5000" placeholder="Что происходит и какое решение вы хотите принять?"></textarea></label><label class="consentRow"><input id="consent" type="checkbox" required><span>Разрешаю использовать указанные данные для ответа на мой вопрос. <a href="/privacy" target="_blank" rel="noopener">Информация об обработке данных</a>.</span></label><p class="formNote">Согласие не включает рекламную рассылку. Можно также написать напрямую: <a href="mailto:sv@savinov.club">sv@savinov.club</a>.</p><button class="btn primary" type="submit">ОТПРАВИТЬ ЗАЯВКУ</button><div id="formState" aria-live="polite"></div></form>
  </div></div></section>`;
  if(serverRender) return;
  const form = document.getElementById('leadForm');
  let submissionKey=crypto.randomUUID();
  form.addEventListener('input',()=>{submissionKey=crypto.randomUUID();});
  const initial=new URLSearchParams(location.search);
  const choice=document.getElementById('toolChoice');
  let group;
  for(const item of window.bxInstruments||[]){
    if(group?.label!==item.group){
      group=document.createElement('optgroup');
      group.label=item.group;
      choice.append(group);
    }
    const selected=item.id===initial.get('tool');
    group.append(new Option(item.name,item.id,selected,selected));
  }
  document.getElementById('company').value=initial.get('company')||'';
  document.getElementById('inn').value=(initial.get('inn')||'').replace(/\D/g,'').slice(0,12);
  const reportId=/^[a-f0-9-]{36}$/.test(initial.get('report')||'')?initial.get('report'):'';
  if(reportId){
    document.getElementById('request').value='Экспертный разбор компании и рынка';
    try{
      const context=JSON.parse(sessionStorage.getItem('bx_report_context')||'null');
      if(context && context.reportId===reportId && context.inn===document.getElementById('inn').value && Date.now()-context.at<1800000){
        document.getElementById('note').value=String(context.note||'').slice(0,5000);
      }
    }catch(e){}
  }

  form.addEventListener('submit',async(e)=>{
    e.preventDefault();
    const button=form.querySelector('button'); const box=document.getElementById('formState');
    button.disabled=true; button.textContent='ОБРАБАТЫВАЕМ...'; box.innerHTML='';
    try{
      const email=document.getElementById('email').value.trim();
      const phone=document.getElementById('phone').value.trim();
      if(!email && !phone) throw new Error('Укажите email или телефон для ответа.');
      const contactName=document.getElementById('contactName').value.trim();
      if(!contactName) throw new Error('Укажите, как к вам обращаться.');
      const inn=document.getElementById('inn').value.trim();
      if(inn && !/^(?:\d{10}|\d{12})$/.test(inn)) throw new Error('Укажите ИНН из 10 или 12 цифр либо оставьте поле пустым.');
      if(!document.getElementById('consent').checked) throw new Error('Подтвердите использование данных для ответа.');
      const response=await fetch('/api/leads',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({submissionKey,reportId,...(choice.value?{toolId:choice.value,toolVisitor:window.bxToolStats?.visitor()}:{}),consent:true,consentVersion:'2026-12-03',attribution:typeof window.bxAttribution==='function'?window.bxAttribution():undefined,is_test:window.bxTrafficIsTest?.()===true,email,phone,contactName:document.getElementById('contactName').value,company:document.getElementById('company').value,inn:document.getElementById('inn').value,contactRole:document.getElementById('role').value,request:document.getElementById('request').value,note:document.getElementById('note').value,source:'Основной сайт BX',sourceType:'Сайт'})});
      const data=await response.json(); if(!response.ok||!data.ok) throw new Error(data.error||'Не удалось отправить заявку');
      const message=document.createElement('div'); message.className='formSuccess';
      message.textContent='Обращение сохранено. Номер: '+data.requestId+'. Мы ответим по указанному контакту.'; box.replaceChildren(message); form.reset(); submissionKey=crypto.randomUUID();
    }catch(err){const warning=document.createElement('div');warning.className='warning';warning.textContent=err.message;box.replaceChildren(warning);}
    finally{button.disabled=false;button.textContent='ОТПРАВИТЬ ЗАЯВКУ';}
  });
}

const scanQuestions = [
  ['Что сейчас беспокоит больше всего?',['Прибыль','Деньги на счетах','Продажи','Рост']],
  ['Как меняется выручка?',['Снижается','Почти не меняется','Растёт умеренно','Растёт быстро']],
  ['Как часто не хватает денег на текущие платежи?',['Часто','Иногда','Редко','Практически никогда']],
  ['Насколько понятно, какие направления действительно прибыльны?',['Практически непонятно','Есть примерная картина','Понятно по основным направлениям','Понятно регулярно и подробно']],
  ['Насколько бизнес зависит от личного участия собственника?',['Очень сильно','Сильно','Умеренно','Незначительно']],
  ['Насколько прозрачна работа отдела продаж?',['Почти не видна','Видна частично','В основном понятна','Полностью прозрачна']],
  ['Есть ли у руководителей понятные показатели результата?',['Нет','Только у части','У большинства','Да, связаны с результатом бизнеса']],
  ['Есть ли единый список главных изменений?',['Нет','Есть, но без ответственных','Есть ответственные','Есть контроль результата']]
];
let scanStep=0, scanAnswers=[];
function scan(){scanStep=0;scanAnswers=[];drawScan();}
function drawScan(){
  setMeta('Быстрая диагностика BX','Предварительная диагностика зон внимания бизнеса.');
  if(scanStep>=scanQuestions.length) return scanResult();
  const [q,opts]=scanQuestions[scanStep];
  app.innerHTML=`<section class="scanWrap"><div class="scanHead"><div><div class="eyebrow">БЫСТРАЯ ДИАГНОСТИКА</div><div class="muted">Предварительная оценка без регистрации</div></div><b>${scanStep+1} из ${scanQuestions.length}</b></div><div class="progress"><i style="width:${scanStep/scanQuestions.length*100}%"></i></div><div class="question">${q}</div><div class="options">${opts.map((o,i)=>`<div class="option" data-i="${i}">${o}<small>выбрать</small></div>`).join('')}</div><div class="scanControls"><button class="btn ghost" id="back" ${scanStep===0?'disabled':''}>← Назад</button><button class="btn primary" id="next">Далее →</button></div><div class="micro">Результат показывает направления для проверки, а не заменяет полноценную диагностику.</div></section>`;
  if(serverRender) return;
  document.querySelectorAll('.option').forEach(el=>el.onclick=()=>{document.querySelectorAll('.option').forEach(x=>x.classList.remove('on'));el.classList.add('on')});
  document.getElementById('next').onclick=()=>{const e=document.querySelector('.option.on');if(!e)return alert('Выберите вариант');scanAnswers[scanStep]=+e.dataset.i;scanStep++;drawScan()};
  document.getElementById('back').onclick=()=>{if(scanStep>0){scanStep--;drawScan()}};
}
function scanResult(){
  const avg=scanAnswers.reduce((a,b)=>a+b,0)/(scanAnswers.length*3);
  const overall=avg>.72?['В целом устойчиво','good']:avg>.45?['Требует внимания','warn']:['Есть заметные риски','bad'];
  const items=[scanAnswers[2]<=1?['Денежный поток','Деньги могут застревать внутри бизнеса','bad']:['Денежный поток','Существенных тревожных сигналов пока не видно','good'],scanAnswers[4]<=1?['Зависимость от собственника','Слишком много решений проходят через владельца','warn']:['Зависимость от собственника','Управление выглядит достаточно распределённым','good'],scanAnswers[5]<=1?['Продажи','Нужно повысить прозрачность воронки и причин потерь','warn']:['Продажи','Картина выглядит достаточно прозрачной','good']];
  app.innerHTML=`<section class="scanWrap" style="width:min(1050px,calc(100% - 40px))"><div class="eyebrow">РЕЗУЛЬТАТ БЫСТРОЙ ДИАГНОСТИКИ</div><div class="resultSimple" style="margin-top:18px"><div class="panel resultCard"><div class="eyebrow">ОБЩАЯ КАРТИНА</div><div class="resultState">${overall[0]}</div>${state(overall[0],overall[1])}<p class="muted">Это не оценка компании по баллам. Это указатель, какие зоны стоит проверить глубже.</p></div><div class="panel pathVisual"><div class="eyebrow">КУДА СМОТРЕТЬ ПЕРВЫМ</div><div class="priorityList">${items.map(x=>`<div class="priority"><i style="background:var(--${x[2]==='bad'?'bad':x[2]==='warn'?'warn':'good'})"></i><div><b>${x[0]}</b><div class="muted">${x[1]}</div></div></div>`).join('')}</div></div></div>${actions('/company-check.html','ПРОВЕРИТЬ КОМПАНИЮ','/contact?tool=scan','ОБСУДИТЬ РЕЗУЛЬТАТ')}</section>`;
}

function report(){
  setMeta('Пример результата BX','Демонстрация структуры результата Business X-Ray.');
  app.innerHTML=pageHero('ПРИМЕР РЕЗУЛЬТАТА','Как выглядит итог без перегруза цифрами.','Демонстрационный пример показывает структуру: главная проблема, причина, решение и ограничения.',actions('/contact','ЗАПРОСИТЬ ДИАГНОСТИКУ','/methodology','МЕТОДОЛОГИЯ'))+`<section class="section"><div class="shell"><div class="reportHero"><div class="panel reportCard"><div class="eyebrow">ОБЩАЯ КАРТИНА</div><h2 style="font-size:36px;margin:10px 0 18px">Бизнес прибыльный, но денег становится меньше</h2><div class="summaryList"><div class="summaryItem"><b>Главная причина</b><span>деньги находятся в запасах и неоплаченных счетах клиентов</span></div><div class="summaryItem"><b>Вторая проблема</b><span>скидки снижают прибыль сильнее, чем видно по выручке</span></div><div class="summaryItem"><b>Ограничение</b><span>часть решений нельзя масштабировать без проверки спроса</span></div></div></div><div class="panel reportCard"><div class="eyebrow">ПЕРВЫЕ ДЕЙСТВИЯ</div><div class="summaryList"><div class="summaryItem"><b>1. Освободить деньги</b><span>пересмотреть нормативы закупки и сроки оплаты</span></div><div class="summaryItem"><b>2. Ограничить скидки</b><span>ввести границы и проверку исключений</span></div><div class="summaryItem"><b>3. Проверить цену</b><span>провести ограниченный тест, а не менять всем сразу</span></div></div></div></div></div></section>`;
}

function portal(){
  setMeta('Кабинет собственника BX — демо','Демонстрация рабочего кабинета собственника.');
  app.innerHTML=`<div class="portalShell"><aside class="portalSide"><b>BX · КАБИНЕТ СОБСТВЕННИКА</b><a class="active">Обзор</a><a>Карта бизнеса</a><a>Главные выводы</a><a>Решения</a><a>Изменения</a><a>Риски</a><a>Документы</a><a href="/">← На сайт</a></aside><main class="portalMain"><div class="portalTop"><div><div class="eyebrow">ДЕМОНСТРАЦИОННАЯ КОМПАНИЯ</div><h1>Что требует внимания сейчас</h1></div></div><div class="portalGrid"><div class="panel portalCard"><div class="eyebrow">СОСТОЯНИЕ БИЗНЕСА</div><div class="healthList">${[['Финансы','устойчиво',78,'good'],['Продажи','внимание',58,'warn'],['Операции','устойчиво',82,'good'],['Денежный поток','риск',44,'bad'],['Команда','внимание',61,'warn'],['Рынок','устойчиво',74,'good']].map(x=>`<div class="healthRow"><span>${x[0]}</span><div class="bar"><i style="width:${x[2]}%;background:var(--${x[3]})"></i></div><b style="color:var(--${x[3]})">${x[1]}</b></div>`).join('')}</div></div><div class="panel portalCard"><div class="eyebrow">ТРИ РЕШЕНИЯ</div><div class="decisionList"><div class="decisionItem"><b>Освободить деньги из запасов</b><span>В работе · операционный директор</span></div><div class="decisionItem"><b>Проверить новые правила скидок</b><span>Пилот · результат через 14 дней</span></div><div class="decisionItem"><b>Передать часть решений команде</b><span>Подготовка · нужны границы полномочий</span></div></div></div></div></main></div>`;
}

const problemSolutions={
  'cash-flow':{title:'Выручка есть, денег не хватает',description:'Разбор денежного потока, причин кассовых разрывов, дебиторской задолженности и денег в запасах.',question:'Где остаются деньги и какие платежи создают разрыв?',data:['Движение денег и остатки по счетам','План платежей и обязательств','Задолженность покупателей и поставщиков','Запасы, авансы и сроки оборота'],output:['Карта причин нехватки денег','Несколько сценариев поступлений и платежей','Приоритет действий с ограничениями и рисками'],limit:'Изменение графика платежей не исправляет убыточную экономику. Проверяем и движение денег, и причины финансового результата.'},
  'cost-reduction':{title:'Как сократить расходы без потери результата',description:'Проверка затрат организации: структура расходов, причины роста, варианты экономии и последствия для продаж и качества.',question:'Какие расходы можно изменить и что произойдёт с бизнесом?',data:['Расходы по статьям и направлениям','Объём выпуска или оказанных услуг','Условия договоров и закупок','Загрузка людей, помещений и оборудования'],output:['Расходы для приоритетной проверки','Варианты изменений с оценкой последствий','План проверки экономии на ограниченном участке'],limit:'Расчётный потенциал становится экономией только после внедрения и подтверждения. Сокращение затрат может ухудшить качество, продажи или устойчивость.'},
  'profit-growth':{title:'Как увеличить прибыль действующего бизнеса',description:'Разбор прибыли по продуктам и направлениям: цены, скидки, переменные затраты, структура продаж и ограничение мощности.',question:'Какие продажи создают прибыль, а какие только увеличивают оборот?',data:['Продажи по продуктам, клиентам и каналам','Цены, скидки и возвраты','Переменные и постоянные затраты','Ограничения мощности и оборотных денег'],output:['Проверенная экономика выбранного направления','Сценарии цены, объёма и структуры продаж','Условия небольшого теста и показатели контроля'],limit:'Рост прибыли не гарантируется. Предложения проверяются на данных компании, реакции клиентов и возможности выполнить изменение.'}
};
function solution(slug){
  const problem=problemSolutions[slug];
  if(problem){
    setMeta(`${problem.title} — BX`,problem.description);
    app.innerHTML=pageHero('ЗАДАЧА СОБСТВЕННИКА',problem.title,problem.description,actions('/contact','ОБСУДИТЬ ЗАДАЧУ','/intelligence','ПОСМОТРЕТЬ РАЗБОРЫ'))+`<section class="section noLine"><div class="shell"><div class="panel firstFormat"><div><div class="eyebrow">ПЕРВЫЙ ФОРМАТ</div><h2>Разбор одного управленческого решения</h2><p class="lead">${problem.question}</p></div><div><p>Начинаем с короткого обсуждения. Затем согласуем вопрос, исходные данные, состав специалистов, срок и стоимость. В результате — выводы с основаниями, варианты действий и границы применимости.</p><p>Формат открыт для разных отраслей. Если для задачи нужна узкая отраслевая экспертиза, её участие согласуется отдельно.</p></div></div><div class="solutionGrid"><section class="panel solutionBlock"><h2>Что понадобится</h2><ul>${problem.data.map(x=>`<li>${x}</li>`).join('')}</ul><p class="muted">Список уточняется после первой встречи. Не отправляйте конфиденциальные документы через общую форму.</p></section><section class="panel solutionBlock"><h2>Что получит собственник</h2><ul>${problem.output.map(x=>`<li>${x}</li>`).join('')}</ul><p class="muted">Рекомендации привязаны к данным, ответственным и условиям проверки.</p></section></div><div class="editorialNote"><b>Что важно учесть</b><p>${problem.limit}</p></div>${actions('/contact','ОБСУДИТЬ СВОЮ СИТУАЦИЮ','/products','ФОРМАТЫ РАБОТЫ')}</div></section>`;
    return;
  }
  const data={xray:['Полная диагностика бизнеса','3–5 недель: данные, независимые заключения, карта потерь, риски и план на 90 дней.'],execution:['90 дней изменений','Диагностика превращается в управляемую программу: владельцы, сроки, условия, риски и подтверждение эффекта.'],'operating-partner':['Партнёр собственника','Регулярная работа с ключевыми решениями, реестром решений и контролем исполнения.']};
  const x=data[slug];
  if(!x) return notFound();
  setMeta(`${x[0]} — BX`,x[1]);
  app.innerHTML=pageHero('РЕШЕНИЕ',x[0],x[1],actions('/contact','ОБСУДИТЬ ФОРМАТ','/products','ВСЕ ПРОДУКТЫ'))+`<section class="section"><div class="shell"><div class="methodFlow">${[['01','Исходная точка','факт и данные'],['02','Решения','приоритет и условия'],['03','Владельцы','кто отвечает'],['04','Ритм','еженедельный контроль'],['05','Риски','условия остановки'],['06','Эффект','подтверждение деньгами']].map(x=>`<div class="methodStep"><div class="n">${x[0]}</div><b>${x[1]}</b><span>${x[2]}</span></div>`).join('')}</div></div></section>`;
}

function notFound(){
  window.BX_PAGE_NOT_FOUND=true;
  setMeta('Страница не найдена — BX','Запрошенная страница не найдена. Откройте главную или аналитику BX.');
  app.innerHTML=pageHero('404','Страница не найдена.','Вернитесь на главную или откройте карту проекта.',actions('/','НА ГЛАВНУЮ','/projects','ПРОЕКТЫ'));
}

const routes={
  '/':home,'/about':about,'/sergey-savinov':sergey,'/products':products,'/projects':projectsPage,'/board':board,'/methodology':methodology,'/tools':tools,'/intelligence':intelligence,'/contact':contact,'/privacy':privacy,'/quick-scan':scan,'/sample-report':report,'/portal-demo':portal,'/xray':()=>solution('xray')
};
const articlePathSlug = /^\/intelligence\/[a-z0-9-]+$/.test(path) ? path.split('/').pop() : '';
const needsArticleData = !Array.isArray(window.BX_ARTICLES) || Boolean(articlePathSlug && !window.BX_ARTICLES.some(a => a.slug===articlePathSlug && Array.isArray(a.sections)));
const preserveInitialContent = !serverRender && needsArticleData && app.innerHTML.trim() && (path==='/' || path==='/intelligence' || Boolean(articlePathSlug));
if(!preserveInitialContent){
if(routes[path]) routes[path]();
else if(/^\/projects\/[a-z0-9-]+$/.test(path)) projectDetail(path.split('/').pop());
else if(/^\/solutions\/[a-z0-9-]+$/.test(path)) solution(path.split('/').pop());
else if(/^\/intelligence\/[a-z0-9-]+$/.test(path)) articleDetail(path.split('/').pop());
else if(path.startsWith('/demo/')||path==='/crm-demo') app.innerHTML='';
else notFound();
}

const toggle=document.getElementById('menuToggle');
const menu=document.getElementById('mainMenu');
if(toggle&&menu){toggle.addEventListener('click',()=>{const open=menu.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'×':'☰';});menu.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>menu.classList.remove('open')));}



if(!serverRender && needsArticleData && (path==='/' || path==='/intelligence' || Boolean(articlePathSlug))){
  const endpoint=articlePathSlug ? '/api/intelligence?slug='+encodeURIComponent(articlePathSlug) : '/api/intelligence';
  fetch(endpoint,{headers:{Accept:'application/json'}}).then(r=>r.ok?r.json():Promise.reject()).then(data=>{
    if(!data.ok) return;
    if(articlePathSlug){
      const candidates=data.article ? [data.article] : Array.isArray(data.articles) ? data.articles : [];
      const full=candidates.find(a=>a && a.slug===articlePathSlug && a.review?.status==='approved' && Array.isArray(a.sections));
      if(!full) return;
      const previous=Array.isArray(window.BX_ARTICLES)?window.BX_ARTICLES:[];
      window.BX_ARTICLES=[...previous.filter(a=>a.slug!==articlePathSlug),full];
      articleDetail(articlePathSlug);
    }else{
      if(!Array.isArray(data.articles)) return;
      window.BX_ARTICLES=data.articles;
      if(path==='/') home(); else intelligence();
    }
  }).catch(()=>{});
}
