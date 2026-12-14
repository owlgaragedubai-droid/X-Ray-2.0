(function(root){
 'use strict';
 const items=[
   ['company','Компания и её рынок'],['scan','Быстрая диагностика'],['result','Пример результата'],['owner','Кабинет собственника'],
   ['boardroom','Boardroom'],['radar','BX-радар'],['crm','CRM · Сделки'],
   ['inbox','Обращения'],['docs','Документы'],['knowledge','База знаний'],['hiring','Массовый найм']
 ].map(([id,name],n)=>Object.freeze({id,name,group:n<7?'Основные инструменты':'ИИ-помощники'}));
 const catalog=Object.freeze(items);
 if(typeof module!=='undefined'&&module.exports)module.exports=catalog;
 if(root)root.bxInstruments=catalog;
})(typeof window==='undefined'?null:window);
