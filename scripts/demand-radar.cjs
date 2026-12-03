#!/usr/bin/env node
'use strict';

const fs=require('fs');
const path=require('path');
const {loadContent,validateSnapshot,validatePublicationBatch,buildPublicSnapshot}=require('../demand-engine');
const root=path.resolve(__dirname,'..');
const args=process.argv.slice(2);
function value(flag){const i=args.indexOf(flag);return i>=0?args[i+1]:undefined;}
function fail(message){process.stderr.write(`${message}\n`);process.exitCode=1;}
function output(data){process.stdout.write(JSON.stringify(data,null,2)+'\n');}

async function main(){
  if(args.includes('--help')||!args.length){
    process.stdout.write('BX organic demand radar\n\n--check                     Validate stored editorial content and search observations\n--check --previous FILE     Also enforce publication delta: max 2 new pages per cycle\n--collect                  Check public Wordstat availability documentation; never buy data\n--collect --input FILE      Validate an evidence snapshot prepared by the research automation\n--write                    Atomically save a collected valid snapshot (no publication)\n\nCollection does not generate articles or fabricate volumes. Publication is executed by\nthe linked ChatGPT automation following ORGANIC-RADAR.md through GitHub and Render.\n');
    return;
  }
  if(args.includes('--check')){
    const data=loadContent(root),errors=[...data.errors];
    if(value('--previous')){
      const previous=JSON.parse(fs.readFileSync(path.resolve(value('--previous')),'utf8'));
      errors.push(...validatePublicationBatch(previous,data.articles,{snapshot:data.snapshot}).errors);
    }
    if(errors.length){output({ok:false,errors});process.exitCode=1;return;}
    output({ok:true,articles:data.articles.length,demandStatus:data.snapshot.status,runId:data.snapshot.runId,measuredFrequencyAvailable:data.snapshot.status==='measured'});
    return;
  }
  if(args.includes('--collect')){
    let snapshot;
    if(value('--input')){
      snapshot=JSON.parse(fs.readFileSync(path.resolve(value('--input')),'utf8'));
    }else{
      snapshot=JSON.parse(fs.readFileSync(path.join(root,'content/demand-snapshot.json'),'utf8'));
      const now=new Date().toISOString();
      snapshot.runId=`${now.slice(0,10)}-availability-${now.slice(11,19).replace(/:/g,'')}`;
      snapshot.generatedAt=now;
      snapshot.executionStatus='source_availability_checked';
      const source=snapshot.sources.find(s=>s.id==='yandex_wordstat_api');
      if(source){
        try{
          const response=await fetch('https://aistudio.yandex.ru/ru/docs/search-api/concepts/wordstat',{signal:AbortSignal.timeout(15000),redirect:'error',headers:{'User-Agent':'BX-SourceAvailability/1.0 (+https://bx-ray.com/)'}});
          if(!response.ok)throw new Error('source_unavailable');
          const html=await response.text();
          if(html.length>3000000)throw new Error('source_too_large');
          source.checkedAt=now;
          if(/(?:после\s*(?:<!--.*?-->|<[^>]*>|\s)*7\s*(?:<[^>]*>|\s)*октября\s*(?:<[^>]*>|\s)*2026|после 7 октября 2026)/i.test(html)){
            source.status='stale';source.latestDataAt='2026-10-07';
            source.note='Официальное предупреждение об отсутствии статистики после 07.10.2026 подтверждено повторно. Частотность не обновлялась.';
          }else{
            source.status='not_connected';
            source.note='Страница источника доступна, но свежесть статистики и авторизованная выгрузка не подтверждены. Требуется проверка документации перед подключением.';
          }
        }catch{
          source.status='error';
          source.note='Проверить страницу документации в этом запуске не удалось; ранее зафиксированная дата доступности сохранена. Данные не получены.';
          snapshot.executionStatus='collection_failed';
        }
      }
      snapshot.notes=[
        'Выполнена проверка доступности источника. Новые числовые наблюдения не получены.',
        'Поиск тем и редакционная оценка выполняются отдельной связанной автоматизацией; этот CLI не подменяет исследование.',
        'Покупка рекламы и платных источников не выполнялась. Сохранённые наблюдения не получают новую дату сбора.'
      ];
    }
    const validated=validateSnapshot(snapshot);
    if(!validated.ok){output({ok:false,errors:validated.errors});process.exitCode=1;return;}
    if(args.includes('--write')){
      const destination=path.join(root,'content/demand-snapshot.json'),temporary=destination+'.tmp';
      fs.writeFileSync(temporary,JSON.stringify(validated.value,null,2)+'\n',{mode:0o644});
      fs.renameSync(temporary,destination);
    }
    output({ok:true,saved:args.includes('--write'),report:buildPublicSnapshot(validated.value)});
    return;
  }
  fail('Unknown option. Use --help.');
}
main().catch(()=>fail('The input or source could not be processed. No content was published.'));
