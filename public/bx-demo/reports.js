import {businessReport} from './business.js?v=2'
export function reportFor(m,tasks){
 if(m>=4)return businessReport(m,tasks)
 const stats=[],amount=(label,total,filter=()=>true)=>stats.push({label,total,items:tasks.filter(filter)})
 const n=tasks.length
 const matching=(label,filter)=>amount(label,tasks.filter(filter).length,filter)
 let note='', groups=[]
 if(m===0){
   amount('Обращения',n)
   matching('Высокий приоритет',t=>t.result.priority==='Высокий')
   matching('На проверке',t=>t.review)
   note='Выберите «На проверке», чтобы вернуться к черновикам. Проверенный ответ остаётся в демоверсии.'
   groups=[...new Set(tasks.map(t=>t.result.team))].map(x=>[x,tasks.filter(t=>t.result.team===x).length])
 }else if(m===1){
   const fields=t=>t.result.fields.filter(Boolean).length
   amount('Документы',n)
   amount('Заполнено полей',tasks.reduce((a,t)=>a+fields(t),0)+' из '+6*n)
   matching('На проверке',t=>t.review)
   matching('Есть пропуски',t=>fields(t)<6)
   note='У каждого документа шесть полей. Пропуск может означать, что реквизит для этого документа не нужен. Сверьте его с текстом.'
   groups=[...new Set(tasks.map(t=>t.result.fields[0]||'Вид не указан'))].map(x=>[x,tasks.filter(t=>(t.result.fields[0]||'Вид не указан')===x).length])
 }else if(m===2){
   amount('Вопросы',n)
   matching('С источником',t=>t.result.matches.length>0)
   matching('Без ответа',t=>!t.result.matches.length)
   note='Откройте «Без ответа», добавьте недостающий материал через «Документы» и повторите вопрос. Это создаст новую запись.'
   groups=[['Найден источник',stats[1].total],['Нет совпадений',stats[2].total]]
 }else{
   const codes=t=>t.result.profiles.flatMap(p=>p.skills)
   const all=tasks.flatMap(codes)
   amount('Разборы анкет',tasks.reduce((s,t)=>s+t.result.profiles.length,0))
   amount('Есть пример',all.filter(c=>!c.unclear).length,t=>codes(t).some(c=>!c.unclear))
   amount('Уточнить',all.filter(c=>c.unclear).length,t=>codes(t).some(c=>c.unclear))
   note='По каждой анкете проверяются четыре критерия. В сводке учитываются все разборы, включая повторные. «Уточнить» показывает число вопросов к опыту. Рейтинг и отбор кандидатов не ведутся.'
   groups=[['Есть пример',stats[1].total],['Стоит уточнить',stats[2].total]]
 }
 return {stats,note,groups}
}
export function lineFor(t){
 if(t.m>=4)return t.result.line
 if(t.m===0)return t.result.team+' · '+t.result.priority.toLowerCase()+' приоритет'
 if(t.m===1)return 'Заполнено '+t.result.fields.filter(Boolean).length+' из 6'
 if(t.m===2)return t.result.matches[0]?.title||'Без ответа'
 const q=t.result.profiles.flatMap(p=>p.skills).filter(s=>s.unclear).length
 return 'Уточнить по критериям — '+q
}
