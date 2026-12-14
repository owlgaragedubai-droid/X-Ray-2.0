(function(root){
 'use strict';
 const items=[
   ['inbox','Обращения'],['docs','Документы'],['knowledge','База знаний'],['hiring','Массовый найм'],
   ['company','Компания и её рынок'],['scan','Быстрая диагностика'],['result','Пример результата'],['owner','Кабинет собственника'],
   ['boardroom','Boardroom'],['radar','BX-радар'],['crm','CRM · Сделки']
 ].map(([id,name],n)=>Object.freeze({id,name,group:n<4?'ИИ-помощники':'Основные инструменты'}));
 const catalog=Object.freeze(items);
 if(typeof module!=='undefined'&&module.exports)module.exports=catalog;
 if(root)root.bxInstruments=catalog;
})(typeof window==='undefined'?null:window);
