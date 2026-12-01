'use strict';
const { FINANCIAL_FIELDS, CODE_FIELDS, numberFrom, normalizeInn, validYear, evidence, emptyEvidence, selectFinancialEvidence } = require('./evidence-utils');
const { AsyncLocalStorage } = require('node:async_hooks');
const { setMaxListeners } = require('node:events');
const researchBudget = new AsyncLocalStorage();
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

function timeoutError(message = 'Достигнут предел времени исследования') {
  const error = new Error(message); error.code = 'BX_TIMEOUT'; return error;
}
function remainingBudget() {
  const budget=researchBudget.getStore();
  return budget ? Math.max(0,budget.deadline-Date.now()) : Infinity;
}
function ensureBudget() {
  const budget=researchBudget.getStore();
  if(budget && (budget.controller.signal.aborted || remainingBudget()<=0)) throw timeoutError();
}
function abortable(promise, signal) {
  if(signal.aborted) {Promise.resolve(promise).catch(()=>{});return Promise.reject(signal.reason || timeoutError());}
  return new Promise((resolve,reject)=>{
    const onAbort=()=>{cleanup();reject(signal.reason || timeoutError());};
    const cleanup=()=>signal.removeEventListener('abort',onAbort);
    signal.addEventListener('abort',onAbort,{once:true});
    Promise.resolve(promise).then(value=>{cleanup();resolve(value);},error=>{cleanup();reject(error);});
  });
}
function sleep(ms) {
  ensureBudget();
  const budget=researchBudget.getStore();
  return new Promise((resolve,reject)=>{
    const wait=Math.min(ms,remainingBudget());
    const finish=()=>{cleanup();try {ensureBudget();resolve();} catch(e) {reject(e);} };
    const onAbort=()=>{clearTimeout(timer);cleanup();reject(timeoutError());};
    const cleanup=()=>{if(budget) budget.controller.signal.removeEventListener('abort',onAbort);};
    const timer=setTimeout(finish,wait);
    if(budget) budget.controller.signal.addEventListener('abort',onAbort,{once:true});
  });
}
async function boundedResponseText(response, signal) {
  const announced=Number(response.headers.get('content-length'));
  if(Number.isFinite(announced) && announced>MAX_RESPONSE_BYTES) {
    if(response.body) void response.body.cancel().catch(()=>{});
    throw new Error('Ответ источника превышает предел 2 МБ');
  }
  if(!response.body) return '';
  const reader=response.body.getReader(), chunks=[];
  let length=0;
  try {
    while(true) {
      const {done,value}=await abortable(reader.read(),signal);
      if(done) break;
      length+=value.byteLength;
      if(length>MAX_RESPONSE_BYTES) throw new Error('Ответ источника превышает предел 2 МБ');
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks,length).toString('utf8');
  } catch(e) {
    void reader.cancel().catch(()=>{});
    throw e;
  } finally {reader.releaseLock();}
}

function cleanHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;|&#8239;|&#x202F;|&thinsp;/gi, ' ')
    .replace(/&minus;|&#8722;/gi, '-').replace(/&quot;/gi, '"').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/[\u2009\u202f\u00a0]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function firstMatch(text, patterns) {
  for (const p of patterns) {
    const m = String(text || '').match(p);
    if (m && m[1]) return m[1].replace(/\s+/g, ' ').trim();
  }
  return '';
}


function moneyByUnit(value, unit) {
  const n = numberFrom(value);
  if (!Number.isFinite(n)) return null;
  const u = String(unit || '').toLowerCase();
  if (u.includes('млрд')) return Math.round(n * 1e9);
  if (u.includes('млн')) return Math.round(n * 1e6);
  if (u.includes('тыс')) return Math.round(n * 1e3);
  return Math.round(n);
}

function formatRub(rub) {
  if (!Number.isFinite(rub)) return null;
  if (Math.abs(rub) >= 1e9) return (rub / 1e9).toFixed(Math.abs(rub) >= 1e10 ? 1 : 2).replace('.', ',') + ' млрд ₽';
  if (Math.abs(rub) >= 1e6) return (rub / 1e6).toFixed(Math.abs(rub) >= 1e8 ? 1 : 2).replace('.', ',') + ' млн ₽';
  if (Math.abs(rub) >= 1e3) return (rub / 1e3).toFixed(1).replace('.', ',') + ' тыс. ₽';
  return Math.round(rub).toLocaleString('ru-RU') + ' ₽';
}

function percent(v) {
  return Number.isFinite(v) ? (v * 100).toFixed(1).replace('.', ',') + '%' : null;
}

function isValidInn(value) {
  const inn = normalizeInn(value);
  if (!/^\d+$/.test(inn) || /^0+$/.test(inn)) return false;
  if (inn.length === 10) {
    const k = [2,4,10,3,5,9,4,6,8];
    return k.reduce((s,w,i) => s + w * Number(inn[i]), 0) % 11 % 10 === Number(inn[9]);
  }
  if (inn.length === 12) {
    const a = [7,2,4,10,3,5,9,4,6,8];
    const b = [3,7,2,4,10,3,5,9,4,6,8];
    const c1 = a.reduce((s,w,i) => s + w * Number(inn[i]), 0) % 11 % 10;
    const c2 = b.reduce((s,w,i) => s + w * Number(inn[i]), 0) % 11 % 10;
    return c1 === Number(inn[10]) && c2 === Number(inn[11]);
  }
  return false;
}

async function fetchText(url, opts = {}) {
  ensureBudget();
  const budget=researchBudget.getStore();
  const controller = new AbortController();
  const timeout=Math.min(opts.timeout || 9000,remainingBudget());
  const timer = setTimeout(() => controller.abort(timeoutError('Превышено время ожидания источника')), timeout);
  const onResearchAbort=()=>controller.abort(timeoutError());
  if(budget) budget.controller.signal.addEventListener('abort',onResearchAbort,{once:true});
  try {
    const r = await abortable(fetch(url, {
      method: opts.method || 'GET',
      headers: {
        'User-Agent': 'BX-Ray-Research/1.1 (+https://bx-ray.com)',
        'Accept': 'text/html,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9,en;q=0.6',
        ...(opts.headers || {})
      },
      body: opts.body,
      redirect: 'follow',
      signal: controller.signal
    }),controller.signal);
    if (!r.ok) {if(r.body) void r.body.cancel().catch(()=>{});throw new Error('HTTP ' + r.status);}
    const text = await boundedResponseText(r,controller.signal);
    if (/your request has been denied|verify you are human|checking your browser|доступ к ресурсу ограничен/i.test(cleanHtml(text))) throw new Error('Доступ ограничен источником');
    return { text, headers: r.headers, url: r.url };
  } finally {
    clearTimeout(timer);
    if(budget) budget.controller.signal.removeEventListener('abort',onResearchAbort);
  }
}

async function fetchJson(url, opts = {}) {
  const r = await fetchText(url, opts);
  return { data: JSON.parse(r.text), headers: r.headers, url: r.url };
}

function sourceState(key, name, url, status, detail, fields = 0) {
  const timedOut=/предел времени|время ожидания/i.test(detail);
  return { key, name, url, status:timedOut?'ограничен':status, detail, fields, retrievedAt:new Date().toISOString(),
    official:['egrul','bo','pb'].includes(key), identityVerified:false, ...(timedOut?{timedOut:true}:{}) };
}

async function sourceEgrul(inn) {
  const url = 'https://egrul.nalog.ru/';
  try {
    const body = new URLSearchParams({ query: inn });
    const r = await fetchText(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': 'https://egrul.nalog.ru/index.html'
      },
      body
    });
    const start = JSON.parse(r.text);
    if (start.captchaRequired) return { source: sourceState('egrul','ФНС — ЕГРЮЛ',url,'ограничен','ФНС запросила CAPTCHA',0), data: {} };
    if (!start.t) return { source: sourceState('egrul','ФНС — ЕГРЮЛ',url,'нет данных','Токен поиска не получен',0), data: {} };

    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    let result = null;
    for (let i = 0; i < 5; i++) {
      await sleep(350 + i * 200);
      try {
        const q = await fetchJson('https://egrul.nalog.ru/search-result/' + encodeURIComponent(start.t), {
          headers: {
            'X-Requested-With': 'XMLHttpRequest',
            'Referer': 'https://egrul.nalog.ru/index.html',
            ...(cookie ? { 'Cookie': cookie } : {})
          }
        });
        result = q.data;
        if (result && Array.isArray(result.rows)) break;
      } catch (e) {}
    }

    const rows = (result && result.rows) || [];
    const row = rows.find(x => normalizeInn(x.i) === inn);
    if (!row) return { source: sourceState('egrul','ФНС — ЕГРЮЛ',url,'нет данных','Организация не найдена в ответе ФНС',0), data: {} };

    const liquidationDate = row.e || row.lDate || row.ld || '';
    const legalName = row.n || row.c || '';
    const data = {
      legalName,
      shortName: row.c || legalName,
      inn: normalizeInn(row.i),
      ogrn: row.o || '',
      kpp: row.p || row.k || '',
      registrationDate: row.r || '',
      liquidationDate,
      status: liquidationDate ? 'Недействующая' : 'Действующая',
      director: row.g || '',
      address: row.a || ''
    };
    return { source: sourceState('egrul','ФНС — ЕГРЮЛ','https://egrul.nalog.ru/index.html','ok','Официальный реестр ФНС',Object.values(data).filter(Boolean).length), data };
  } catch (e) {
    return { source: sourceState('egrul','ФНС — ЕГРЮЛ',url,'ошибка',e.message,0), data: {} };
  }
}

async function sourceBo(inn) {
  const base = 'https://bo.nalog.gov.ru';
  if (inn.length !== 10) return {source:sourceState('bo','ФНС — бухгалтерская отчётность',base + '/','не применимо','Источник бухгалтерской отчётности юридических лиц',0),data:{}};
  try {
    const searchUrl = base + '/advanced-search/organizations/search?query=' + encodeURIComponent(inn) + '&page=0&size=20';
    const search = await fetchJson(searchUrl, {timeout:10000,headers:{'Accept':'application/json','Referer':base + '/'}});
    const raw = search.data || {};
    const items = Array.isArray(raw) ? raw : (Array.isArray(raw.content) ? raw.content : (Array.isArray(raw.items) ? raw.items : []));
    const org = items.find(x => normalizeInn(cleanHtml(x.inn)) === inn);
    if (!org || !org.id) return {source:sourceState('bo','ФНС — бухгалтерская отчётность',base + '/','нет данных','Точное совпадение ИНН не найдено в ГИР БО',0),data:{}};
    const bfoUrl = base + '/nbo/organizations/' + encodeURIComponent(org.id) + '/bfo/';
    const detail = await fetchJson(bfoUrl, {timeout:10000,headers:{'Accept':'application/json','Referer':base + '/'}});
    const periods = Array.isArray(detail.data) ? detail.data : (Array.isArray(detail.data && detail.data.content) ? detail.data.content : []);
    const history = [];
    for (const period of [...periods].sort((a,b)=>Number(b.period)-Number(a.period))) {
      const year = validYear(period.period);
      if (!year || period.inn && normalizeInn(period.inn)!==inn) continue;
      const corrections = Array.isArray(period.typeCorrections) ? period.typeCorrections : [];
      // Type 12 is an annual report; an arbitrary correction may be an interim report.
      const annual = corrections.filter(x=>Number(x.type)===12 && x.correction)
        .sort((a,b)=>Number(b.correction.correctionNumber || b.correction.number || 0)-Number(a.correction.correctionNumber || a.correction.number || 0))[0];
      if (!annual) continue;
      const correction = annual.correction;
      if (correction.inn && normalizeInn(correction.inn)!==inn || correction.organization && correction.organization.inn && normalizeInn(correction.organization.inn)!==inn) continue;
      const unit = String(correction.okei || correction.okeiCode || correction.unitCode || '384');
      // The GIR BO currentXXXX/previousXXXX schema uses OKEI 384 (thousand RUB).
      // An explicitly different or unknown unit is never silently multiplied.
      const multiplier = unit==='384' ? 1000 : unit==='383' ? 1 : null;
      if (multiplier===null || correction.currency && !['RUB','643','руб.','руб'].includes(String(correction.currency))) continue;
      const fr=correction.financialResult || {}, bal=correction.balance || {};
      const columns = [['current',year,false],['previous',year-1,true]];
      for (const [prefix,metricYear,restated] of columns) {
        const metrics = {};
        for (const [code,key] of Object.entries(CODE_FIELDS)) {
          const block = code.startsWith('2') ? fr : bal;
          const n=numberFrom(block[prefix+code]);
          metrics[key]=Number.isFinite(n) ? n*multiplier : null;
        }
        if (Object.values(metrics).some(Number.isFinite)) history.push({year:metricYear,inn,unit:'RUB',periodKind:'annual',restated,metrics});
      }
    }
    const data={inn,boId:org.id,legalName:cleanHtml(org.shortName || org.name || ''),okved:cleanHtml(org.okved2 || ''),financialHistory:history};
    return {source:sourceState('bo','ФНС — бухгалтерская отчётность',base + '/organizations/' + encodeURIComponent(org.id),history.length?'ok':'нет данных',history.length?'Подтверждённая годовая отчётность по точному ИНН':'Компания найдена; сопоставимая годовая отчётность недоступна',history.length ? Object.keys(history[0].metrics).length : 1),data};
  } catch(e) { return {source:sourceState('bo','ФНС — бухгалтерская отчётность',base + '/','ошибка',e.message,0),data:{}}; }
}

async function sourcePb(inn) {
  if (inn.length !== 10) return {source:sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','не применимо','Этот адаптер проверяет юридические лица; ИП проверяется по ЕГРИП',0),data:{}};
  const searchUrl = 'https://pb.nalog.ru/search-proc.json';
  const companyUrl = 'https://pb.nalog.ru/company-proc.json';
  const formHeaders = {
    'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',
    'X-Requested-With':'XMLHttpRequest',
    'Referer':'https://pb.nalog.ru/'
  };
  const postForm = async (url, obj) => {
    const body = new URLSearchParams(obj);
    const r = await fetchText(url,{method:'POST',headers:formHeaders,body,timeout:10000});
    return JSON.parse(r.text);
  };
  try {
    let result = await postForm(searchUrl,{mode:'search-ul',queryUl:inn,page:'1',pageSize:'10'});
    if (result && result.captchaRequired) {
      return { source: sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','ограничен','ФНС запросила CAPTCHA',0), data:{} };
    }
    if (result && result.id && !(result.ul && result.ul.data)) {
      for (let i=0;i<6;i++) {
        await sleep(350+i*250);
        const polled = await postForm(searchUrl,{id:String(result.id),method:'get-response'});
        if (polled && polled.captchaRequired) {
          return { source: sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','ограничен','ФНС запросила CAPTCHA',0), data:{} };
        }
        if (polled && polled.ul && Array.isArray(polled.ul.data)) { result=polled; break; }
      }
    }
    const rows = result && result.ul && Array.isArray(result.ul.data) ? result.ul.data : [];
    const row = rows.find(x => normalizeInn(cleanHtml(x.inn || x.ИНН || '')) === inn);
    if (!row) {
      return { source: sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','нет данных','Компания не найдена в ответе сервиса',0), data:{} };
    }

    let vyp = {};
    if (row.token) {
      try {
        let req = await postForm(companyUrl,{token:String(row.token),method:'get-request'});
        if (req && req.captchaRequired) {
          return { source: sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','ограничен','ФНС запросила CAPTCHA при открытии карточки',0), data:{
            inn,
            legalName: cleanHtml(String(row.name || row.naim || row.НаимЮЛПолн || ''))
          }};
        }
        if (req && req.id) {
          for (let i=0;i<6;i++) {
            await sleep(350+i*250);
            const polled = await postForm(companyUrl,{token:String(row.token),id:String(req.id),method:'get-response'});
            if (polled && polled.vyp) { vyp=polled.vyp; break; }
          }
        } else if (req && req.vyp) {
          vyp=req.vyp;
        }
      } catch(e) {}
    }

    if (vyp['ИНН'] && normalizeInn(vyp['ИНН']) !== inn) return {source:sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','нет данных','ИНН подробной карточки не совпадает с запросом',0),data:{}};

    const lastField = (value, names=[]) => {
      if (value == null) return null;
      if (!Array.isArray(value)) return numberFrom(value);
      for (let i=value.length-1;i>=0;i--) {
        const item=value[i];
        if (item==null) continue;
        if (typeof item==='number' || typeof item==='string') {
          const n=numberFrom(item); if(Number.isFinite(n)) return n;
        }
        if (typeof item==='object') {
          for (const n of names) {
            const v=numberFrom(item[n]);
            if(Number.isFinite(v)) return v;
          }
        }
      }
      return null;
    };
    const boolFlag = v => v===undefined || v===null || v==='' ? null : v===true || v===1 || v==='1' || String(v).toLowerCase()==='true' || String(v).toLowerCase()==='да';
    const rowInvalid = boolFlag(row.invalid);
    const data = {
      inn,
      legalName: cleanHtml(String(vyp['НаимЮЛПолн'] || row.namep || row['НаимЮЛПолн'] || row.name || '')),
      shortName: cleanHtml(String(vyp['НаимЮЛСокр'] || row.namec || row['НаимЮЛСокр'] || '')),
      ogrn: cleanHtml(String(vyp['ОГРН'] || row.ogrn || row['ОГРН'] || '')),
      kpp: cleanHtml(String(vyp['КПП'] || '')),
      registrationDate: cleanHtml(String(vyp['ДатаРег'] || vyp['ДатаОГРН'] || row.dtogrn || row.registrationDate || '')),
      statusText: cleanHtml(String(row.sulst_name_ex || vyp['sulst_name_ex'] || '')),
      region: cleanHtml(String(row.regionname || '')),
      address: cleanHtml(String(vyp['АдресРФ'] || '')),
      okved: cleanHtml(String((vyp['КодОКВЭД'] || row.okved2main || '') + ' ' + (vyp['НаимОКВЭД'] || row.okved2mainname || ''))).trim(),
      capital: numberFrom(vyp['СумКап']),
      mspCategory: cleanHtml(String(vyp.rsmpcategory || row.rsmpcategory || '')),
      mspDate: cleanHtml(String(vyp.rsmpdate || '')),
      employees: lastField(vyp.sschr,['sschr','value','count','ЧислСотруд']),
      employeesYear: cleanHtml(String(vyp.sschr_yearcode || '')),
      taxArrears: numberFrom(vyp.totalarrearsum),
      taxArrearsYear: cleanHtml(String(vyp.arrear_yearcode || '')),
      taxPaid: numberFrom(vyp.taxpaysum),
      taxPaidYear: cleanHtml(String(vyp.taxpay_yearcode || '')),
      offenseSum: numberFrom(vyp.offensesum),
      offenseYear: cleanHtml(String(vyp.offense_yearcode || '')),
      debtSentToBailiff: boolFlag(vyp.pr_zd),
      reportingProblem: boolFlag(vyp.pr_otch),
      reportingStatusDate: cleanHtml(String(vyp.pr_otch_zd_date || '')),
      hasUnreliableData: rowInvalid===true || boolFlag(vyp.invalid)===true || Array.isArray(vyp['СвНедАдресЮЛ'])&&vyp['СвНедАдресЮЛ'].length>0 ? true : rowInvalid!==null || boolFlag(vyp.invalid)!==null || Array.isArray(vyp['СвНедАдресЮЛ']) ? false : null,
      taxModes: ['usn','ausn','eshn','envd','spr'].some(k=>Object.hasOwn(vyp,k)) ? ['usn','ausn','eshn','envd','spr'].filter(k=>boolFlag(vyp[k])) : null,
      tokenFound: !!row.token
    };
    return { source: sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','ok','Официальная карточка ФНС',Object.values(data).filter(Boolean).length), data };
  } catch (e) {
    const detail = /403|451|captcha/i.test(e.message) ? 'Доступ ограничен для текущего сервера: ' + e.message : e.message;
    return { source: sourceState('pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/','ошибка',detail,0), data:{} };
  }
}

function pageIdentity(html, inn) {
  const text = cleanHtml(html).split(/Похожие компании|Другие компании|Связанные компании/i)[0];
  const match = text.match(/ИНН(?:\s*\/\s*КПП)?(?:\s+(?:организации|компании|ИП|юридического лица))?\s*[:№–-]?\s*(\d{10}(?:\d{2})?)(?!\d)/i);
  return !!match && match[1] === inn;
}

// Only contiguous headings/paragraphs immediately before a table can describe
// that table. Page-wide mentions (for example share capital) are not units.
function adjacentTableHeadings(html, index) {
  const prefix=html.slice(Math.max(0,index-2400),index);
  const blocks=[...prefix.matchAll(/<(p|h[1-6])\b[^>]*>[\s\S]*?<\/\1>/gi)];
  const out=[]; let cursor=prefix.length;
  for(let i=blocks.length-1;i>=0&&out.length<4;i--) {
    const block=blocks[i],end=block.index+block[0].length;
    if(prefix.slice(end,cursor).replace(/<!--[\s\S]*?-->/g,'').trim()) break;
    out.unshift(cleanHtml(block[0])); cursor=block.index;
  }
  return out;
}
function explicitTableMultiplier(contexts) {
  const multipliers=[];
  for(const text of contexts) {
    const declarations=text.split(/(?:Единиц[аы]\s+измерения|Ед\.?\s*изм\.?)\s*[:–-]?\s*/i).slice(1);
    for(const declaration of declarations) {
      if(/^(?:тыс\.?|тысяч(?:а|и|ах)?)\s*(?:руб(?:\.|ль|ли|лей)?|₽)(?![а-яёa-z])/i.test(declaration)) multipliers.push(1000);
      else if(/^(?:руб(?:\.|ль|ли|лей)?|₽)(?![а-яёa-z])/i.test(declaration)) multipliers.push(1);
      else if(!/^(?:Код\s+по\s+)?ОКЕИ\s*[:–-]?\s*(?:383|384)(?!\d)/i.test(declaration)) return null;
    }
    for(const code of text.matchAll(/(?:Код\s+по\s+)?ОКЕИ\s*[:–-]?\s*(\d{3})(?!\d)/gi)) {
      if(code[1]==='384') multipliers.push(1000);
      else if(code[1]==='383') multipliers.push(1);
      else return null;
    }
  }
  return multipliers.length && new Set(multipliers).size===1 ? multipliers[0] : null;
}
function hasInterimPeriod(text) {
  if(/квартал|полугоди|промежуточн|(?:^|\D)(?:[1-9]|1[01])\s*(?:месяц|мес\.)|январ[а-яё]*\s*[-–—]\s*(?:феврал|март|апрел|ма[йя]|июн|июл|август|сентябр|октябр|ноябр)/i.test(text)) return true;
  for(const dates of text.matchAll(/с\s*(\d{1,2})[./](\d{1,2})[./]((?:19|20)\d{2})\s*(?:по|до|[-–—])\s*(\d{1,2})[./](\d{1,2})[./]((?:19|20)\d{2})/gi)) {
    if(Number(dates[1])!==1 || Number(dates[2])!==1 || Number(dates[4])!==31 || Number(dates[5])!==12 || dates[3]!==dates[6]) return true;
  }
  return false;
}
function annualColumnYear(cell, explicitAnnualReport) {
  const matches=cell.match(/(?:19|20)\d{2}/g);
  if(!matches || matches.length!==1) return null;
  const year=validYear(matches[0]);
  if(!year || hasInterimPeriod(cell)) return null;
  const annualPhrase=new RegExp('^За\\s+'+year+'\\s*(?:год(?:а)?|г\\.?)(?:\\s|$)','i').test(cell);
  const yearEnd=new RegExp('^На\\s+(?:31\\s+декабря\\s+'+year+'|31[./]12[./]'+year+')(?:\\s|$)','i').test(cell);
  const bareYear=explicitAnnualReport && new RegExp('^'+year+'(?:\\s*(?:год(?:а)?|г\\.?))?$','i').test(cell);
  return annualPhrase || yearEnd || bareYear ? year : null;
}

// A year number alone is not an annual period. Both table units and annual
// column meaning must be explicit; ambiguous HTML produces no financial facts.
function htmlFinancialHistory(html, inn, expectedYear = null) {
  if (!pageIdentity(html,inn)) return [];
  const byYear = new Map();
  const mainHtml = html.split(/Похожие\s+(?:компании|организации)|Другие\s+компании|Связанные\s+компании/i)[0];
  for (const match of mainHtml.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    const table=match[0];
    const rows=[...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(row=>({
      html:row[1],index:row.index,
      cells:[...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(cell=>cleanHtml(cell[1]))
    }));
    const firstData=rows.find(row=>row.cells.some(cell=>Object.hasOwn(CODE_FIELDS,cell)));
    if(!firstData) continue;
    const headings=adjacentTableHeadings(mainHtml,match.index);
    const tableHeader=cleanHtml(table.slice(0,firstData.index));
    // Any other labelled INN before this table makes its ownership ambiguous.
    // A company URL or one matching INN at the top is not sufficient proof.
    const ownershipText=cleanHtml(mainHtml.slice(0,match.index))+ ' ' +tableHeader;
    if(/Похожие\s+(?:компании|организации)|Другие\s+компании|Связанные\s+компании/i.test(ownershipText)) continue;
    const ownershipInns=[...ownershipText.matchAll(/ИНН(?:\s*\/\s*КПП)?(?:\s+(?:организации|компании|ИП|юридического лица))?\s*[:№–-]?\s*(\d{10}(?:\d{2})?)(?!\d)/gi)].map(x=>x[1]);
    if(!ownershipInns.length || ownershipInns.some(value=>value!==inn)) continue;
    const contexts=[...headings,tableHeader],periodContext=contexts.join(' ');
    const multiplier=explicitTableMultiplier(contexts);
    if(!multiplier || hasInterimPeriod(periodContext)) continue;
    const annualReport=/годов[а-яё]*\s+(?:бухгалтерск[а-яё]*|финансов[а-яё]*|отч[её]т)/i.test(periodContext);
    let columns=null,invalidPeriod=false;
    const tableSnapshots=new Map();
    for (const row of rows) {
      if (/colspan=["']?[2-9]|rowspan=["']?[2-9]/i.test(row.html)) { columns=null; continue; }
      const cells=row.cells;
      if(!cells.some(cell=>Object.hasOwn(CODE_FIELDS,cell)) && cells.some(cell=>/(?:19|20)\d{2}/.test(cell))) {
        const years=cells.map(cell=>annualColumnYear(cell,annualReport));
        // A mixed interim/year-end header is still an interim statement.
        if(cells.some((cell,i)=>/(?:19|20)\d{2}/.test(cell)&&!years[i])) {invalidPeriod=true;break;}
        columns=years;continue;
      }
      if (!columns || columns.length!==cells.length) continue;
      const code=cells.find(x=>Object.hasOwn(CODE_FIELDS,x));
      if (!code) continue;
      for(let i=0;i<columns.length;i++) {
        const year=columns[i];
        if(!year || expectedYear && year>expectedYear) continue;
        const n=numberFrom(cells[i]);
        if(!Number.isFinite(n)) continue;
        if(!tableSnapshots.has(year)) tableSnapshots.set(year,{year,inn,unit:'RUB',periodKind:'annual',metrics:{}});
        const metrics=tableSnapshots.get(year).metrics,field=CODE_FIELDS[code],value=n*multiplier;
        if(Object.hasOwn(metrics,field) && metrics[field]!==value) metrics[field]=null;
        else metrics[field]=value;
      }
    }
    if(invalidPeriod) continue;
    for(const [year,snapshot] of tableSnapshots) {
      if(!byYear.has(year)) byYear.set(year,{year,inn,unit:'RUB',periodKind:'annual',metrics:{}});
      const metrics=byYear.get(year).metrics;
      for(const [field,value] of Object.entries(snapshot.metrics)) {
        if(Object.hasOwn(metrics,field) && metrics[field]!==value) metrics[field]=null;
        else metrics[field]=value;
      }
    }
  }
  if (expectedYear && !byYear.has(expectedYear)) return [];
  return [...byYear.values()].sort((a,b)=>b.year-a.year);
}

async function sourceEecolog(inn) {
  const base='https://e-ecolog.ru/';
  if(inn.length!==10) return {source:sourceState('eecolog','Е-Досье / бухгалтерская отчётность',base,'не применимо','Источник годовой отчётности юридических лиц',0),data:{}};
  const latestYear=new Date().getUTCFullYear()-1;
  for (let year=latestYear;year>=latestYear-4;year--) {
    const url=base+'buh/'+year+'/'+inn;
    try {
      const r=await fetchText(url,{timeout:6500});
      const text=cleanHtml(r.text);
      if(!pageIdentity(r.text,inn) || !/Бухгалтерск|финансов/i.test(text)) continue;
      const history=htmlFinancialHistory(r.text,inn,year);
      const data={inn,legalName:firstMatch(text,[/Наименование организации\s+(.{3,180}?)\s+ИНН/i,/Бухгалтерская отчетность\s+(.{3,180}?)\s+ИНН/i]),financialHistory:history,
        suppressedFinancialFields:history.length?[]:FINANCIAL_FIELDS};
      return {source:sourceState('eecolog','Е-Досье / бухгалтерская отчётность',url,history.length?'ok':'нет данных',history.length?'Табличная отчётность с подтверждёнными годами и единицами':'Карточка найдена; год или единицы показателей не подтверждены',history.length?Object.keys(history[0].metrics).length:0),data};
    } catch(e) { if(/403|451|ограничен|captcha/i.test(e.message)) return {source:sourceState('eecolog','Е-Досье / бухгалтерская отчётность',url,'ограничен','Источник ограничил автоматический доступ',0),data:{}}; }
  }
  return {source:sourceState('eecolog','Е-Досье / бухгалтерская отчётность',base,'нет данных','Подтверждённая годовая отчётность не найдена',0),data:{}};
}

function parseStatusText(text) {
  const primary=String(text||'').split(/История изменений|Связанные компании|Похожие компании/i)[0];
  const status=primary.match(/Статус(?:\s+(?:организации|компании|ИП))?\s*[:–-]?\s*(действующ[а-я]*|действует|ликвидирован[а-я]*|прекращен[а-я]*|исключен[а-я]* из ЕГРЮЛ)/i);
  if(!status) return '';
  return /ликвид|прекращ|исключ/i.test(status[1])?'Недействующая':'Действующая';
}

async function sourceXfirm(inn) {
  const url = 'https://xfirm.ru/company/' + inn;
  try {
    const r = await fetchText(url, { timeout: 8500 });
    const text = cleanHtml(r.text);
    if (!pageIdentity(r.text,inn) || text.length < 500) return { source: sourceState('xfirm','Xfirm',url,'нет данных','Карточка не найдена',0), data: {} };

    const rev = text.match(/Выручка\s*(-?[0-9]+(?:[,.][0-9]+)?)\s*(млрд|млн|тыс)?\s*₽/i);
    const profit = text.match(/Чистая прибыль\s*(-?[0-9]+(?:[,.][0-9]+)?)\s*(млрд|млн|тыс)?\s*₽/i);
    const employees = firstMatch(text,[/Среднесписочная численность сотрудников\s+([0-9]+)/i]);
    const arb = firstMatch(text,[/Арбитражные дела[\s\S]{0,180}?Все\s*\((\d+)\)/i,/Все арбитражные дела\s+(\d+)/i]);
    const enforcement = firstMatch(text,[/Все исполнительные производства\s+(\d+)/i]);
    const linked = firstMatch(text,[/Связи[^.]{0,160}?Найдено\s*-\s*(\d+)/i]);
    const data = {
      inn,
      financialHistory: htmlFinancialHistory(r.text,inn),
      suppressedFinancialFields: ['revenue','netProfit'],
      legalName: firstMatch(text,[
        /(ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ\s+[«"].{2,180}?[»"])/i,
        /(ООО\s+[«"].{2,180}?[»"])/i
      ]),
      status: parseStatusText(text),
      ogrn: firstMatch(text,[/ОГРН\s+(\d{13,15})/i]),
      kpp: firstMatch(text,[/КПП\s+(\d{9})/i]),
      registrationDate: firstMatch(text,[/Дата регистрации\s+([0-9]{1,2}\s+\S+\s+[0-9]{4})/i]),
      liquidationDate: firstMatch(text,[/Ликвидирован[ао]?\s+([0-9]{1,2}\s+\S+\s+[0-9]{4})/i]),
      director: firstMatch(text,[/Генеральный директор\s+([А-ЯЁ][А-Яа-яЁё-]+\s+[А-ЯЁ][А-Яа-яЁё-]+\s+[А-ЯЁ][А-Яа-яЁё-]+)/i]),
      address: firstMatch(text,[/Юридический адрес\s+(.{10,220}?)\s+(?:сведения|Реестр|Предыдущие|Основной вид)/i]),
      okved: firstMatch(text,[/Основной вид деятельности по ОКВЭД\s+([0-9.]+\s+.{3,160}?)(?:Все виды|Налоговый орган|Коды статистики)/i]),
      revenue: rev ? moneyByUnit(rev[1],rev[2]) : null,
      netProfit: profit ? moneyByUnit(profit[1],profit[2]) : null,
      employees: employees ? Number(employees) : null,
      arbitrationCount: arb ? Number(arb) : null,
      enforcementCount: enforcement ? Number(enforcement) : null,
      relatedCount: linked ? Number(linked) : null,
      // Free-text mentions, including negations, do not prove a legal risk.
      // This flag is supplied only by the verified structured FNS adapter.
      hasUnreliableData: null,
      procurement: /Нет заключенных контрактов/i.test(text) ? 'Нет заключённых контрактов' : ''
    };
    return { source: sourceState('xfirm','Xfirm',url,'ok','Расширенная открытая карточка компании',Object.values(data).filter(v => v !== null && v !== '').length), data };
  } catch (e) {
    return { source: sourceState('xfirm','Xfirm',url,'ошибка',e.message,0), data: {} };
  }
}

async function sourceFirmoteka(inn) {
  const url = 'https://firmoteka.ru/' + inn;
  try {
    const r = await fetchText(url, { timeout: 8000 });
    const text = cleanHtml(r.text);
    if (!pageIdentity(r.text,inn) || text.length < 300) return { source: sourceState('firmoteka','Фирмотека',url,'нет данных','Карточка не найдена',0), data: {} };
    const rev = text.match(/Выручка[^0-9-]{0,50}(-?[0-9]+(?:[,.][0-9]+)?)\s*(млрд|млн|тыс)?\s*₽/i);
    const prof = text.match(/(?:Чистая прибыль|Прибыль)[^0-9-]{0,50}(-?[0-9]+(?:[,.][0-9]+)?)\s*(млрд|млн|тыс)?\s*₽/i);
    const data = {
      inn,
      financialHistory: htmlFinancialHistory(r.text,inn),
      suppressedFinancialFields: ['revenue','netProfit'],
      legalName: firstMatch(text,[/(ООО\s+[«"].{2,160}?[»"])/i,/(АО\s+[«"].{2,160}?[»"])/i]),
      status: parseStatusText(text),
      revenue: rev ? moneyByUnit(rev[1],rev[2]) : null,
      netProfit: prof ? moneyByUnit(prof[1],prof[2]) : null,
      employees: numberFrom(firstMatch(text,[/(?:Сотрудники|Среднесписочная численность)[^0-9]{0,30}(\d{1,6})/i]))
    };
    return { source: sourceState('firmoteka','Фирмотека',url,'ok','Публичная карточка и финансовые показатели',Object.values(data).filter(v => v !== null && v !== '').length), data };
  } catch (e) {
    return { source: sourceState('firmoteka','Фирмотека',url,'ошибка',e.message,0), data: {} };
  }
}

async function sourceOpenweb(inn) {
  const url = 'https://www.openweb.ru/' + inn;
  try {
    const r = await fetchText(url, { timeout: 7500 });
    const text = cleanHtml(r.text);
    if (!pageIdentity(r.text,inn) || text.length < 300) return { source: sourceState('openweb','OpenWeb',url,'нет данных','Карточка не найдена',0), data: {} };
    const data = {
      inn,
      legalName: firstMatch(text,[/(ОБЩЕСТВО С ОГРАНИЧЕННОЙ ОТВЕТСТВЕННОСТЬЮ\s+[«"].{2,180}?[»"])/i,/(ООО\s+[«"].{2,160}?[»"])/i]),
      status: parseStatusText(text),
      ogrn: firstMatch(text,[/ОГРН\s+(\d{13,15})/i]),
      okved: firstMatch(text,[/Основной род деятельности\s*[—-]\s*(.{3,180}?)(?:В \d{4}|Генеральный|$)/i])
    };
    return { source: sourceState('openweb','OpenWeb',url,'ok','Дополнительная открытая карточка',Object.values(data).filter(Boolean).length), data };
  } catch (e) {
    return { source: sourceState('openweb','OpenWeb',url,'ошибка',e.message,0), data: {} };
  }
}

async function sourceProcurement(inn) {
  const url = 'https://www.gos-postavki.ru/company/' + inn;
  try {
    const r = await fetchText(url, { timeout: 7000 });
    const text = cleanHtml(r.text);
    if (!pageIdentity(r.text,inn) || text.length < 250) return { source: sourceState('procurement','Гос-поставки / закупки',url,'нет данных','Карточка не найдена',0), data: {} };
    const data = {
      inn,
      legalName: firstMatch(text,[/(ООО\s+[«"].{2,160}?[»"])/i]),
      procurementMention: /тендер|закупк/i.test(text),
      okved: firstMatch(text,[/Основным видом деятельности является\s+(.{3,180}?)(?:Cовладельцы|руководителем|$)/i])
    };
    return { source: sourceState('procurement','Гос-поставки / закупки',url,'ok','Проверен закупочный профиль',Object.values(data).filter(Boolean).length), data };
  } catch (e) {
    return { source: sourceState('procurement','Гос-поставки / закупки',url,'ошибка',e.message,0), data: {} };
  }
}

function choose(...vals) {
  for (const v of vals) if (v !== null && v !== undefined && v !== '') return v;
  return null;
}

function makeMetrics(d) {
  const out = [];
  if (d.latestYear) out.push({label:'Последняя отчётность',value:String(d.latestYear),tone:'neutral'});
  if (Number.isFinite(d.revenue)) out.push({label:'Выручка',value:formatRub(d.revenue),tone:'neutral'});
  if (Number.isFinite(d.revenueGrowth)) out.push({label:'Изменение выручки',value:(d.revenueGrowth>=0?'+':'')+percent(d.revenueGrowth),tone:'neutral'});
  if (Number.isFinite(d.netProfit)) out.push({label:'Чистая прибыль',value:formatRub(d.netProfit),tone:d.netProfit<0?'bad':'neutral'});
  if (Number.isFinite(d.netMargin)) out.push({label:'Чистая рентабельность',value:percent(d.netMargin),tone:d.netMargin<0?'warn':'neutral'});
  if (Number.isFinite(d.receivables)) out.push({label:'Дебиторская задолженность',value:formatRub(d.receivables),tone:'neutral'});
  if (Number.isFinite(d.cash)) out.push({label:'Деньги на отчётную дату',value:formatRub(d.cash),tone:'neutral'});
  if (Number.isFinite(d.employees)) out.push({label:'Сотрудники',value:String(d.employees)+(d.employeesYear?' · '+d.employeesYear:''),tone:'neutral'});
  if (Number.isFinite(d.taxArrears)) out.push({label:'Налоговая задолженность',value:formatRub(d.taxArrears),tone:d.taxArrears>0?'warn':'neutral'});
  if (Number.isFinite(d.taxPaid)) out.push({label:'Уплачено налогов',value:formatRub(d.taxPaid),tone:'neutral'});
  return out;
}

function buildSignals(d) {
  const signals = [], hypotheses = [];
  if (d.status === 'Недействующая') {
    signals.push({tone:'bad',title:'Юридическое лицо недействующее',text:d.liquidationDate?'Прекращение зафиксировано: '+d.liquidationDate+'.':'Компания отмечена как недействующая.'});
    hypotheses.push('Проверить текущий статус юридического лица, действующие связанные компании, бренд и объект.');
  }
  if (d.hasUnreliableData) {
    signals.push({tone:'bad',title:'Есть отметка о недостоверности сведений',text:'Перед контактом нужно проверить актуальное действующее юрлицо и адрес.'});
    hypotheses.push('Проверить действующие юридические лица группы и актуальные реквизиты.');
  }
  if (Number.isFinite(d.revenueGrowth) && d.revenueGrowth < -0.25) {
    signals.push({tone:'neutral',title:'Снижение выручки более чем на 25%',text:'Последняя доступная выручка заметно ниже предыдущего периода.'});
    hypotheses.push('Понять, связано ли падение с закрытием объекта, сменой юрлица, потерей клиентов или реструктуризацией.');
  } else if (Number.isFinite(d.revenueGrowth) && d.revenueGrowth < 0) {
    signals.push({tone:'neutral',title:'Выручка снижается',text:'Динамика последнего периода отрицательная.'});
    hypotheses.push('Разобрать причины снижения продаж и загрузки.');
  }
  if (Number.isFinite(d.netProfit) && d.netProfit < 0) {
    signals.push({tone:'warn',title:'В годовой отчётности отражён чистый убыток',text:'Причины и влияние на текущую деятельность требуют проверки; бухгалтерский убыток не равен денежному оттоку.'});
    hypotheses.push('Проверить структуру годового финансового результата, разовые расходы и фактическое движение денег.');
  }
  if (Number.isFinite(d.currentRatio) && d.currentRatio < 1) {
    signals.push({tone:'neutral',title:'Оборотных активов меньше краткосрочных обязательств',text:'Соотношение рассчитано по годовой отчётности. Его значение зависит от отрасли, состава баланса и сроков платежей.'});
    hypotheses.push('Проверить структуру краткосрочных обязательств и фактический денежный резерв.');
  }
  if (Number.isFinite(d.arbitrationCount) && d.arbitrationCount > 0) {
    signals.push({tone:'neutral',title:'Есть арбитражные дела',text:'В открытой карточке найдено дел: '+d.arbitrationCount+'.'});
  }
  if (Number.isFinite(d.enforcementCount) && d.enforcementCount > 0) {
    signals.push({tone:'warn',title:'Есть исполнительные производства',text:'В открытых данных найдено производств: '+d.enforcementCount+'.'});
    hypotheses.push('Проверить характер и актуальность исполнительных производств до решения о сотрудничестве.');
  }
  if (Number.isFinite(d.relatedCount) && d.relatedCount > 0 && d.status === 'Недействующая') {
    signals.push({tone:'neutral',title:'Есть связанные лица и компании',text:'Открытый источник показывает связи; это полезно для поиска действующего преемника.'});
    hypotheses.push('Построить карту связанных действующих компаний и определить, куда перенеслась операционная деятельность.');
  }
  if (Number.isFinite(d.taxArrears) && d.taxArrears > 0) {
    signals.push({tone:'warn',title:'ФНС публикует налоговую задолженность',text:'В карточке ФНС указана задолженность: '+formatRub(d.taxArrears)+(d.taxArrearsYear?' за период '+d.taxArrearsYear:'')+'.'});
    hypotheses.push('Проверить актуальность налоговой задолженности и её влияние на ликвидность.');
  }
  if (d.debtSentToBailiff) {
    signals.push({tone:'bad',title:'ФНС указывает долг, направленный приставам',text:'Этот признак требует проверки до решения о сотрудничестве.'});
  }
  if (d.reportingProblem) {
    signals.push({tone:'bad',title:'Есть риск по налоговой отчётности',text:'ФНС публикует признак проблемы с представлением налоговой отчётности.'});
  }
  if (!signals.length) {
    signals.push({tone:'neutral',title:'Вывод о состоянии бизнеса пока не сформирован',text:'Отсутствие найденных сигналов не подтверждает отсутствие рисков. Для диагностики нужны проверенные внутренние данные.'});
    hypotheses.push('Запросить управленческую отчётность, структуру продаж и движение денежных средств.');
  }
  return {signals:signals.slice(0,7), hypotheses:[...new Set(hypotheses)].slice(0,7)};
}

function composeResearch(safeInn, rawResults) {
  const results=rawResults.map(result=>{
    const source={...result.source,retrievedAt:result.source.retrievedAt || new Date().toISOString()};
    const data=result.data || {};
    source.identityVerified=normalizeInn(data.inn)===safeInn;
    if (!source.identityVerified && Object.keys(data).length) {
      source.status='нет данных'; source.detail='Не подтверждено точное соответствие ИНН'; source.fields=0;
    }
    return {source,data:source.identityVerified?data:{}};
  });
  const byKey=Object.fromEntries(results.map(r=>[r.source.key,r]));
  const financial=selectFinancialEvidence(results,safeInn);
  const allEvidence={...financial.evidence};
  const sourceOrder=['egrul','pb','bo','xfirm','eecolog','firmoteka','openweb','procurement'];
  const getField=(key,order=sourceOrder,yearKey=null)=>{
    for (const sourceKey of order) {
      const result=byKey[sourceKey], value=result && result.data[key];
      if(value===undefined || value===null || value==='' || typeof value==='number'&&!Number.isFinite(value)) continue;
      const rawYear=yearKey?numberFrom(result.data[yearKey]):null;
      const year=Number.isInteger(rawYear)&&rawYear>=1990&&rawYear<=new Date().getUTCFullYear()?rawYear:null;
      allEvidence[key]=evidence(value,{inn:safeInn,year,unit:['capital','taxArrears','taxPaid','offenseSum'].includes(key)?'RUB':key==='employees'?'persons':null,
        source:result.source,confidence:result.source.official?'high':'medium'});
      return value;
    }
    allEvidence[key]=emptyEvidence(safeInn,'Сведения не найдены в проверенных карточках',null);
    return null;
  };
  const d={inn:safeInn};
  for(const key of ['legalName','shortName','ogrn','kpp','registrationDate','liquidationDate','director','address','region','okved','capital','mspCategory','mspDate','reportingStatusDate','procurement']) d[key]=getField(key);
  d.status=getField('status',['egrul','xfirm','firmoteka','openweb']);
  const pb=byKey.pb && byKey.pb.data || {};
  if(!d.status && pb.statusText) {
    const status=parseStatusText('Статус: '+pb.statusText);
    if(status) {d.status=status;allEvidence.status=evidence(status,{inn:safeInn,source:byKey.pb.source,confidence:'high'});}
  }
  d.status=d.status||'Не определён';
  d.employees=getField('employees',['pb','xfirm','firmoteka'],'employeesYear');
  d.employeesYear=allEvidence.employees.reportingYear || '';
  for(const key of ['taxArrears','taxPaid','offenseSum']) {
    const yearKey=key==='offenseSum'?'offenseYear':key+'Year';
    d[key]=getField(key,['pb'],yearKey); d[yearKey]=allEvidence[key].reportingYear || '';
  }
  for(const key of ['debtSentToBailiff','reportingProblem','hasUnreliableData','arbitrationCount','enforcementCount','relatedCount']) d[key]=getField(key);
  d.taxModes=getField('taxModes',['pb']) || [];
  d.latestYear=financial.selected && financial.selected.year || null;
  for(const key of [...FINANCIAL_FIELDS,'revenuePrev','netProfitPrev']) d[key]=allEvidence[key].status==='verified'?allEvidence[key].value:null;
  Object.assign(d,financial.ratios);
  const identityResult=results.find(r=>r.source.identityVerified&&r.source.official) || results.find(r=>r.source.identityVerified);
  allEvidence.inn=identityResult?evidence(safeInn,{inn:safeInn,source:identityResult.source,confidence:identityResult.source.official?'high':'medium'}):emptyEvidence(safeInn,'ИНН прошёл контрольную сумму, но существование компании не подтверждено источником',null);
  const identityVerified=!!identityResult;
  const financialFieldsAvailable=FINANCIAL_FIELDS.filter(key=>allEvidence[key].status==='verified').length;
  const sources=results.map(r=>r.source);
  const ok=sources.filter(s=>s.status==='ok'&&s.identityVerified).length;
  const official=sources.filter(s=>s.status==='ok'&&s.official&&s.identityVerified).length;
  const confidence=identityResult&&identityResult.source.official&&financial.selected&&financial.selected.official&&allEvidence.revenue.status==='verified'&&allEvidence.netProfit.status==='verified'&&!financial.conflicts.length?'высокая':identityVerified?'средняя':'низкая';
  const warnings=[];
  if(!identityVerified) warnings.push('Существование организации по этому ИНН не подтверждено доступными источниками. Контрольная сумма ИНН не подтверждает регистрацию.');
  if(!financial.selected) warnings.push(safeInn.length===12?'Для ИП сопоставимая годовая бухгалтерская отчётность не получена. Отсутствие данных не означает нулевой оборот.':'Подтверждённая годовая финансовая отчётность недоступна. Отсутствующие показатели не считаются нулём.');
  else {
    warnings.push('Финансовые показатели относятся к юридическому лицу; их нельзя автоматически приписать отдельному бренду, филиалу или торговой точке.');
    if(financial.selected.year<new Date().getUTCFullYear()-1) warnings.push('Последняя подтверждённая отчётность относится к '+financial.selected.year+' году. Это не текущие обороты.');
  }
  if(financial.conflicts.length) warnings.push('Найдены противоречия между источниками. Спорные показатели исключены из коэффициентов и сравнений.');
  if(financial.suppressedFields.length) warnings.push('Часть чисел из открытых карточек скрыта: не подтверждены отчётный период, единицы или структура таблицы.');
  warnings.push('Отраслевые нормативы не применялись. Банки, НКО, торговля, производство и услуги требуют разных оснований для экспертных выводов.');
  const {signals,hypotheses}=buildSignals(d);
  const metricFields={'Выручка':'revenue','Изменение выручки':'revenueGrowth','Чистая прибыль':'netProfit','Чистая рентабельность':'netMargin','Дебиторская задолженность':'receivables','Деньги на отчётную дату':'cash','Сотрудники':'employees','Налоговая задолженность':'taxArrears','Уплачено налогов':'taxPaid'};
  const metrics=makeMetrics(d).map(m=>({...m,...(metricFields[m.label]?{field:metricFields[m.label],evidence:allEvidence[metricFields[m.label]],reportingYear:allEvidence[metricFields[m.label]].reportingYear}:{} )}));
  const profile={};
  for(const key of ['status','ogrn','kpp','registrationDate','liquidationDate','director','address','region','okved','capital','mspCategory','mspDate','employees','employeesYear','taxArrears','taxArrearsYear','taxPaid','taxPaidYear','offenseSum','offenseYear','debtSentToBailiff','reportingProblem','reportingStatusDate','taxModes','arbitrationCount','enforcementCount','relatedCount','hasUnreliableData','procurement']) profile[key]=d[key]===undefined?null:d[key];
  profile.okvedCode=(String(d.okved||'').match(/^\d{2}(?:\.\d{1,2}){0,2}/)||[])[0]||'';
  profile.entityType=safeInn.length===12?'ИП':'Юридическое лицо';
  profile.website=''; profile.brand='';
  const facts={latestYear:d.latestYear};
  for(const key of [...FINANCIAL_FIELDS,'revenuePrev','netProfitPrev']) facts[key]=d[key];
  return {
    engineVersion:'BX Evidence 2.0',status:identityVerified?'готово':'данные не найдены',researchedAt:new Date().toISOString(),
    company:d.shortName || d.legalName || ('Компания '+safeInn),legalName:d.legalName || '',inn:safeInn,confidence,
    sourceCoverage:{successful:ok,total:sources.length,officialSuccessful:official},profile,facts,ratios:financial.ratios,
    evidence:allEvidence,financialSnapshot:financial.selected,financialHistory:financial.history,
    dataQuality:{identityVerified,financialFieldsAvailable,financialFieldsTotal:FINANCIAL_FIELDS.length,
      missingFields:['legalName','address','okved',...FINANCIAL_FIELDS].filter(key=>!allEvidence[key]||allEvidence[key].status!=='verified'),conflicts:financial.conflicts,suppressedFields:financial.suppressedFields},
    warnings,metrics,signals,hypotheses,
    leadRecommendation:!identityVerified?'Нужно подтвердить компанию и её деятельность':d.status==='Недействующая'?'Уточнить действующее юридическое лицо и предмет задачи':'Уточнить задачу собственника и необходимые внутренние данные',
    sources,caveat:'Автоматический предварительный обзор открытых данных. Уверенность относится к подтверждению данных, а не к экспертной оценке бизнеса. Выводы и рекомендации требуют проверки первичных документов.'
  };
}

async function enrichCompany({inn,timeoutMs=25000}) {
  const safeInn=normalizeInn(inn);
  if(!isValidInn(safeInn)) return {status:'ошибка ИНН',inn:safeInn,confidence:'низкая',metrics:[],signals:[],hypotheses:[],sources:[],evidence:{},warnings:['ИНН не прошёл проверку формата и контрольной суммы.'],dataQuality:{identityVerified:false,financialFieldsAvailable:0,financialFieldsTotal:FINANCIAL_FIELDS.length,missingFields:FINANCIAL_FIELDS,conflicts:[],suppressedFields:[]},message:'ИНН не прошёл проверку формата и контрольной суммы.'};
  const budgetMs=Number.isFinite(timeoutMs)?Math.max(50,Math.min(30000,Math.floor(timeoutMs))):25000;
  const started=Date.now(), controller=new AbortController();
  // Eight providers can each have a pending request and a deadline observer.
  setMaxListeners(32,controller.signal);
  const budget={deadline:started+budgetMs,controller};
  const timer=setTimeout(()=>controller.abort(timeoutError()),budgetMs);
  try {
    return await researchBudget.run(budget,async()=>{
      const providers=[
        ['egrul','ФНС — ЕГРЮЛ','https://egrul.nalog.ru/',sourceEgrul],
        ['bo','ФНС — бухгалтерская отчётность','https://bo.nalog.gov.ru/',sourceBo],
        ['pb','ФНС — Прозрачный бизнес','https://pb.nalog.ru/',sourcePb],
        ['eecolog','Е-Досье / бухгалтерская отчётность','https://e-ecolog.ru/',sourceEecolog],
        ['xfirm','Xfirm','https://xfirm.ru/',sourceXfirm],
        ['firmoteka','Фирмотека','https://firmoteka.ru/',sourceFirmoteka],
        ['openweb','OpenWeb','https://www.openweb.ru/',sourceOpenweb],
        ['procurement','Гос-поставки / закупки','https://www.gos-postavki.ru/',sourceProcurement]
      ];
      const results=await Promise.all(providers.map(async([key,name,url,run])=>{
        try {
          ensureBudget();
          return await abortable(Promise.resolve().then(()=>{ensureBudget();return run(safeInn);}),controller.signal);
        } catch(e) {
          const timedOut=e.code==='BX_TIMEOUT' || controller.signal.aborted;
          return {source:{...sourceState(key,name,url,timedOut?'ограничен':'ошибка',timedOut?'Превышено время ожидания источника':e.message,0),timedOut},data:{}};
        }
      }));
      const research=composeResearch(safeInn,results);
      const timedOutSources=results.filter(r=>r.source.timedOut || /предел времени|время ожидания/i.test(r.source.detail)).map(r=>r.source.key);
      research.timing={budgetMs,elapsedMs:Date.now()-started,partial:timedOutSources.length>0};
      research.dataQuality.timedOutSources=timedOutSources;
      if(timedOutSources.length) research.warnings.unshift('Часть источников не ответила за отведённое время. Показаны только полученные и подтверждённые сведения.');
      return research;
    });
  } finally {clearTimeout(timer);}
}

module.exports={enrichCompany,isValidInn,formatRub,
  __test:{fetchText,MAX_RESPONSE_BYTES,numberFrom,moneyByUnit,pageIdentity,htmlFinancialHistory,sourceEgrul,sourceBo,sourcePb,sourceEecolog,sourceXfirm,sourceFirmoteka,composeResearch,buildSignals}};
