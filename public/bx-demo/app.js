import {definition,sampleInput,businessText,evaluateBusiness,fmt} from './business.js?v=2'
import icons from './icons.js?v=2'
import {modules,messages,samples,queries,library,jobs,fieldNames} from './core.js?v=2'
import {reportFor,lineFor} from './reports.js?v=2'
import {makeTask,read,count,formatTime} from './state.js?v=2'
import {readDocument} from './files.js'
import {paint} from './shapes.js?v=2'
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)]
const app=$('#app'),modal=$('#modal')
const esc=x=>String(x??'').replace(/[<>"'&]/g,z=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'}[z]))
const icon=(name,size=18)=>'<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||'')+'</svg>'
const sym=(i,size=19)=>`<span class="sym c${i}">${icon(modules[i].icon,size)}</span>`
const button=(action,label,ico,cls='btn',data='')=>`<button type="button" class="${cls}" data-action="${action}" ${data}>${ico?icon(ico):''}${label}</button>`
const tiny=(action,label,ico,data='')=>button(action,'',ico,'iconbtn',`title="${label}" aria-label="${label}" ${data}`)
const option=(id,name,selected)=>`<option value="${id}" ${String(id)===String(selected)?'selected':''}>${esc(name)}</option>`
const select=(id,label,options)=>`<span class="select"><select id="${id}" aria-label="${label}">${options}</select>${icon('chevron-down',16)}</span>`
const href=t=>'#'+modules[t.m].id+'/'+t.id
let db=read(),member=-1,route='home',current,filter={m:'all',s:'all',q:'',type:'all'},limit=25
let timer, job=0, collapsed=false, focusResult=false
function toast(msg){
 const el=$('#toast')
 el.textContent=msg;el.classList.add('show');clearTimeout(timer);timer=setTimeout(()=>el.classList.remove('show'),3700)
}
function update(next){
 if(next.tasks.length>150||next.sources.length>30){toast('Лимит демосессии достигнут. Скачайте отчёт и очистите демо.');return false}
 db=next;return true
}
function go(hash,result=false){
 if(modal.open)modal.close()
 focusResult=result
 if(location.hash===hash)render()
 else location.hash=hash
}
function dialog(title,content,cls=''){
 modal.className=cls
 modal.innerHTML=`<div class="dhead"><h2 id="modal-heading">${title}</h2>${tiny('close','Закрыть','x')}</div><div class="dbody">${content}</div>`
 if(!modal.open)modal.showModal()
 modal.scrollTop=0
}
function nav(id,name,ic,m=-1){
 return `<a href="#${id}" class="nav ${route===id?'active':''}" ${route===id?'aria-current="page"':''} title="${name}">${m<0?icon(ic,19):sym(m,19)}<span class="navlabel">${name}</span></a>`
}
function businessForm(m,t){
 const d=definition(m),v=t?.input??sampleInput(m)
 const buildField=f=>{
   const ctrl=f.type==='choice'
     ?select('v-'+f.key,f.label,f.values.map(label=>option(label,label,v[f.key])).join(''))
     :'<input id="v-'+f.key+'" autocomplete="off" type="text" '+(f.type==='number'&&f.min>=0?'inputmode="decimal" ':'')+' maxlength="160" value="'+esc(v[f.key])+'" '+(f.optional?'placeholder="При завершении задачи"':'required')+'/>'
   return '<label class="field">'+esc(f.label)+ctrl+'</label>'
 }
 return '<form novalidate id="form" autocomplete="off" class="panel sourcepanel bizform"><div class="panelhead"><h2>'+d.heading+'</h2>'+button('bizsamples','Примеры','layers-3','textbtn')+'</div>'+
 '<p class="bizintro">'+(t&&!t.demo?'При сохранении эта запись обновится. Для нового примера нажмите «Новая задача».':'В форме уже есть пример. Измените значения или сразу нажмите «'+d.run+'».')+'</p>'+
 '<div class="bizfields">'+d.fields.map(buildField).join('')+'</div><div class="error" role="alert" id="error"></div>'+
 '<button class="btn primary wide" id="run">'+icon('sparkles')+d.run+'</button><small class="note">'+d.tip+'</small>'+
 (d.original?'<a class="bizoutside" target="_blank" rel="noopener noreferrer" href="'+d.original[1]+'">'+d.original[0]+'<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 13 13 3M4 3h9v9"/></svg></a>':'')+'</form>'
}
function chooseBiz(i){
 const d=definition(member)
 const v=sampleInput(member,i)
 for(const f of d.fields)$('#v-'+f.key).value=v[f.key]
 if(modal.open)modal.close()
 setError('')
 dirtyBiz()
}
function examplesBiz(){
 const d=definition(member)
 dialog('Примеры · '+d.name,d.samples.map((a,i)=>{
   const ex=evaluateBusiness(member,sampleInput(member,i))
   return button('bizexample','<span><b>'+esc(ex.title)+'</b><small>'+esc(ex.result.line)+'</small></span>',d.icon,'choice','data-i="'+i+'"')
 }).join(''))
}
function bizInput(){
 return Object.fromEntries(definition(member).fields.map(f=>[f.key,$('#v-'+f.key).value]))
}
function dirtyBiz(){
 const banner=$('#bizchanged')
 if(banner)banner.hidden=false
 const panel=$('.samplepanel')
 if(panel){
   const d=definition(member)
   try{
     const ex=evaluateBusiness(member,bizInput())
     panel.innerHTML='<div class="samplecap">'+icon(d.icon,18)+'Предварительный результат</div>'+renderBusiness(ex.result)+
      '<small class="note">Нажмите «'+d.run+'», чтобы добавить результат в историю и отчёт.</small>'+
      '<a class="btn" href="#reports/'+d.id+'/samples">'+icon('list-checks')+'Открыть пример отчёта</a>'
   }catch(err){
     panel.innerHTML='<div class="samplecap">'+icon(d.icon,18)+'Предварительный результат</div><p class="bizintro">'+esc(err.message)+'</p>'
   }
 }
}
function runBiz(){
 const input=bizInput()
 let t
 try{t=makeTask(member,input)}catch(err){return setError(err.message)}
 const existing=member===7?db.tasks.find(r=>!r.demo&&r.m===7&&r.input.area===input.area):current&&!current.demo?current:null
 if(existing)t.id=existing.id
 if(!update({...db,tasks:[t,...db.tasks.filter(row=>row.id!==t.id)]}))return
 window.bxToolStats?.trial(modules[member].id)
 go(href(t),true)
}
function businessOutput(m,t){
 const d=definition(m)
 if(!t){
   const ex=evaluateBusiness(m,sampleInput(m))
   return '<div class="samplepanel"><div class="samplecap">'+icon(d.icon,18)+'Пример результата</div>'+renderBusiness(ex.result)+
   '<a class="btn" href="#reports/'+d.id+'/samples">'+icon('list-checks')+'Открыть пример отчёта</a></div>'
 }
 return '<p id="bizchanged" hidden>Вы изменили данные. Нажмите «'+d.run+'», чтобы обновить результат.</p>'+
 renderBusiness(t.result)+'<div class="actions"><a href="#reports/'+d.id+'/'+(t.demo?'samples':'own')+'" class="btn primary">'+icon('list-checks')+'Открыть отчёт</a>'+
 button('again','Новая задача','plus','btn')+'</div>'
}
function renderBusiness(r){
 return '<div class="bizvalue">'+esc(r.headline)+'</div><dl class="bizdata">'+r.details.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd></div>').join('')+
 '</dl><div class="bizaction"><b>Следующий шаг</b><p>'+esc(r.action)+'</p></div>'
}
const families=[['Диагностика и управление',4,8],['Решения и продажи',8,11],['ИИ-помощники',0,4]]
const ordered=families.flatMap(([,a,b])=>Array.from({length:b-a},(_,j)=>a+j))
function groupedCards(){
 return families.map(([name,from,end])=>'<section class="family"><h2>'+name+'</h2><div class="cards '+(from===8?'trio':'')+'">'+modules.slice(from,end).map((m,j)=>{
   const i=j+from
   return '<a href="#'+m.id+'" class="card c'+i+'"><canvas width="708" height="420" data-shape="'+i+'" aria-hidden="true"></canvas><div class="cardcopy"><h3>'+m.name+'</h3><span>'+m.desc+'</span></div></a>'
 }).join('')+'</div></section>').join('')
}
function reportNavigation(m,scope){
 const [,from,to]=families.find(([,a,b])=>m>=a&&m<b)
 const direct=modules.slice(from,to).map((x,j)=>'<a class="tab '+(from+j===m?'sel':'')+'" href="#reports/'+x.id+'/'+scope+'">'+sym(from+j)+x.name+'</a>').join('')
 return '<div class="biznav"><div class="segments">'+direct+'</div>'+select('switchreport','Выбрать отчёт',option('','Другой отчёт','')+families.map(([label,a,b])=>'<optgroup label="'+label+'">'+modules.slice(a,b).map(x=>option(x.id,x.name,'')).join('')+'</optgroup>').join(''))+'</div>'
}

function layout(body){
 const pageTitle=member>=0?modules[member].name:route==='reports'?'Отчёты':route==='history'?'История задач':'Обзор'
 document.title='BX — '+pageTitle
 app.innerHTML=`<div class="layout ${collapsed?'small':''}">
 <button data-action="menu" class="shade" aria-label="Закрыть меню"></button>
 <aside>
  <div class="brand"><a href="#home" aria-label="BX, обзор"><img src="/bx-demo/bx.svg" alt="BX" width="56" height="28"></a>${tiny('menu','Свернуть меню','panel-left')}</div>
  <nav>${nav('home','Обзор','layout-dashboard')}${nav('reports','Отчёты','list-checks')}${nav('history','История задач','history')}
  ${families.map(([label,from,end])=>'<div class="navcap">'+label+'</div>'+modules.slice(from,end).map((m,i)=>nav(m.id,m.name,m.icon,from+i)).join('')).join('')}</nav>
  <div class="bottom"><a class="nav" href="/tools">${icon("layers-3")}<span class="navlabel">Все инструменты BX</span></a>
   ${button('help','<span class="navlabel">О демоверсии</span>','circle-help','nav','title="О демоверсии"')}
   ${button('data','<span class="navlabel">Настройки</span>','settings-2','nav','title="Настройки"')}
   <div class="profile"><span class="avatar">${icon('flask-conical',19)}</span><div class="navlabel"><b>Демо-режим</b><small>Тестовая сессия</small></div></div>
  </div>
 </aside>
 <div class="main">
 <header><div class="row crumbs">${tiny('menu','Открыть меню','menu','id="mobile-toggle"')}<a class="brandmobile" href="#home"><img src="/bx-demo/bx.svg" alt="BX" width="43"></a>
 <a href="#home" class="rootcrumb">Демо BX</a>${icon('chevron-right',15)}<span>${pageTitle}</span></div>
 <div class="row tools">${button('search','<span>Поиск задач</span><kbd>'+(navigator.platform.includes('Mac')?'⌘ K':'Ctrl K')+'</kbd>','search','quick','aria-label="Поиск задач"')}
 <span class="divider"></span><a class="leave" href="/tools">Выйти из демо</a></div></header>
 <main><div class="notice">${icon('flask-conical',17)}<span>Только вымышленные данные. Очистка при выходе, обновлении страницы или через 15 минут бездействия.</span>${button('reset','Очистить','trash-2','textbtn')}</div>${body}</main></div></div>`
}
function status(t){
 if(t.review)return '<span class="badge pending">На проверке</span>'
 return '<span class="badge done">Готово</span>'
}
function rows(tasks){
 return tasks.length?`<div class="table" role="table" aria-label="Задачи">
  <div role="row" class="tr th"><span role="columnheader">Задача</span><span role="columnheader">Инструмент</span><span role="columnheader">Статус</span><span role="columnheader" title="По Москве">Время, мск</span><span></span></div>
  ${tasks.map(t=>`<a href="${href(t)}" class="tr record" data-result="true">
  <span class="taskname"><span class="tile c${t.m}">${icon(modules[t.m].icon,18)}</span><span class="tasklabel" title="${esc(t.title)}">${esc(t.title)}${route==='history'&&t.demo?'<small>Демо</small>':''}</span></span>
  <span class="who">${modules[t.m].name}</span><span class="state">${status(t)}</span>
  <time>${formatTime(t.at)}</time>${icon('chevron-right',17)}</a>`).join('')}</div>`:
  '<div class="empty">'+icon('inbox',28)+'<b>Задач пока нет</b><p>Создайте задачу или измените фильтры.</p></div>'
}
function recent(m=-1){
 const list=db.tasks.filter(t=>m===-1||t.m===m)
 return `<section class="recent"><div class="sectionhead"><h2>Последние задачи</h2>${button('all','Вся история','history','textbtn',`data-m="${m}"`)}</div>${rows(list.slice(0,m===-1?6:4))}</section>`
}
function home(){
 const n=db.tasks.length,wait=db.tasks.filter(t=>t.review).length
 return `<div class="pagehead"><div><h1>Панель управления</h1>
 <div class="summary">${button('all',count(n),'','subtle')}${button('all',(n-wait)+' готово','','subtle ready','data-s="done"')}${button('all',wait+' на проверке','','subtle waiting','data-s="review"')}</div>
 </div>${button('new','Новая задача','plus','btn primary')}</div>
 ${groupedCards()}
 ${recent()}`
}
function history(){
 return `<div class="pagehead"><h1>История задач</h1>${button('new','Новая задача','plus','btn primary')}</div>
 <div class="filters"><label class="find">${icon('search')}<input autocomplete="off" type="search" aria-label="Поиск по задачам" placeholder="Поиск по задачам" id="filterQ" value="${esc(filter.q)}" maxlength="160"></label>
 ${select('filterM','Инструмент',option('all','Все инструменты',filter.m)+ordered.map(i=>option(i,modules[i].name,filter.m)).join(''))}
 ${select('filterS','Статус',[['all','Все статусы'],['review','На проверке'],['done','Готово']].map(([i,n])=>option(i,n,filter.s)).join(''))}
 ${select('filterT','Источник',[['all','Все задачи'],['own','Мои задачи'],['demo','Демо']].map(([i,n])=>option(i,n,filter.type)).join(''))}
 ${tiny('resetfilter','Сбросить фильтры','rotate-ccw')}</div><div id="histbody"></div>`
}
function match(t,q){return [t.title,modules[t.m].name,JSON.stringify(t.input),JSON.stringify(t.result)].join(' ').toLowerCase().replaceAll('ё','е').includes(q.toLowerCase().replaceAll('ё','е').trim())}
function filterRows(){
 let filtered=db.tasks.filter(t=>(filter.m==='all'||filter.m==t.m)&&(filter.s==='all'||t.review===(filter.s==='review'))&&(filter.type==='all'||t.demo===(filter.type==='demo'))&&match(t,filter.q))
 $('#histbody').innerHTML=`<div class="sectionhead"><span class="muted">${count(filtered.length)}</span></div>${rows(filtered.slice(0,limit))}${filtered.length>limit?button('more','Показать ещё',null,'btn more'):''}`
}
const titleInput=(title,placeholder)=>`<label class="field">Название<input autocomplete="off" maxlength="120" type="text" id="tasktitle" value="${esc(title)}" placeholder="${placeholder}"></label>`
function forms(m,t){
 if(m>=4)return businessForm(m,t)
 const val=t?.input??''
 let h=''
 if(m===0)h=`${titleInput(t?.title,'Определится по тексту')}<label class="field">Текст обращения<textarea autocomplete="off" maxlength="5000" rows="8" id="body" placeholder="Например, не получается войти в кабинет. Код подтверждения не приходит…">${esc(val)}</textarea></label>`
 if(m===1)h=`<label class="drop" id="drop">${icon('cloud-upload',25)}<b>Выбрать файл</b><small>PDF, DOCX, TXT, MD · до 5 МБ</small><input autocomplete="off" type="file" id="file" accept=".pdf,.docx,.txt,.md"></label>
 ${titleInput(t?.title,'Имя тестового документа')}<label class="field">Текст документа<textarea autocomplete="off" rows="8" maxlength="50000" id="body" placeholder="Или вставьте текст сюда…">${esc(val)}</textarea></label>`
 if(m===2)h=`<label class="field">Вопрос<textarea autocomplete="off" rows="3" maxlength="450" id="body" placeholder="Что нужно для оформления командировки?">${esc(val)}</textarea></label>
 <div class="quickq">${queries.slice(0,3).map((q,i)=>button('example',q,'','chip','data-i="'+i+'"')).join('')}</div>
 <div class="sourcesbar">${icon('library')}<span>${count(library.length+db.sources.length,['источник','источника','источников'])}</span>${button('sources','Открыть базу','','textbtn')}</div>`
 if(m===3){
   job=val?.job??job
   const j=jobs[job]
   h=`<label class="field">Вакансия${select('job','Вакансия',jobs.map((x,i)=>option(i,x.name,job)).join(''))}</label>
   <div class="criteria">${j.criteria.map(k=>'<span>'+k+'</span>').join('')}</div>
   <div class="sectionhead"><b>Тестовые анкеты</b>${button('selectall','Выбрать все','','textbtn')}</div>
   <div class="candidates">${j.profiles.map(([label,txt],i)=>`<label class="candidate"><input autocomplete="off" type="checkbox" name="p" value="${i}" ${!val||val.indices.includes(i)?'checked':''}><span><b>${label}</b><small>${txt}</small></span></label>`).join('')}</div>`
 }
 return `<form autocomplete="off" id="form" class="panel sourcepanel">
 <div class="panelhead"><h2>${['Обращение','Документ','Поиск по базе','Анкеты'][m]}</h2>${m<2?button('samples','Примеры','layers-3','textbtn'):''}</div>
 ${h}
 <div class="error" role="alert" id="error"></div>
 <button class="btn primary wide" id="run">${icon(m===2?'search':'sparkles')}${['Обработать обращение','Извлечь данные','Найти ответ','Разобрать анкеты'][m]}</button>
 <small class="note">${['Ответ останется в черновиках. Отправки нет.','Используйте только вымышленные данные.','Поиск работает только по материалам этой базы.','Без рейтинга и решений о найме.'][m]}</small>
 </form>`
}
function getRecord(id){return [...db.sources,...library].find(x=>x.id===id)}
function output(m,t){
 if(m>=4)return businessOutput(m,t)
 if(!t)return `<div class="blank c${m}"><div class="bigicon">${icon(modules[m].icon,31)}</div><h3>${['Здесь появится черновик','Здесь появятся данные','Здесь появятся источники','Здесь появится разбор'][m]}</h3><p>${['Введите сообщение или выберите пример. Помощник определит тему и приоритет.','Загрузите файл или возьмите пример. Можно будет сверить и исправить каждое поле.','Задайте вопрос или выберите готовый. К каждому совпадению можно открыть исходный материал.','Выберите одну или несколько анкет. По каждому критерию появится цитата или вопрос для уточнения.'][m]}</p></div>`
 const r=t.result
 if(m===0)return `<div class="facts">${[['Тема',r.topic],['Отдел',r.team],['Приоритет',r.priority]].map(([k,v])=>`<div><small>${k}</small><b>${esc(v)}</b></div>`).join('')}</div>
 <label class="field">Черновик ответа<textarea autocomplete="off" rows="8" id="draft" maxlength="5000">${esc(r.draft)}</textarea></label>
 <div class="actions">${button('check',t.review?'Сохранить проверку':'Сохранить правки','check','btn primary')}${button('copy','Копировать','copy')}</div>`
 if(m===1)return `<div class="fields">${fieldNames.map((name,i)=>`<label class="field">${name}<input autocomplete="off" class="extracted" value="${esc(r.fields[i])}" maxlength="240" placeholder="Не найдено"></label>`).join('')}</div>
 <div class="actions">${button('check',t.review?'Сохранить проверку':'Сохранить правки','check','btn primary')}${button('addsource',db.sources.some(s=>s.id===t.id)?'В базе знаний':'В базу знаний','book-open')}</div>
 <small class="note">В базу попадает исходный текст. Проверьте значения перед использованием.</small>`
 if(m===2){
   if(!r.matches.length)return '<div class="blank compact">'+icon('text-search',30)+'<h3>Совпадений нет</h3><p>Попробуйте другие слова или добавьте документ в базу знаний. По внешним сайтам поиск не ведётся.</p></div>'
   return r.matches.map((h,i)=>`<div class="excerpt">${i===0?'<b>Ответ из источника</b>':'<small>Ещё по теме</small>'}<p>${esc(h.snippet)}</p>
   ${getRecord(h.ref)?button('source',esc(h.title),'book-open','textbtn link','data-id="'+h.ref+'"'):'<small>'+esc(h.title)+' · источник удалён</small>'}</div>`).join('')+button('copy','Копировать ответ','copy')
 }
 return `<div class="ethics">${icon('shield-check')}<span>Проверяем только сведения об опыте. Отсутствие примера в анкете ничего не говорит об уровне навыка. Решение принимает человек.</span></div>
 ${r.profiles.map((p,i)=>`<details class="profiledetail" ${i===0?'open':''}><summary>${p.label}${icon('chevron-down')}</summary>${p.skills.map(s=>`<div class="skill"><div><b>${esc(s.key)}</b><span class="${s.unclear?'missing':'found'}">${s.unclear?'Уточнить':'Есть пример'}</span></div>
 ${s.quote?'<p>«'+esc(s.quote)+'»</p>':''}${s.unclear?'<p>'+esc(s.question)+'</p>':''}</div>`).join('')}</details>`).join('')}`
}
function workspace(m,t){
 let mod=modules[m]
 return `<div class="pagehead space"><div><h1>${sym(m,29)}${mod.name}</h1><p>${mod.hint}</p></div>${t?button('again','Новая задача','plus','btn'):''}</div>
 ${clipBar(m)}
 <section class="workspace c${m}">${forms(m,t)}
 <div class="panel result" id="output" tabindex="-1">
 <div class="panelhead"><h2>${m>=4&&!t?'Что вы получите':'Результат'}</h2>${t?status(t):''}</div>
 ${t?`<div class="meta">${t.demo?'Пример · ':''}${formatTime(t.at,true)} мск${t.checkedAt?' · Проверено '+formatTime(t.checkedAt,true):''}</div>`:''}
 ${output(m,t)}
 ${t?`<div class="export">${button('download','Скачать результат','download','textbtn')}${tiny('delete','Удалить задачу','trash-2')}</div>`:''}
 </div></section>${recent(m)}${callToAction(m)}`
}
function render(){
 if(modal.open)modal.close()
 let [page,id,kind,idx]=location.hash.slice(1).split('/')
 member=modules.findIndex(m=>m.id===page)
 route=member>=0?page:page==='reports'?'reports':page==='history'?'history':'home'
 current=id?db.tasks.find(t=>t.id===id&&t.m===member):null
 const isFilm=member>=0&&['guide','report'].includes(id)
 if(member>=0&&id&&!current&&!isFilm){historyReplace('#'+page);toast('Сеанс завершён. Начните новый пример.')}
 layout(member>=0?workspace(member,current):route==='reports'?reportScreen(id,kind,idx):route==='history'?history():home())
 if(member>=0)window.bxToolStats?.open(modules[member].id)
 if(route==='reports')window.bxToolStats?.open(modules.find(x=>x.id===id)?.id||'company')
 scrollTo(0,0)
 if(isFilm){historyReplace('#'+page);showClip(member,id)}
 if(route==='home')paint()
 if(route==='reports'&&idx!==undefined&&matchMedia('(max-width: 930px)').matches)$('#selection')?.scrollIntoView({block:'start'})
 if(member>=4&&current&&focusResult&&!matchMedia('(max-width: 930px)').matches)$('#output').scrollIntoView({block:'nearest'})
 if(route==='history')filterRows()
 if(member===1)dropzone()
 if(member===3)checkAllText()
 if(current&&focusResult&&matchMedia('(max-width: 930px)').matches)$('#output').scrollIntoView({block:'start'})
 focusResult=false
}
window.addEventListener('hashchange',render)
function setError(text){
 if($('#error'))$('#error').textContent=text
 else toast(text)
}
function checkAllText(){
 const b=$('[data-action="selectall"]')
 if(b)b.textContent=$$('input[name=p]:checked').length===jobs[job].profiles.length?'Снять выбор':'Выбрать все'
}
let uploadId=0
async function upload(file){
 if(!file)return
 const token=++uploadId,run=$('#run'),drop=$('#drop')
 run.disabled=true
 setError('')
 drop.querySelector('b').textContent='Читаю документ…'
 try{
   const body=await readDocument(file)
   if(!run.isConnected||token!==uploadId)return
   $('#body').value=body
   $('#tasktitle').value=file.name.slice(0,120)
   toast('Файл прочитан. Можно извлечь данные.')
 }catch(err){
   if(run.isConnected&&token===uploadId){setError(err.message);$('#body').value='';$('#tasktitle').value=''}
 }finally{
   if(run.isConnected&&token===uploadId){run.disabled=false;drop.querySelector('b').textContent='Выбрать файл';$('#file').value=''}
 }
}
function dropzone(){
 const el=$('#drop')
 el.ondragover=e=>{e.preventDefault();el.classList.add('over')}
 el.ondragleave=()=>el.classList.remove('over')
 el.ondrop=e=>{e.preventDefault();el.classList.remove('over');upload(e.dataTransfer?.files[0])}
}
function startTask(e){
 if(e.target.id!=='form')return
 e.preventDefault()
 if(member>=4)return runBiz()
 let input=$('#body')?.value.trim()
 if(member===3){
   const indices=$$('input[name=p]:checked').map(x=>+x.value)
   if(!indices.length)return setError('Выберите хотя бы одну анкету.')
   input={job,indices}
 }else if(!input)return setError(['Введите текст обращения.','Загрузите файл или вставьте текст.','Введите вопрос.'][member])
 const t=makeTask(member,input,{title:$('#tasktitle')?.value,sources:db.sources})
 if(update({...db,tasks:[t,...db.tasks]})){
   window.bxToolStats?.trial(modules[member].id)
   go(href(t),true)
 }
}
function edited(){
 const result={...current.result}
 if(member===0)result.draft=$('#draft').value.trim()
 if(member===1)result.fields=$$('.extracted').map(el=>el.value.trim())
 return {...current,result,review:false,checkedAt:Date.now()}
}
function confirmReview(){
 const t=edited()
 if($('#body').value.trim()!==current.input||$('#tasktitle').value.trim()!==current.title)return toast('Исходные данные изменились. Сначала запустите обработку заново.')
 if(member===0&&!t.result.draft)return toast('Напишите ответ перед сохранением.')
 
 if(update({...db,tasks:db.tasks.map(x=>x.id===t.id?t:x)})){
   focusResult=true;render();toast('Результат сохранён. Отправки нет.')
 }
}
function textResult(t){
 if(t.m>=4)return businessText(t)
 const r=t.result
 if(t.m===0)return [r.topic,r.team,r.priority,r.draft].join('\n\n')
 if(t.m===1)return fieldNames.map((x,i)=>x+' — '+(r.fields[i]||'Не найдено')).join('\n')
 if(t.m===2)return r.matches.map(h=>h.title+'\n'+h.snippet).join('\n\n')||'Совпадений нет'
 return ['Сведения из анкет по профессиональным критериям. Решение принимает человек.',...r.profiles.map(p=>[p.label,...p.skills.map(s=>s.key+' — '+(s.unclear?'Уточнить. ':'Есть пример. ')+s.quote+(s.unclear?' '+s.question:''))].join('\n'))].join('\n\n')
}
function download(){
 const t=member<2?edited():current
 const content=[t.title,modules[t.m].name,formatTime(t.at,true)+' мск',textResult(t)].join('\n\n')
 let a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob(['\uFEFF',content],{type:'text/plain;charset=utf-8'}))
 a.download='BX-'+modules[t.m].id+'-'+t.id.slice(0,6)+'.txt'
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
function choose(i){
 if(modal.open)modal.close()
 if(member===2)$('#body').value=queries[i]
 else{
   const [title,body]=(member===1?samples:messages)[i]
   $('#tasktitle').value=title
   $('#body').value=body
 }
 setError('')
 $('#body').focus()
}
function examples(){
 const list=member===0?messages:samples
 dialog('Тестовые примеры',list.map(([name,body],i)=>button('example','<span><b>'+esc(name)+'</b><small>'+esc(body.slice(0,85))+(body.length>85?'…':'')+'</small></span>',modules[member].icon,'choice','data-i="'+i+'"')).join(''))
}
function newTask(){
 dialog('Новая задача',ordered.map(i=>`<a href="#${modules[i].id}" class="choice">${sym(i,22)}<span><b>${modules[i].name}</b><small>${modules[i].desc}</small></span>${icon('chevron-right')}</a>`).join(''))
}
function sourceList(){
 let list=[...db.sources,...library]
 dialog('Материалы базы знаний',`<div class="addinfo"><p>Загрузите и обработайте документ, затем нажмите «В базу знаний» в его результате.</p><a class="btn" href="#docs">${icon('plus')}Документ</a></div>
 ${list.map(item=>button('source','<span><b>'+esc(item.title)+'</b><small>'+esc(item.section)+'</small></span>','book-open','choice','data-id="'+item.id+'"')).join('')}`)
}
function openSource(id){
 let rec=getRecord(id)
 if(!rec)return toast('Источник не найден.')
 dialog('Источник',`<small>${esc(rec.section)}</small><h3 class="wrap">${esc(rec.title)}</h3><div class="excerpt"><p>${esc(rec.body)}</p></div><div class="actions">${button('sources','Все материалы','library')}${db.sources.includes(rec)?button('removesource','Убрать из базы','trash-2','btn','data-id="'+rec.id+'"'):''}</div>`)
}
function addSource(){
 if(db.sources.some(s=>s.id===current.id))return openSource(current.id)
 if($('#body').value.trim()!==current.input||$('#tasktitle').value.trim()!==current.title)return toast('Текст или название изменились. Сначала извлеките данные заново.')
 if(!db.tasks.some(t=>t.id===current.id))return toast('Задача больше не существует.')
 let source={id:current.id,title:current.title,body:current.input,section:'Свои документы'}
 if(db.sources.some(x=>x.body===source.body))return toast('Этот текст уже есть в базе.')
 if(update({...db,sources:[source,...db.sources]})){
   $('[data-action="addsource"]').innerHTML=icon('book-open')+'В базе знаний'
   dialog('Документ в базе знаний','<p>Теперь поиск учитывает текст «'+esc(source.title)+'».</p><div class="actions"><a href="#knowledge" class="btn primary">'+icon('search')+'Задать вопрос</a>'+button('close','Закрыть')+'</div>')
 }
}
function settings(){
 dialog('Настройки',`<div class="copytext"><h3>Демонстрационная сессия</h3><p>В истории ${count(db.tasks.length)}, в том числе ${db.tasks.filter(x=>x.demo).length} демонстрационных. Добавлено материалов в базу знаний — ${db.sources.length}.</p>
 <p>Время московское. Изменения хранятся только в памяти открытой страницы. Скачанные отчёты и ваши копии остаются на устройстве.</p></div>
 <div class="stack">${button('hideDemo','Убрать демозадачи','archive','btn',db.tasks.some(t=>t.demo)?'':'disabled')}${button('reset','Вернуть начальные данные','rotate-ccw')}</div>`)
}
function help(){
 dialog('О демоверсии BX',`<div class="copytext"><h3>Демонстрационная версия</h3>
 <p>Все встроенные данные вымышлены. Для тестов используйте вымышленные материалы без персональных данных и коммерческих тайн.</p>
 <h3>Инструменты собственника</h3><p>Все компании, ИНН, сделки и события вымышлены. Расчёты выполняются по введённым значениям и правилам на экране. Внешние базы, проверка фактов, реальные поручения и рассылки в демо отключены. Указанные сроки считаются относительно момента ввода.</p>
 <p>По кнопке «Примеры» можно выбрать другой сценарий. Сохранение встроенного примера создаёт отдельную запись в «Моих задачах». Изменения своей записи обновляют результат. Чтобы сравнить несколько вариантов, нажмите «Новая задача».</p>
 <h3>Как работают помощники</h3>
 <p><b>Обращения.</b> Локальный классификатор сопоставляет слова и их фрагменты с примерами шести тем. Ответ собирается по шаблону и остаётся черновиком.</p>
 <p><b>Документы.</b> Поиск реквизитов по правилам. Файлы до 5 МБ и 50 000 знаков. У PDF до 40 страниц нужен текстовый слой. Сканирование, изображения, таблицы сложной структуры и защищённые файлы могут не прочитаться.</p>
 <p><b>База знаний.</b> Поиск по словам и словарю синонимов. В ответе приводится фрагмент материала. При удалении источника ранее сохранённые выдержки останутся в истории.</p>
 <p><b>Массовый найм.</b> Только вымышленные анкеты. Помощник ищет признаки профессионального опыта и предлагает вопросы для уточнения. Оценок в баллах, ранжирования и решений о найме нет.</p>
 <h3>Что сохраняется</h3><p>В статистику BX попадают только код браузера, выбранный инструмент и действие. <a href="/privacy" target="_blank" rel="noopener">Подробнее об учёте</a>. Тексты обрабатываются в памяти открытой страницы. Они удаляются при выходе из демо, перезагрузке или после 15 минут бездействия. Скачанные файлы и скопированный текст остаются у вас. Внешние нейросети, корпоративная почта и кадровые системы не подключены.</p>
 <p>«На проверке» означает, что поля документа или черновик ответа ждут сверки. Откройте результат и нажмите «Сохранить проверку».</p></div>`)
}
function confirmAction(title,text,action,label,id=''){
 dialog(title,'<p>'+esc(text)+'</p><div class="actions">'+button(action,label,null,'btn danger','data-id="'+id+'"')+button('close','Отмена')+'</div>')
}
function searchBox(){
 dialog('Поиск задач',`<label class="find">${icon('search')}<input autocomplete="off" type="search" id="query" placeholder="Название, текст или инструмент" aria-label="Поиск" maxlength="160"></label><div id="matches"></div>`)
 $('#query').focus();searchList('')
}
function searchList(q){
 let list=db.tasks.filter(t=>match(t,q)).slice(0,12)
 $('#matches').innerHTML=list.map(t=>`<a class="choice" href="${href(t)}" data-result="true">${sym(t.m)}<span><b>${esc(t.title)}</b><small>${modules[t.m].name} · ${formatTime(t.at)}</small></span></a>`).join('')||'<p>Ничего не найдено</p>'
}
function clearFilters(){filter={m:'all',s:'all',q:'',type:'all'};limit=25}
document.addEventListener('submit',startTask)
document.addEventListener('input',e=>{
 let target=e.target
 if(target.id==='filterQ'){filter.q=target.value;limit=25;filterRows()}
 if(target.id==='query')searchList(target.value)
 if(target.closest('#form')){setError('');if(member>=4)dirtyBiz()}
})
document.addEventListener('change',e=>{
 const target=e.target
 if(target.id==='switchreport'&&target.value)return go('#reports/'+target.value+'/'+(location.hash.split('/')[2]==='own'?'own':'samples'))
 if(target.id==='v-area'){
   const prev=db.tasks.find(r=>!r.demo&&r.m===7&&r.input.area===target.value)
   if(prev){
     for(const f of definition(7).fields)$('#v-'+f.key).value=prev.input[f.key]
     dirtyBiz()
     return
   }
   return chooseBiz(target.selectedIndex)
 }
 if(target.id==='v-firm')return chooseBiz(target.selectedIndex)
 if(target.id==='file')upload(target.files[0])
 if(target.id==='job'){
   job=+target.value
   if(current)go('#hiring')
   else{const y=scrollY;render();scrollTo(0,y)}
 }
 if(target.name==='p')checkAllText()
 const key={filterM:'m',filterS:'s',filterT:'type'}[target.id]
 if(key){filter[key]=target.value;limit=25;filterRows()}
})
document.addEventListener('keydown',e=>{
 if((e.metaKey||e.ctrlKey)&&(e.code==='KeyK'||e.key.toLowerCase()==='k')){e.preventDefault();searchBox()}
 if(e.key==='Escape')$('.layout')?.classList.remove('showmenu')
 if(e.key==='Enter'&&e.target.id==='query')$('#matches a')?.click()
 if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&e.target.id==='body')$('#run')?.click()
})
modal.addEventListener('click',e=>{
 if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)modal.close()}})
document.addEventListener('click',async e=>{
 const link=e.target.closest('a[href^="#"]')
 if(link&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey){
   e.preventDefault()
   if(link.hash==='#history')clearFilters()
   return go(link.hash,!!link.dataset.result)
 }
 const b=e.target.closest('[data-action]')
 if(!b)return
 const {action:a,i,id,m,s}=b.dataset
 switch(a){
 case 'bizsamples':examplesBiz();break
 case 'bizexample':chooseBiz(+i);break
 case 'movie':showClip(+m,b.dataset.clip);break
 case 'downloadreport':downloadReport();break
 case 'share':{
   const url=location.origin+'/tools/demo#'+modules[+m].id
   try{await navigator.clipboard.writeText(url);toast('Ссылка скопирована без ваших данных.')}
   catch{dialog('Ссылка на инструмент','<input autocomplete="off" value="'+esc(url)+'" readonly>');$('#modal input').select()}
   break}
 case 'menu':
   if(matchMedia('(max-width: 930px)').matches)$('.layout').classList.toggle('showmenu')
   else{collapsed=!collapsed;$('.layout').classList.toggle('small',collapsed)}
   break
 case 'new':newTask();break
 case 'again':go('#'+modules[member].id);break
 case 'search':searchBox();break
 case 'help':help();break
 case 'data':settings();break
 case 'close':modal.close();break
 case 'samples':examples();break
 case 'example':choose(+i);break
 case 'check':confirmReview();break
 case 'download':download();break
 case 'sources':sourceList();break
 case 'source':openSource(id);break
 case 'addsource':addSource();break
 case 'removesource':confirmAction('Убрать документ из базы?','Прошлые задачи и выдержки останутся в истории.','confirmremove','Убрать',id);break
 case 'confirmremove':
   if(update({...db,sources:db.sources.filter(s=>s.id!==id)})){render();toast('Материал удалён из базы.')}break
 case 'copy':
   try{await navigator.clipboard.writeText(member===0?$('#draft').value:current.result.matches[0].snippet);toast('Скопировано.')}
   catch{dialog('Скопируйте текст вручную','<textarea autocomplete="off" rows="7" readonly>'+esc(member===0?$('#draft').value:current.result.matches[0].snippet)+'</textarea>');$('#modal textarea').select()}
   break
 case 'selectall':{
   let all=$$('input[name=p]'),value=all.some(x=>!x.checked)
   all.forEach(x=>x.checked=value);checkAllText();setError('');break}
 case 'all':clearFilters();filter.m=m>=0?m:'all';filter.s=s||'all';go('#history');break
 case 'resetfilter':clearFilters();render();break
 case 'more':limit+=25;filterRows();break
 case 'delete':confirmAction('Удалить задачу?','Исходный текст и результат будут удалены из истории. Отдельно добавленный материал останется в базе знаний.','confirmdelete','Удалить');break
 case 'confirmdelete':
   if(update({...db,tasks:db.tasks.filter(x=>x.id!==current.id)})){go('#'+modules[member].id);toast('Задача удалена.')}break
 case 'hideDemo':confirmAction('Убрать демозадачи?','Сохранятся ваши задачи и материалы базы знаний.','confirmdemo','Убрать');break
 case 'confirmdemo':if(update({...db,tasks:db.tasks.filter(x=>!x.demo)})){go('#home');toast('Демозадачи убраны.')}break
 case 'reset':confirmAction('Очистить демо?','Ваши задачи и загруженные тексты будут удалены. Останутся только встроенные примеры.','confirmreset','Очистить');break
 case 'confirmreset':clearDemo();break
 }
})
function clipLinks(m){
 return ['guide','report'].map((k,j)=>`<button type="button" class="playlink" data-action="movie" data-m="${m}" data-clip="${k}"><span class="playtriangle" aria-hidden="true"></span>${j?'Как читать отчёт':'Как пользоваться'} <small>0:30</small></button>`).join('')
}
function showClip(m,type){
 const mod=modules[m]
 if(!mod||!['guide','report'].includes(type))return
 const url='/bx-demo/media/'+mod.id+'-'+type
 const label=type==='guide'?'Как пользоваться':'Как читать отчёт'
 dialog(mod.name+' · '+label,`<video controls autoplay playsinline preload="metadata" poster="${url}.jpg" src="${url}.mp4" aria-label="${esc(label)}"></video>
 <div class="actions"><a href="#${type==='guide'?mod.id:'reports/'+mod.id+'/samples'}" class="btn primary">${type==='guide'?'Попробовать':'Открыть отчёт'}</a>
 <a href="/contact?tool=${mod.id}" class="btn">Обсудить внедрение</a>
 <a class="textbtn" href="${url}.mp4" download>Скачать MP4</a></div>`,'movie')
 window.bxToolStats?.video(modal.querySelector('video'),mod.id,type)
}
function clipBar(m){
 return `<div class="clipbar c${m}">${clipLinks(m)}<a class="textbtn" href="#reports/${modules[m].id}/${db.tasks.some(t=>t.m===m&&!t.demo)?'own':'samples'}">${icon('list-checks')}Отчёт</a>
 ${button('share','Ссылка на инструмент','copy','textbtn',`data-m="${m}"`)}</div>`
}
function callToAction(m){
 return `<div class="talk c${m}"><div><h3>${['Хотите разобрать поток обращений?','Нужна проверка ваших документов?','Хотите подключить свои регламенты?','Хотите обсудить критерии своей вакансии?'][m]||modules[m].cta}</h3><p>Обсудим с вами рабочий процесс и задачу для пилотного запуска.</p></div><a class="btn" href="/contact?tool=${modules[m].id}">Обсудить внедрение</a></div>`
}
function reportScreen(id,kind,idx){
 let m=modules.findIndex(x=>x.id===id)
 if(m<0)m=4
 const base='#reports/'+modules[m].id
 const own=kind==='own'||(!kind&&db.tasks.some(t=>t.m===m&&!t.demo))
 const scope=own?'own':'samples'
 const set=db.tasks.filter(t=>t.m===m&&t.demo!==own)
 const {stats,groups,note}=reportFor(m,set)
 const selected=Number.isInteger(+idx)&&stats[+idx]?+idx:0
 const shown=stats[selected].items
 const max=Math.max(1,...groups.map(g=>g[1]))
 const routeTo=(x,y)=>'<a class="tab '+(y?'sel':'')+'" href="'+x+'">'
 return `<div class="reportpage c${m}"><div class="pagehead space"><div><h1>Отчёты</h1><p>${modules[m].name}. Выберите показатель, чтобы открыть связанные задачи.</p></div>
 <a class="btn primary" href="#${modules[m].id}">Открыть инструмент</a></div>
 ${reportNavigation(m,scope)}
 <div class="reporthead"><div class="segments scope">${routeTo(base+'/samples',!own)}Примеры</a>${routeTo(base+'/own',own)}Мои задачи</a></div>
 ${button('movie','Видео об отчёте · 0:30','eye','textbtn',`data-m="${m}" data-clip="report"`)}</div>
 <div class="stats">${stats.map((s,i)=>`<a href="${base}/${scope}/${i}" class="stat ${selected===i?'sel':''}"><span>${s.label}</span><b>${s.total}</b></a>`).join('')}</div>
 ${set.length?`<div class="breakdown ${m===7?'rates':''}"><div><h3>${['По отделам','По виду документа','Результаты поиска','По всем критериям'][m]||modules[m].chart}</h3>
 ${groups.map(([label,value])=>`<div class="bar"><span>${esc(label)}</span><div><i style="width:${Math.max(0,value*100/max)}%"></i></div><b>${fmt(value)}${m===7?' %':''}</b></div>`).join('')}</div><p>${note}</p></div>
 <div id="selection" class="sectionhead"><h2>${stats[selected].label}</h2>${button('downloadreport','Скачать отчёт','download','textbtn')}</div>
 ${shown.length?`<div class="table">${shown.map(t=>`<a class="reportrow" href="${href(t)}" data-result="true"><div>${esc(t.title)}<small>${esc(lineFor(t))}</small></div>${status(t)}${icon('chevron-right')}</a>`).join('')}</div>`:'<div class="empty compact">Нет задач с таким условием</div>'}`:
 `<div class="empty compact"><h3>${own?'В этом разделе пока нет ваших задач':'Примеры скрыты'}</h3><a href="#${modules[m].id}" class="btn">Открыть инструмент</a></div>`}${callToAction(m)}</div>`
}
function downloadReport(){
 let [,id,kind,index]=location.hash.split('/')
 const indexOfTool=modules.findIndex(x=>x.id===id)
 const m=indexOfTool<0?4:indexOfTool
 let own=kind==='own'||(!kind&&db.tasks.some(t=>t.m===m&&!t.demo))
 const data=db.tasks.filter(t=>t.m===m&&t.demo!==own)
 const {stats,note}=reportFor(m,data),slice=stats[Number(index)]||stats[0]
 const body=['BX · '+modules[m].name,own?'Мои задачи':'Примеры',formatTime(Date.now(),true)+' мск',...stats.map(s=>s.label+' — '+s.total),note,'Выборка «'+slice.label+'»',...slice.items.map(t=>[t.title,lineFor(t),t.review?'На проверке':'Готово',textResult(t)].join('\n'))].join('\n\n')
 const a=document.createElement('a')
 a.download='BX-report-'+modules[m].id+'.txt'
 a.href=URL.createObjectURL(new Blob(['\uFEFF',body],{type:'text/plain;charset=utf-8'}))
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
const interval=15*60*1000
let deadline=Date.now()+interval,idleTimer
function clearDemo(idle=false){
 ++uploadId
 if(modal.open)modal.close()
 modal.replaceChildren()
 db=read();current=null;job=0;focusResult=false;clearFilters()
 historyReplace('#home');render()
 if(idle)toast('Демо очищено после 15 минут бездействия.')
 else toast('Ваши данные удалены. Остались только примеры.')
 restart()
}
function historyReplace(hash){window.history.replaceState(null,'',location.pathname+hash)}
function restart(){
 clearTimeout(idleTimer);deadline=Date.now()+interval
 idleTimer=setTimeout(()=>clearDemo(true),interval)
}
function activity(e){
 if(Date.now()>=deadline){
  if(e?.cancelable)e.preventDefault()
  e?.stopImmediatePropagation()
  clearDemo(true)
 }else restart()
}
for(const type of ['pointerdown','keydown','input','wheel','touchstart','click'])window.addEventListener(type,activity,true)
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&Date.now()>=deadline)clearDemo(true)})
window.addEventListener('pagehide',()=>{
 clearTimeout(idleTimer);++uploadId
 db={tasks:[],sources:[]};current=null;clearFilters();job=0;app.replaceChildren()
 if(modal.open)modal.close()
 modal.replaceChildren()
})
window.addEventListener('pageshow',e=>{if(e.persisted)clearDemo()})
modal.addEventListener('close',()=>{if(!modal.open)modal.replaceChildren()})
restart()

render()
