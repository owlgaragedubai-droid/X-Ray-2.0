'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeUrl = value => { try { const u=new URL(String(value)); return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:''; } catch { return ''; } };
  const link = (url,label) => safeUrl(url)?`<a href="${esc(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`:esc(label);
  const track = event => window.bxTrack?.(event);
  const money = n => !Number.isFinite(n)?'Нет данных':new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:0}).format(n);
  const compactMoney = n => { if(!Number.isFinite(n))return 'Нет данных'; const a=Math.abs(n); return a>=1e9?(n/1e9).toLocaleString('ru-RU',{maximumFractionDigits:2})+' млрд ₽':a>=1e6?(n/1e6).toLocaleString('ru-RU',{maximumFractionDigits:2})+' млн ₽':money(n); };
  const date = value => { const d=new Date(value); return Number.isNaN(d.getTime())?'Дата не указана':d.toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})+' МСК'; };
  const labels={revenue:'Выручка',netProfit:'Чистая прибыль / убыток',assets:'Активы',equity:'Собственный капитал',receivables:'Дебиторская задолженность',cash:'Денежные средства',currentAssets:'Оборотные активы',currentLiabilities:'Краткосрочные обязательства',payables:'Кредиторская задолженность',inventory:'Запасы',revenuePrev:'Выручка предыдущего года',netProfitPrev:'Прибыль предыдущего года',inn:'ИНН',legalName:'Юридическое наименование',okved:'Заявленная деятельность'};
  let current=null, market=null, currentReportId='', generation=0, busyMarket=false;

  function validInn(value){
    const n=String(value||''); if(!/^\d{10}(?:\d{2})?$/.test(n)||/^0+$/.test(n))return false;
    if(n.length===10)return [2,4,10,3,5,9,4,6,8].reduce((s,w,i)=>s+w*+n[i],0)%11%10===+n[9];
    return [7,2,4,10,3,5,9,4,6,8].reduce((s,w,i)=>s+w*+n[i],0)%11%10===+n[10]&&[3,7,2,4,10,3,5,9,4,6,8].reduce((s,w,i)=>s+w*+n[i],0)%11%10===+n[11];
  }
  async function api(url,body){
    const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch(url,{...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),signal:controller.signal,cache:'no-store'});
      let json;try{json=await response.json();}catch{throw new Error('Сервер временно не отвечает. Повтори попытку позже.');}
      if(!response.ok||!json.ok)throw new Error(json.error||'Не удалось выполнить запрос.');
      return json;
    }catch(error){if(error.name==='AbortError')throw new Error('Сервер отвечает слишком долго. Повтори попытку позже.');throw error;}
    finally{clearTimeout(timer);}
  }
  function progress(target,title,message){$(target).innerHTML=`<div class="loading-panel"><span class="spinner" aria-hidden="true"></span><div><b>${esc(title)}</b><p>${esc(message)}</p></div></div>`;}
  function errorBox(target,error){$(target).innerHTML=`<div class="error-box" role="alert">${esc(error.message||error)}</div>`;}
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function jobRequest(payload,target,run){
    let {job}=await api('/api/research-jobs',payload);
    const started=Date.now();
    while(['queued','running'].includes(job.status)){
      if(run!==generation)throw new Error('Исследование заменено новым запросом.');
      if(Date.now()-started>180000)throw new Error('Проверка заняла больше времени, чем ожидалось. Повтори запрос через несколько минут.');
      progress(target,payload.kind==='market'?'Изучаем окружение':'Собираем профиль',job.message||'Проверяем доступные источники.');
      await wait(1800);
      ({job}=await api('/api/research-jobs/'+encodeURIComponent(job.id)));
    }
    if(job.status!=='done')throw new Error(job.error||'Исследование не завершено.');
    return job;
  }
  function meta(label,value,full=false){return value!==undefined&&value!==null&&String(value)!==''?`<div class="meta-cell${full?' full':''}"><small>${esc(label)}</small><span>${esc(value)}</span></div>`:'';}
  function metricTile(key,evidence){
    const e=evidence?.[key], ok=e?.status==='verified'&&Number.isFinite(e.value);
    const status=e?.status==='conflict'?'Источники расходятся':'Нет подтверждённых данных';
    return `<div class="financial-tile"><label>${esc(labels[key])}</label><strong>${ok?esc(compactMoney(e.value)):esc(status)}</strong><span class="metric-note">${ok?`${esc(e.reportingYear)} год · ${link(e.source?.url,e.source?.name||'Источник')}`:esc(e?.reason||'Показатель не опубликован или источник не ответил.')}</span></div>`;
  }
  function sourceProtocol(sources){
    const sourceLabels={ok:'Данные получены',available:'Доступен',ready:'Доступен',configured:'Настроен',historical:'Исторические данные',partial:'Частичные данные',not_configured:'Не подключён',disabled:'Отключён',unavailable:'Недоступен',error:'Не ответил',needs_profile:'Нужно уточнить профиль',no_data:'Данные не получены','ограничен':'Доступ ограничен','ошибка':'Не ответил'};
    const label=s=>sourceLabels[s]||'Нет подтверждения';
    return `<ul class="source-list">${(sources||[]).map(s=>`<li><div><b>${link(s.url,s.name||s.key||'Источник')}</b><br><span class="chip ${s.status==='ok'?'verified':'neutral'}">${esc(label(s.status))}</span></div><p>${esc(s.detail||s.note||s.reason||'')}</p></li>`).join('')}</ul>`;
  }
  function renderCompany(research){
    const p=research.profile||{}, evidence=research.evidence||{}, quality=research.dataQuality||{};
    const name=research.company||research.legalName||'Компания по ИНН '+research.inn;
    const evidenceRows=Object.entries(evidence).filter(([k,e])=>labels[k]&&e&&e.status!=='missing').map(([key,e])=>`<tr><td>${esc(labels[key])}</td><td>${e.status==='verified'?(e.unit==='RUB'?esc(money(e.value)):esc(e.value)):'Противоречие источников'}<small>${esc(e.reason||'')}</small></td><td>${esc(e.reportingYear||'—')}</td><td>${link(e.source?.url,e.source?.name||'Не указан')}<small>${esc(date(e.retrievedAt))}</small></td></tr>`).join('');
    const warnings=(research.warnings||[]).slice(0,8);
    $('companyReport').innerHTML=`<article class="panel company-summary"><div class="section-heading"><div><div class="eyebrow">ПРОФИЛЬ КОМПАНИИ</div><h2 id="companyTitle">${esc(name)}</h2><div class="company-id">ИНН ${esc(research.inn)} · ${esc(p.entityType|| (String(research.inn).length===12?'ИП':'Юридическое лицо'))}</div><div class="chip-row"><span class="chip ${quality.identityVerified?'verified':'partial'}">${quality.identityVerified?'Совпадение ИНН подтверждено':'Идентичность требует проверки'}</span><span class="chip neutral">${esc(p.status||'Статус не подтверждён')}</span></div></div><div class="company-id">Проверка<br>${esc(date(research.researchedAt))}</div></div>
      <div class="report-meta">${meta('ОГРН',p.ogrn)}${meta('Дата регистрации',p.registrationDate)}${meta('Юридический адрес',p.address,true)}${meta('Заявленная деятельность',p.okved,true)}</div>
      <div class="financial-grid">${['revenue','netProfit','assets','equity','receivables','cash'].map(k=>metricTile(k,evidence)).join('')}</div>
      ${p.entityType==='ИП'||String(research.inn).length===12?'<div class="notice-box">У ИП может отсутствовать публикуемая бухгалтерская отчётность. Это не означает нулевой оборот.</div>':''}
      ${warnings.length?`<details class="source-details"><summary>Ограничения и противоречия в данных (${warnings.length})</summary><ul class="warning-list">${warnings.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''}
      <div class="analysis-columns"><div><h3>Подтверждённые наблюдения</h3>${(research.signals||[]).length?(research.signals||[]).map(s=>`<div class="signal-card ${['warn','bad'].includes(s.tone)?s.tone:''}"><h4>${esc(s.title)}</h4><p>${esc(s.text)}</p></div>`).join(''):'<div class="empty-state">Данных пока недостаточно для содержательных выводов. Можно уточнить рынок и добавить компании для сравнения.</div>'}</div><div><h3>Вопросы для проверки</h3><ol class="actions-list">${(research.hypotheses||['Подтвердить фактическую деятельность и собрать исходные показатели.']).map(x=>`<li>${esc(x)}</li>`).join('')}</ol></div></div>
      <details class="source-details"><summary>Происхождение показателей</summary>${evidenceRows?`<div class="table-wrap"><table class="evidence-table"><thead><tr><th>Показатель</th><th>Значение</th><th>Год</th><th>Источник и проверка</th></tr></thead><tbody>${evidenceRows}</tbody></table></div>`:'<p class="field-hint">Подтверждённые показатели пока не получены.</p>'}</details>
      <details class="source-details"><summary>Состояние источников (${research.sourceCoverage?.successful||0} из ${research.sourceCoverage?.total||0} ответили)</summary>${sourceProtocol(research.sources)}</details>
    </article>`;
    $('companyReport').hidden=false;
    $('marketSection').hidden=false;
    $('expertSection').hidden=false;
    $('activity').value=p.okved||'';
    // Registration geography is not silently treated as a sales territory.
    $('territory').value='';
    $('website').value=p.website||'';
    $('businessScope').value='company';
    $('candidateInns').value='';
    $('wordstatRegionId').value='';
    $('demandRegionField').hidden=true;
    $('companyReport').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  }
  function candidateCard(card,financial){
    const f=card.financialComparison||{}, p=card.profile||{};
    const selected=card.sourceType==='user_selected'||card.matchStatus==='user_selected';
    let fin='';
    if(financial&&f.status==='comparable')fin=`<p><b>${esc(compactMoney(f.candidateRevenue))}</b> выручки за ${esc(f.year)} год</p><p>К твоей компании: ${Number.isFinite(f.revenueRatio)?esc(f.revenueRatio.toLocaleString('ru-RU',{maximumFractionDigits:2}))+'×':'нет сопоставимого отношения'}</p>`;
    else if(f.status!=='comparable')fin=`<p>${esc(f.reason||'Финансовая сопоставимость не подтверждена.')}</p>`;
    return `<article class="candidate-card"><h4>${esc(card.brand||card.name||'Компания')}</h4><div class="candidate-inn">${card.inn?'ИНН '+esc(card.inn):'ИНН не подтверждён'}${card.brand&&card.name&&card.brand!==card.name?' · '+esc(card.name):''}</div><div class="chip-row"><span class="chip neutral">${financial?'Аналог по опубликованным показателям':selected?'Добавлена тобой':'Кандидат в конкуренты'}</span></div>${p.address?`<p>${esc(p.address)}</p>`:''}${fin}${(card.reasons||[]).length?`<ul>${card.reasons.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}<p class="field-hint">${esc(card.caveat||'Пересечение продукта и клиентов требует отдельной проверки.')}</p>${card.evidence?.revenue?.source?`<p class="field-hint">Выручка: ${link(card.evidence.revenue.source.url,card.evidence.revenue.source.name||'Источник')}</p>`:''}</article>`;
  }
  function renderMarket(result){
    const direct=result.directCompetitors||[], peers=result.financialPeers||[], reviews=result.candidateReviews||[], demand=result.demand||{};
    const unavailable=(result.providers||[]).some(p=>['not_configured','unavailable','error'].includes(p.status));
    const directEmpty=unavailable?'Источник автоматического подбора пока недоступен. Добавь известные ИНН, чтобы проверить компании и возможность сравнения.':'Подходящие компании в доступной выборке не подтверждены. Это не означает, что конкурентов нет.';
    const rowCard=card=>`<tr><td>${esc(card.name||card.brand||'Компания')}<small>${card.inn?'ИНН '+esc(card.inn):'ИНН не подтверждён'}</small></td><td>${card.financialComparison?.status==='comparable'?'Сопоставимые показатели':'Требуется проверка'}</td><td>${esc(card.financialComparison?.reason||card.reason||(card.reasons||[]).join('. ')||'Недостаточно данных')}</td></tr>`;
    $('marketReport').innerHTML=`<div class="section-heading"><div><div class="eyebrow">РЕЗУЛЬТАТ ИССЛЕДОВАНИЯ</div><h2 id="marketReportTitle">Окружение твоей компании.</h2><div class="chip-row"><span class="chip">${esc(result.context?.territory||$('territory').value)}</span><span class="chip neutral">${result.status==='ready'?'Данные получены':result.status==='partial'?'Часть данных подтверждена':'Недостаточно данных'}</span></div></div><p>Подборка ограничена доступными источниками. Включение компании объясняется в её карточке.</p></div>
      <div class="comparison-grid"><article class="panel comparison-box"><h3>Кандидаты в прямые конкуренты</h3><p>Продукт, аудитория и территория. До пяти компаний для проверки.</p>${direct.length?direct.map(c=>candidateCard(c,false)).join(''):`<div class="empty-state"><strong>Подборка пока не подтверждена</strong>${esc(directEmpty)}</div>`}</article><article class="panel comparison-box"><h3>Компании похожего масштаба</h3><p>Выручка за один год и сопоставимая заявленная деятельность.</p>${peers.length?peers.map(c=>candidateCard(c,true)).join(''):'<div class="empty-state"><strong>Сопоставимых показателей недостаточно</strong>Для сравнения нужны подтверждённые ИНН, деятельность и выручка за один год. Отчётность юрлица не переносится на отдельную точку или группу.</div>'}</article></div>
      ${reviews.length?`<details class="panel report-block source-details"><summary>Проверенные кандидаты и причины отбора (${reviews.length})</summary><div class="table-wrap"><table class="comparison-table"><thead><tr><th>Компания</th><th>Сопоставимость</th><th>Основание</th></tr></thead><tbody>${reviews.map(rowCard).join('')}</tbody></table></div></details>`:''}
      <article class="panel demand-section"><div class="eyebrow">ПОИСКОВЫЙ ИНТЕРЕС</div><h3>${(demand.series||[]).length?'Историческая динамика запросов':'Статистика спроса пока не получена'}</h3><p>${esc(demand.note||'Показатели появятся после получения подтверждённых данных по выбранной территории.')}</p>${demand.availableThrough?`<p class="field-hint">Последняя доступная дата источника: ${esc(demand.availableThrough)}. Число запросов не равно числу покупателей.</p>`:''}${(demand.series||[]).length?`<div class="table-wrap"><table class="comparison-table"><thead><tr><th>Период</th><th>Количество запросов</th></tr></thead><tbody>${demand.series.map(r=>`<tr><td>${esc(r.date||r.period)}</td><td>${esc(r.count??r.value??'Нет данных')}</td></tr>`).join('')}</tbody></table></div>`:''}${demand.source?`<p>${link(demand.source.url||demand.source,demand.source.name||'Сведения об источнике')}</p>`:''}</article>
      <article class="panel demand-section"><div class="eyebrow">ИЗМЕНЕНИЯ У КОНКУРЕНТОВ</div><h3>Первая проверка — исходная точка.</h3><p>${esc(result.changes?.note||'История сопоставимых наблюдений ещё не накоплена. Рост, новые точки и изменение цен без подтверждённых дат не заявляются.')}</p></article>
      ${(result.signals||[]).length?`<div class="panel report-block" style="margin-top:20px"><h3>Что заслуживает внимания</h3>${result.signals.map(s=>`<div class="signal-card"><h4>${esc(s.title||'Наблюдение')}</h4><p>${esc(s.text||s.note||'')}</p></div>`).join('')}</div>`:''}
      <article class="panel report-block" style="margin-top:20px"><h3>Что проверить дальше</h3><ol class="actions-list">${(result.nextActions||[]).map(a=>`<li>${esc(typeof a==='string'?a:(a.action||a.text||a.title||''))}</li>`).join('')}</ol>${(result.limitations||[]).length?`<details class="source-details"><summary>Границы этой подборки</summary><ul class="warning-list">${result.limitations.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''}<details class="source-details"><summary>Источники рыночных данных</summary>${sourceProtocol(result.providers||result.sources)}</details></article>`;
    $('marketReport').hidden=false;
    $('marketReport').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  }
  async function loadCapabilities(){
    try{
      const {capabilities}=await api('/api/market-capabilities');
      const providers=Array.isArray(capabilities)?capabilities:(capabilities.providers||[capabilities.apifns,capabilities.dgis].filter(Boolean));
      const available=providers.some(p=>['configured','ready','enabled'].includes(p.status)||p.enabled===true);
      $('marketAvailability').textContent=available?'Доступные источники будут проверены при запуске. Каждый кандидат получит объяснение отбора.':'Автоматический источник подбора пока не подключён. Можно указать до пяти ИНН и проверить финансовую сопоставимость компаний.';
      if(capabilities.wordstat?.enabled){
        $('demandRegionField').hidden=false;
        try{
          const {catalog}=await api('/api/market-regions');
          const regions=(catalog.regions||[]).filter(r=>r.selectable&&Number.isInteger(r.id));
          $('wordstatRegionId').innerHTML='<option value="">Выбрать регион из каталога</option>'+regions.map(r=>`<option value="${r.id}">${esc(r.path||r.label)}</option>`).join('');
          $('wordstatRegionId').disabled=!regions.length;
          $('demandRegionHint').textContent=catalog.note||'Выбери фактический регион для поисковой статистики.';
        }catch{$('wordstatRegionId').disabled=true;$('demandRegionHint').textContent='Каталог регионов сейчас недоступен. Остальные части исследования можно выполнить.';}
      }
    }catch{$('marketAvailability').textContent='Доступность источников проверим при запуске исследования. Для сравнения можно добавить известные ИНН.';}
  }
  $('companyForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const inn=$('inn').value.trim();
    if(!validInn(inn)){errorBox('companyStatus','Проверь ИНН: нужны 10 или 12 цифр и корректная контрольная сумма.');$('inn').focus();return;}
    const run=++generation; current=null;market=null;currentReportId='';
    for(const id of ['companyReport','marketSection','marketReport','expertSection'])$(id).hidden=true;
    $('companyStatus').innerHTML='';$('marketStatus').innerHTML='';$('analyze').disabled=true;
    track('company_start');progress('companyStatus','Начинаем проверку','Сопоставляем ИНН с открытыми сведениями. Не закрывай страницу.');
    try{
      const job=await jobRequest({kind:'company',inn},'companyStatus',run);
      if(run!==generation)return;
      current=job.result.research;currentReportId=job.id;
      renderCompany(current);$('companyStatus').innerHTML='';
      track(current.dataQuality?.identityVerified?'company_ready':'company_insufficient');
      loadCapabilities();
    }catch(error){if(run===generation)errorBox('companyStatus',error);}
    finally{if(run===generation)$('analyze').disabled=false;}
  });
  $('inn').addEventListener('input',()=>{$('inn').value=$('inn').value.replace(/\D/g,'').slice(0,12);});
  $('marketForm').addEventListener('submit',async event=>{
    event.preventDefault();if(!current||busyMarket)return;
    const candidateInns=[...new Set($('candidateInns').value.split(/[\s,;]+/).filter(Boolean))];
    if(candidateInns.length>5||candidateInns.some(x=>!validInn(x))){errorBox('marketStatus','Укажи до пяти корректных ИНН, разделяя их пробелом или запятой.');return;}
    if(!$('activity').value.trim()||!$('territory').value.trim()){errorBox('marketStatus','Уточни продукт или услугу и фактическую территорию работы.');return;}
    const run=generation;busyMarket=true;$('analyzeMarket').disabled=true;$('analyze').disabled=true;$('marketReport').hidden=true;track('market_start');
    const payload={kind:'market',inn:current.inn,activity:$('activity').value.trim(),territory:$('territory').value.trim(),businessScope:$('businessScope').value,website:$('website').value.trim(),candidateInns};
    if(!$('demandRegionField').hidden&&!$('wordstatRegionId').disabled&&$('wordstatRegionId').value)payload.wordstatRegionId=Number($('wordstatRegionId').value);
    try{
      const job=await jobRequest(payload,'marketStatus',run);if(run!==generation)return;
      market=job.result.market;currentReportId=job.id;renderMarket(market);$('marketStatus').innerHTML='';
      track(market.status==='ready'?'market_ready':'market_insufficient');
    }catch(error){if(run===generation)errorBox('marketStatus',error);}
    finally{busyMarket=false;$('analyzeMarket').disabled=false;$('analyze').disabled=false;}
  });
  $('expertContact').addEventListener('click',()=>{
    if(!current)return;track('expert_click');
    const context=market?.context||{};
    const note=['Хочу обсудить результаты предварительной проверки BX.',context.activity?'Деятельность: '+context.activity:'',context.territory?'Территория: '+context.territory:'','Мой вопрос: '].filter(Boolean).join('\n');
    try{sessionStorage.setItem('bx_report_context',JSON.stringify({inn:current.inn,reportId:currentReportId,note,at:Date.now()}));}catch{}
    const q=new URLSearchParams({inn:current.inn,company:current.company||current.legalName||'',report:currentReportId});
    if(window.bxTrafficIsTest?.())q.set('bx_test','1');
    q.set('tool','company');
    location.href='/contact?'+q;
  });
  $('printReport').addEventListener('click',()=>{
    const details=[...document.querySelectorAll('#companyReport details,#marketReport details')];
    const states=details.map(x=>x.open);details.forEach(x=>x.open=true);
    window.print();details.forEach((x,i)=>x.open=states[i]);
  });
  $('testNotice').hidden=!window.bxTrafficIsTest?.();
  const initial=new URLSearchParams(location.search).get('inn');
  if(initial&&/^\d{10}(?:\d{2})?$/.test(initial))$('inn').value=initial;
})();
