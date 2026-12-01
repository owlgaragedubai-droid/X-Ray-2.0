'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {enrichCompany,isValidInn,__test:t}=require('./company-intel');
const {selectFinancialEvidence,FINANCIAL_FIELDS}=require('./evidence-utils');
const INN='7707083893', OTHER='7813640377', IP='500100732259';
const YEAR=new Date().getUTCFullYear()-1;
function result(key,data,official=false) {
  return {source:{key,name:key,url:'https://example.test/'+key,status:'ok',official,identityVerified:data.inn===INN,retrievedAt:'2026-12-01T10:00:00.000Z'},data};
}
function snapshot(year,metrics,inn=INN) { return {year,inn,unit:'RUB',periodKind:'annual',metrics}; }
async function withFetch(fn, action) {
  const old=global.fetch; global.fetch=async (url,options)=>{
    const value=await fn(String(url),options);
    if(value instanceof Response) return value;
    return new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
  };
  try {return await action();} finally {global.fetch=old;}
}

test('ИНН: проверка суммы не принимает нули, буквы и чужую длину; ЮЛ и ИП поддержаны',()=>{
  assert.ok(isValidInn(INN)); assert.ok(isValidInn(IP));
  for(const x of ['0000000000','000000000000','abc'+INN,INN+'x','1234567890','123','']) assert.equal(isValidInn(x),false,x);
});
test('Отсутствующее число не становится нулём, минусы и нули сохраняются',()=>{
  for(const x of ['', ' ', '—', '-', 'n/a', 'null', 'год 2025', null, undefined, {}, true]) assert.equal(t.numberFrom(x),null,String(x));
  assert.equal(t.numberFrom('0'),0); assert.equal(t.numberFrom('−1 234,50'),-1234.5);
  assert.equal(t.numberFrom('(123,4)'),-123.4); assert.equal(t.moneyByUnit('-1,5','млн'),-1500000);
});
test('ЕГРЮЛ не принимает первую чужую компанию',async()=>{
  let requests=0;
  const got=await withFetch(url=>{requests++;return url.endsWith('/search-result/t')?{rows:[{i:OTHER,n:'Чужая компания'}]}:{t:'t'};},()=>t.sourceEgrul(INN));
  assert.equal(got.source.status,'нет данных'); assert.deepEqual(got.data,{}); assert.equal(requests,2);
});
test('ГИР БО не запрашивает отчётность первой чужой компании',async()=>{
  let requests=0;
  const got=await withFetch(()=>{requests++;return {content:[{inn:OTHER,id:99}]};},()=>t.sourceBo(INN));
  assert.equal(got.source.status,'нет данных'); assert.deepEqual(got.data,{}); assert.equal(requests,1);
});
test('Прозрачный бизнес не принимает чужой ИНН ни в списке, ни в подробной карточке',async()=>{
  const wrongList=await withFetch(()=>({ul:{data:[{inn:OTHER,token:'wrong'}]}}),()=>t.sourcePb(INN));
  assert.equal(wrongList.source.status,'нет данных');
  const wrongDetail=await withFetch(url=>url.includes('search-proc')?{ul:{data:[{inn:INN,token:'ok'}]}}:{vyp:{'ИНН':OTHER,'НаимЮЛПолн':'Чужая'}},()=>t.sourcePb(INN));
  assert.equal(wrongDetail.source.status,'нет данных'); assert.deepEqual(wrongDetail.data,{});
});
test('ГИР БО принимает только годовой период, сохраняет отрицательную прибыль и сравнительный год',async()=>{
  const got=await withFetch(url=>url.includes('advanced-search')?{content:[{inn:INN,id:10,shortName:'Компания'}]}:[
    {period:YEAR,typeCorrections:[{type:3,correction:{financialResult:{current2110:999999}}},{type:12,correction:{financialResult:{current2110:'200',previous2110:'100',current2400:'-5'},balance:{current1600:'',current1250:'0'}}}]}
  ],()=>t.sourceBo(INN));
  const report=t.composeResearch(INN,[got]);
  assert.equal(report.facts.revenue,200000); assert.equal(report.facts.netProfit,-5000);
  assert.equal(report.facts.assets,null); assert.equal(report.facts.cash,0);
  assert.equal(report.facts.revenuePrev,100000); assert.equal(report.ratios.revenueGrowth,1);
  assert.equal(report.evidence.revenue.reportingYear,YEAR); assert.equal(report.evidence.revenuePrev.reportingYear,YEAR-1);
  assert.equal(report.evidence.revenue.unit,'RUB'); assert.equal(report.evidence.revenue.entityInn,INN);
});
test('Нельзя использовать только промежуточный отчёт или неизвестные единицы',async()=>{
  for(const correction of [{type:3,correction:{financialResult:{current2110:123}}},{type:12,correction:{okei:'unknown',financialResult:{current2110:123}}}]) {
    const got=await withFetch(url=>url.includes('advanced-search')?{content:[{inn:INN,id:10}]}:[{period:YEAR,typeCorrections:[correction]}],()=>t.sourceBo(INN));
    assert.equal(got.data.financialHistory.length,0);
  }
});
test('Недостающая прибыль не заимствуется из другого года или другого источника',()=>{
  const r=t.composeResearch(INN,[result('bo',{inn:INN,legalName:'Компания',financialHistory:[snapshot(YEAR,{revenue:1000000})]},true),result('eecolog',{inn:INN,financialHistory:[snapshot(YEAR-1,{netProfit:200000}),snapshot(YEAR,{netProfit:300000})]})]);
  assert.equal(r.facts.revenue,1000000); assert.equal(r.facts.netProfit,null); assert.equal(r.ratios.netMargin,null);
  assert.equal(r.evidence.netProfit.status,'missing'); assert.equal(r.facts.latestYear,YEAR);
});
test('Чужая сущность и год без подтверждения исключаются из расчётов',()=>{
  const r=t.composeResearch(INN,[result('bo',{inn:INN,legalName:'Компания',financialHistory:[snapshot(YEAR,{revenue:1000},OTHER),snapshot(null,{revenue:999})]},true)]);
  assert.equal(r.facts.revenue,null); assert.equal(r.financialSnapshot,null); assert.equal(r.ratios.netMargin,null);
});
test('Противоречащие цифры помечаются и не используются в сравнении',()=>{
  const r=t.composeResearch(INN,[result('bo',{inn:INN,financialHistory:[snapshot(YEAR,{revenue:1000000,netProfit:50000})]},true),result('eecolog',{inn:INN,financialHistory:[snapshot(YEAR,{revenue:3000000,netProfit:50000})]})]);
  assert.equal(r.evidence.revenue.status,'conflict'); assert.equal(r.facts.revenue,null); assert.equal(r.ratios.netMargin,null);
  assert.equal(r.dataQuality.conflicts.length,1); assert.notEqual(r.confidence,'высокая');
});
test('Годовые таблицы читаются по колонкам, а не путём склейки чисел разных лет',()=>{
  const html='<h1>Компания</h1><p>ИНН: '+INN+'</p><p>Единица измерения: тыс. руб.</p><table><tr><th>Наименование</th><th>Код</th><th>За '+YEAR+' год</th><th>За '+(YEAR-1)+' год</th></tr><tr><td>Выручка</td><td>2110</td><td>1 234</td><td>900</td></tr><tr><td>Чистая прибыль</td><td>2400</td><td>(50)</td><td>—</td></tr></table>';
  const history=t.htmlFinancialHistory(html,INN,YEAR);
  assert.equal(history[0].metrics.revenue,1234000); assert.equal(history[0].metrics.netProfit,-50000);
  assert.equal(history[1].metrics.revenue,900000); assert.equal(history[1].metrics.netProfit,undefined);
  assert.deepEqual(t.htmlFinancialHistory(html.replace('тыс. руб.','не указано'),INN,YEAR),[]);
  assert.deepEqual(t.htmlFinancialHistory(html,OTHER,YEAR),[]);
});
test('Упоминание ИНН в случайном тексте не подтверждает компанию',()=>{
  assert.equal(t.pageIdentity('Это описание и число '+INN,INN),false);
  assert.equal(t.pageIdentity('ИНН '+OTHER+' Похожие компании ИНН '+INN,INN),false);
  assert.equal(t.pageIdentity('<b>ИНН</b><span>'+INN+'</span>',INN),true);
});
test('Неизвестный год в карточке не превращается в официальный финансовый факт',()=>{
  const r=t.composeResearch(INN,[result('xfirm',{inn:INN,legalName:'Компания',revenue:1000000,netProfit:-40000,suppressedFinancialFields:['revenue','netProfit']})]);
  assert.equal(r.facts.revenue,null); assert.equal(r.facts.netProfit,null); assert.equal(r.dataQuality.suppressedFields.length,2);
  assert.equal(r.confidence,'средняя');
});
test('Нулевая выручка не приводит к бесконечной рентабельности',()=>{
  const r=t.composeResearch(INN,[result('bo',{inn:INN,financialHistory:[snapshot(YEAR,{revenue:0,netProfit:-10})]},true)]);
  assert.equal(r.facts.revenue,0); assert.equal(r.ratios.netMargin,null); assert.equal(r.evidence.revenue.status,'verified');
});
test('Все отрасли: нет универсального плохого бизнеса из маржи 1% или отсутствия отчётности',async()=>{
  const r=t.composeResearch(INN,[result('bo',{inn:INN,financialHistory:[snapshot(YEAR,{revenue:1000000,netProfit:10000,currentAssets:500,currentLiabilities:1000})]},true)]);
  assert.equal(r.ratios.netMargin,.01);
  assert.equal(r.signals.some(x=>x.title==='Низкая чистая рентабельность'),false);
  assert.equal(r.signals.some(x=>x.title.includes('Оборотных')&&x.tone==='bad'),false);
  assert.equal(r.leadRecommendation.includes('Высокий приоритет'),false);
  const ip=t.composeResearch(IP,[]); assert.equal(ip.facts.revenue,null);assert.equal(ip.profile.entityType,'ИП');
  assert.equal(ip.signals.some(x=>x.tone==='bad'),false);
  const invalid=await enrichCompany({inn:'0000000000'});assert.equal(invalid.status,'ошибка ИНН');
});
test('Нулевой штат сохраняется, год штата не берётся от другого источника',()=>{
  const r=t.composeResearch(INN,[result('pb',{inn:INN,employees:null,employeesYear:String(YEAR)}),result('xfirm',{inn:INN,employees:0})]);
  assert.equal(r.profile.employees,0);assert.equal(r.profile.employeesYear,'');
});

test('Общий дедлайн возвращает уже полученные факты и прекращает ожидание зависшего источника',async()=>{
  let slowSignal;
  const started=Date.now();
  const report=await withFetch((url,options)=>{
    if(url.startsWith('https://xfirm.ru/')) {slowSignal=options.signal;return new Promise(()=>{});}
    if(url==='https://egrul.nalog.ru/') return {t:'fast'};
    if(url.includes('search-result/')) return {rows:[{i:INN,n:'Быстрая подтверждённая компания'}]};
    if(url.includes('advanced-search')) return {content:[{inn:INN,id:10,shortName:'Компания'}]};
    if(url.includes('/bfo/')) return [{period:YEAR,typeCorrections:[{type:12,correction:{financialResult:{current2110:321,current2400:-5}}}]}];
    if(url.includes('pb.nalog.ru')) return {ul:{data:[{inn:INN,name:'Компания'}]}};
    return {};
  },()=>enrichCompany({inn:INN,timeoutMs:500}));
  assert.ok(Date.now()-started<1800,'Исследование должно закончиться на общем дедлайне');
  assert.equal(report.facts.revenue,321000);assert.equal(report.facts.netProfit,-5000);
  assert.equal(report.evidence.revenue.status,'verified');assert.equal(report.evidence.revenue.entityInn,INN);
  assert.equal(report.timing.partial,true);assert.ok(report.dataQuality.timedOutSources.includes('xfirm'));
  assert.equal(report.sources.find(s=>s.key==='xfirm').status,'ограничен');assert.equal(slowSignal.aborted,true);
});
test('Дедлайны параллельных исследований не отменяют соседний запрос и не смешивают ИНН',async()=>{
  const reports=await withFetch(async(url,options)=>{
    if(url.startsWith('https://xfirm.ru/')) {
      await new Promise(resolve=>setTimeout(resolve,150));
      const inn=url.split('/').pop();
      return new Response('<h1>ООО «Компания '+inn+'»</h1><p>ИНН: '+inn+'</p><p>'+('Описание '.repeat(80))+'</p>',{status:200});
    }
    if(url==='https://egrul.nalog.ru/') return {t:new URLSearchParams(options.body).get('query')};
    if(url.includes('search-result/')) {const inn=url.split('/').pop();return {rows:[{i:inn,n:'Компания '+inn}]};}
    if(url.includes('advanced-search')) {const inn=new URL(url).searchParams.get('query');return {content:[{inn,id:inn,shortName:'Компания '+inn}]};}
    if(url.includes('/bfo/')) return [{period:YEAR,typeCorrections:[{type:12,correction:{financialResult:{current2110:100}}}]}];
    return {};
  },()=>Promise.all([enrichCompany({inn:INN,timeoutMs:80}),enrichCompany({inn:OTHER,timeoutMs:600})]));
  assert.equal(reports[0].timing.partial,true);
  assert.equal(reports[1].timing.partial,false);
  assert.equal(reports[0].evidence.inn.entityInn,INN);assert.equal(reports[1].evidence.inn.entityInn,OTHER);
  assert.equal(reports[1].sources.find(s=>s.key==='xfirm').status,'ok');
});
test('Размер ответа ограничен 2 МБ по заголовку и в потоке без Content-Length',async()=>{
  let cancelled=false;
  const huge=()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(t.MAX_RESPONSE_BYTES+1));},cancel(){cancelled=true;}}),{status:200});
  await withFetch(()=>huge(),()=>assert.rejects(t.fetchText('https://example.test/huge'),/2 МБ/));
  assert.equal(cancelled,true);
  await withFetch(()=>new Response('small',{status:200,headers:{'content-length':String(t.MAX_RESPONSE_BYTES+1)}}),()=>assert.rejects(t.fetchText('https://example.test/announced'),/2 МБ/));
});

test('Единицы финансовой таблицы не заимствуются из уставного капитала или другой таблицы',()=>{
  const table=(code,value)=>'<table><tr><th>Показатель</th><th>Код</th><th>За '+YEAR+' год</th></tr><tr><td>Показатель</td><td>'+code+'</td><td>'+value+'</td></tr></table>';
  const identity='<p>ИНН '+INN+'</p>';
  const capital='<p>Уставный капитал 10 тыс. руб.</p>';
  const explicitRub='<p>Единица измерения: руб.</p>';
  const correct=t.htmlFinancialHistory(identity+capital+explicitRub+table('2110',1200),INN,YEAR);
  assert.equal(correct[0].metrics.revenue,1200);
  assert.deepEqual(t.htmlFinancialHistory(identity+capital+table('2110',1200),INN,YEAR),[]);
  const separate=identity+'<p>Единица измерения: тыс. руб.</p>'+table('1600',5)+explicitRub+table('2110',1200);
  const history=t.htmlFinancialHistory(separate,INN,YEAR);
  assert.equal(history[0].metrics.assets,5000);assert.equal(history[0].metrics.revenue,1200);
});
test('Квартальная/промежуточная таблица не становится годовой из-за числа года в колонке',()=>{
  const table='<table><tr><th>Показатель</th><th>Код</th><th>За '+YEAR+' год</th></tr><tr><td>Выручка</td><td>2110</td><td>1200</td></tr></table>';
  const identity='<p>ИНН '+INN+'</p>',unit='<p>Единица измерения: руб.</p>';
  for(const period of ['Отчёт за 1 квартал '+YEAR,'Промежуточная финансовая отчётность за '+YEAR,'Отчёт за 9 месяцев '+YEAR,'Период с 01.01.'+YEAR+' по 31.03.'+YEAR]) {
    assert.deepEqual(t.htmlFinancialHistory(identity+'<h2>'+period+'</h2>'+unit+table,INN,YEAR),[],period);
  }
  assert.deepEqual(t.htmlFinancialHistory(identity+unit+table.replace('За '+YEAR+' год',String(YEAR)),INN,YEAR),[],'Один год без смысла периода недостаточен');
  const annual=identity+'<h2>Годовая бухгалтерская отчётность</h2>'+unit+table.replace('За '+YEAR+' год',String(YEAR));
  assert.equal(t.htmlFinancialHistory(annual,INN,YEAR)[0].metrics.revenue,1200);
});

test('Таблица похожей компании не присваивается ИНН в верхней части страницы',()=>{
  const table='<p>Единица измерения: тыс. руб.</p><table><tr><th>Показатель</th><th>Код</th><th>За '+YEAR+' год</th></tr><tr><td>Выручка</td><td>2110</td><td>999</td></tr></table>';
  const primary='<p>ИНН '+INN+'</p>';
  assert.deepEqual(t.htmlFinancialHistory(primary+'<div>Похожие компании: ИНН '+OTHER+'</div>'+table,INN,YEAR),[]);
  assert.deepEqual(t.htmlFinancialHistory(primary+'<div>Другая организация, ИНН '+OTHER+'</div>'+table,INN,YEAR),[]);
  assert.deepEqual(t.htmlFinancialHistory(primary+'<div>Похожие <span>компании</span>: ИНН '+OTHER+'</div>'+table,INN,YEAR),[]);
  assert.deepEqual(t.htmlFinancialHistory(primary+'<div>Похожие <span>компании</span>: ООО «Чужая»</div>'+table,INN,YEAR),[]);
  assert.equal(t.htmlFinancialHistory(primary+table,INN,YEAR)[0].metrics.revenue,999000);
});
test('Xfirm не создаёт риск недостоверности из отрицания или неподтверждённой текстовой фразы',async()=>{
  for(const phrase of ['Сведения о недостоверности: отсутствуют','Есть отметка о недостоверности']) {
    const html='<h1>ООО «Компания»</h1><p>ИНН '+INN+'</p><p>'+phrase+'</p><p>'+('Описание '.repeat(80))+'</p>';
    const source=await withFetch(()=>new Response(html,{status:200}),()=>t.sourceXfirm(INN));
    assert.equal(source.source.status,'ok');assert.equal(source.data.hasUnreliableData,null);
    const report=t.composeResearch(INN,[source]);
    assert.equal(report.signals.some(signal=>signal.title==='Есть отметка о недостоверности сведений'),false);
  }
  const confirmed=t.composeResearch(INN,[result('pb',{inn:INN,hasUnreliableData:true},true)]);
  assert.equal(confirmed.signals.some(signal=>signal.title==='Есть отметка о недостоверности сведений'),true);
});
