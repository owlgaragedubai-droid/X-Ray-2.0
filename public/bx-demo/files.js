export async function readDocument(file){
 if(!file)throw Error('Выберите файл.')
 if(file.size>5*1024*1024)throw Error('Файл больше 5 МБ. Выберите документ поменьше.')
 const ext=file.name.split('.').pop().toLowerCase()
 let text=''
 if(!['txt','md','docx','pdf'].includes(ext))throw Error('Поддерживаются только PDF, DOCX, TXT и MD.')
 let data=new Uint8Array(await file.arrayBuffer())
 if(ext==='pdf'){
   let pdf
   try{
     const pdfjs=await import('./vendor/pdf.min.mjs')
     pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdf.worker.min.mjs',import.meta.url).href
     pdf=await pdfjs.getDocument({data,isEvalSupported:false,useSystemFonts:true,disableFontFace:true,stopAtErrors:true}).promise
     if(pdf.numPages>40)throw Error('В демоверсии можно загрузить PDF до 40 страниц.')
     for(let i=1;i<=pdf.numPages;i++){
       let page=await pdf.getPage(i)
       let layer=await page.getTextContent()
       let prevY
       for(let item of layer.items){
         if(!item.str)continue
         let y=item.transform[5]
         if(prevY!=null&&Math.abs(prevY-y)>3&&!text.endsWith('\n'))text+='\n'
         text+=item.str+(item.hasEOL?'\n':' ')
         prevY=y
       }
       text+='\n'
       page.cleanup()
       if(text.length>50000)break
     }
   }catch(e){if(e.message.includes('40 страниц'))throw e
     throw Error('Не удалось прочитать PDF. Выберите файл с текстовым слоем без пароля или вставьте текст вручную.')}
   finally{await pdf?.destroy()}
 }else if(ext==='docx'){
   const {unzipSync}=await import('./vendor/zip.js')
   try{
     let entries=unzipSync(data,{filter:f=>f.name==='word/document.xml'&&f.originalSize<=6*1024*1024})
     if(!entries['word/document.xml'])throw Error()
     const xml=new TextDecoder().decode(entries['word/document.xml'])
     if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error()
     const doc=new DOMParser().parseFromString(xml,'application/xml')
     text=[...doc.getElementsByTagNameNS('*','p')].map(p=>[...p.getElementsByTagNameNS('*','t')].map(t=>t.textContent).join('')).join('\n')
   }catch{throw Error('Не удалось прочитать DOCX. Вставьте текст в поле вручную.')}
 }else{
   text=new TextDecoder().decode(data)
   if(text.includes('\ufffd'))text=new TextDecoder('windows-1251').decode(data)
   if(text.includes('\u0000'))throw Error('Нужен обычный текстовый файл в кодировке UTF-8.')
 }
 text=text.replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
 if(!text)throw Error('Нет доступного текста. Для скана понадобится распознавание. Вставьте текст вручную.')
 if(text.length>50000)throw Error('Слишком много текста. Оставьте не больше 50 000 знаков.')
 return text
}
