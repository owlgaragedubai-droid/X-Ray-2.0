import {business,evaluateBusiness,sampleInput} from './business.js?v=2'
import {modules,messages,samples,queries,ticket,extract,lookup,evaluate,jobs} from './core.js?v=2'

const uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2)
export function makeTask(m,input,meta={}){
 if(m>=4)return {id:uid(),m,...evaluateBusiness(m,input),at:Date.now(),demo:false}
 let title=meta.title?.trim(),result,review=false
 switch(m){
 case 0:
  result=ticket(input)
  title=title||messages.find(x=>x[1]===input)?.[0]||result.summary.split(/[.!?\n]/)[0].slice(0,75)||'Новое обращение'
  review=true; break
 case 1:
  result={fields:extract(input)}
  title=title||samples.find(x=>x[1]===input)?.[0]||input.split('\n')[0].slice(0,68)||'Новый документ'
  review=true; break
 case 2:
  title=input
  result={matches:lookup(input,meta.sources||[])}
  break
 case 3:
  title=jobs[input.job].name+' · '+count(input.indices.length,['анкета','анкеты','анкет'])
  result=evaluate(input.job,input.indices)
  break
 }
 return {id:uid(),m,title,result,input,review,at:Date.now(),demo:false}
}
export const count=(n,forms=['задача','задачи','задач'])=>n+' '+forms[n%100>10&&n%100<15?2:n%10===1?0:[2,3,4].includes(n%10)?1:2]
function initial(){
 const plan=[
 [0,0,4,true],[1,1,17,true],[2,0,31,false],[3,0,53,false],[0,2,74,false],[1,0,109,false],[2,1,140,false],[0,4,183,true],[3,1,247,false],[2,2,358,false],[2,5,392,false],[1,2,720,false],[0,3,1284,false]
 ]
 const tasks=plan.map(([m,i,mins,review])=>{
   const input=m===3?{job:i,indices:jobs[i].profiles.map((_,k)=>k)}:m===2?queries[i]:[messages,samples][m][i][1]
   let t=makeTask(m,input)
   t.demo=true;t.at-=mins*60000;t.review=review
   if(m<2&&!review)t.checkedAt=t.at+60000
   return t
 })
 business.forEach((d,i)=>d.samples.forEach((v,j)=>{
   const t=makeTask(i+4,sampleInput(i+4,j))
   t.demo=true;t.at-=(1350+i*85+j*10)*60000
   tasks.push(t)
 }))
 return {tasks,sources:[]}
}
export function read(){return initial()}
export function formatTime(at,full=false){
 let date=new Date(at),today=new Date()
 const day=d=>d.toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow'})
 const time=date.toLocaleTimeString('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'})
 let tag=day(date)
 if(!full)tag=tag===day(today)?'Сегодня':tag===day(new Date(+today-86400000))?'Вчера':tag
 return tag+', '+time
}
