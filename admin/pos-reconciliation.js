import {supabase} from './guard.js';
const $=id=>document.getElementById(id);
const endpoint='https://a4print-hub-api.onrender.com/api/v1/pos/reconciliation';
const labels={sale:'Продажа',return:'Возврат',CASH_IN:'Внесение',CASH_OUT:'Изъятие',cash:'Денежная операция'};
const states={UNKNOWN:'Требуется сверка',PROCESSING:'В обработке',SYNCED:'Синхронизировано'};
const dt=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});
let busy=false;
function render(data){
 const rows=Array.isArray(data.operations)?data.operations:[];
 for(const [id,key] of [['sales','sale'],['returns','return'],['cash','cash']])$(id).textContent=String(data.counts?.[key]??'—');
 const body=$('rows');body.replaceChildren();
 for(const r of rows){
  const tr=document.createElement('tr');
  const date=new Date(r.updated_at||r.created_at);
  for(const [i,value] of [labels[r.operation_type]||labels[r.kind]||'Операция',states[r.status]||r.status,Number.isFinite(date.getTime())?dt.format(date):'—',r.client_operation_id,r.external_id].entries()){
   const td=document.createElement('td');const el=i>=3?document.createElement('code'):td;el.textContent=String(value??'—');if(el!==td)td.append(el);tr.append(td);
  }body.append(tr);
 }
 const count=Object.values(data.counts||{}).reduce((a,b)=>a+(Number(b)||0),0);
 $('coverage').textContent='Показано '+rows.length+' из '+count+' незавершённых операций (до 100 каждого типа).';
 const coverage=Array.isArray(data.ledger_coverage)?data.ledger_coverage:[];
 const checks=$('ledgerChecks');checks.replaceChildren();
 for(const item of coverage){
  const card=document.createElement('div');card.className='recon-card';
  const title=document.createElement('b');title.textContent=labels[item.kind]||item.kind;card.append(title);
  const number=document.createElement('strong');number.textContent=String(item.missing??'—');card.append(number);
  const note=document.createElement('small');note.textContent='Без записи в HUB · проверено '+item.checked+' из '+item.confirmed_total+(item.complete?'':' (частичная проверка)');card.append(note);
  for(const example of item.examples||[]){
   const p=document.createElement('p');const code=document.createElement('code');code.textContent=String(example.external_id||example.client_operation_id);p.append(code);card.append(p);
  }
  checks.append(card);
 }
 $('ledgerStatus').textContent=coverage.length?'Проверка подтверждённых операций в локальном учёте. Не является прямой сверкой с МойСклад. До 500 последних операций каждого типа, до 20 примеров.':'Проверка полноты учёта недоступна.';
 $('data').hidden=false;
 $('status').textContent=rows.length?'Данные обновлены: '+dt.format(new Date()):'Незавершённых операций нет. Проверьте также полноту учёта ниже.';
}
async function load(){
 if(busy)return;busy=true;$('refresh').disabled=true;$('data').hidden=true;$('status').textContent='Загрузка журнала…';
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),30000);
 try{
  const {data:{session}}=await supabase.auth.getSession();
  if(!session){$('status').textContent='Войдите в HUB повторно.';return;}
  if(!Array.isArray(window.__A4_CURRENT_ROLES__)||!window.__A4_CURRENT_ROLES__.includes('ADMIN')){$('status').textContent='Журнал доступен администраторам.';return;}
  const response=await fetch(endpoint,{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store',signal:controller.signal});
  if(response.status===401||response.status===403){$('status').textContent='Доступ запрещён или сеанс истёк.';return;}
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();if(!data.success)throw Error('Invalid response');render(data);
 }catch(e){$('status').textContent='Не удалось загрузить журнал. Проверьте соединение и нажмите «Обновить».';}
 finally{clearTimeout(timer);busy=false;$('refresh').disabled=false;}
}
$('refresh').addEventListener('click',load);load();

const externalButton=$('externalCheck'),nextButton=$('externalNext'),exportButton=$('externalExport');
const names={MATCH:'Совпадает',MISMATCH:'Расхождение',NOT_FOUND:'Не найден (HTTP 404)',UNAVAILABLE:'Недоступен',UNVERIFIED:'Не подтверждено'};
let batch=null,checking=false;
function renderBatch(){
 const rows=$('externalRows');rows.replaceChildren();
 const list=[...batch.results.values()];
 for(const item of list){
  const tr=document.createElement('tr');
  for(const value of [labels[item.kind],item.external_id,names[item.status]||item.status,item.local_amount,item.external_amount]){
   const td=document.createElement('td');td.textContent=String(value??'—');tr.append(td);
  }rows.append(tr);
 }
 const counts={MATCH:0,MISMATCH:0,NOT_FOUND:0,UNAVAILABLE:0,UNVERIFIED:0};let minor=0,compared=0;
 for(const item of list){
  if(Object.hasOwn(counts,item.status))counts[item.status]++;
  if(Number.isFinite(item.local_amount)&&Number.isFinite(item.external_amount)){minor+=Math.abs(Math.round(item.local_amount*100)-Math.round(item.external_amount*100));compared++}
 }
 $('externalStatus').textContent='Страница '+batch.page+' · проверено уникальных записей: '+list.length+' · всего связанных записей по текущему запросу: '+batch.total+(batch.hasMore?' · есть следующие страницы.':' · достигнут конец выборки.')+' Данные могут изменяться во время проверки.';
 $('externalSummary').textContent='Совпало: '+counts.MATCH+' · Расхождения: '+counts.MISMATCH+' · Не найдено: '+counts.NOT_FOUND+' · Недоступно/не подтверждено: '+(counts.UNAVAILABLE+counts.UNVERIFIED)+' · Абсолютные денежные расхождения: '+(compared?(minor/100).toLocaleString('ru-RU')+' ₽':'не определены')+' (сравнено сумм: '+compared+').';
 exportButton.disabled=!list.length;
}
async function runPage(reset){
 if(checking)return;
 const status=$('externalStatus');
 if(reset){
  const from=$('externalFrom').value,to=$('externalTo').value;
  if((from||to)&&(!from||!to||from>to)){status.textContent='Укажите корректные даты.';return}
  const params=new URLSearchParams({kind:$('externalKind').value});
  if(from){params.set('from',from);params.set('to',to)}
  batch={params,page:0,results:new Map(),hasMore:true,total:0};
  $('externalRows').replaceChildren();$('externalSummary').textContent='';exportButton.disabled=true;
 }
 if(!batch?.hasMore)return;
 checking=true;externalButton.disabled=true;nextButton.disabled=true;
 status.textContent='Проверяем документы…';
 try{
  const {data:{session}}=await supabase.auth.getSession();if(!session)throw Error('AUTH_REQUIRED');
  const params=new URLSearchParams(batch.params);params.set('page',String(batch.page+1));
  const response=await fetch(endpoint+'/external?'+params,{cache:'no-store',headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(90000)});
  if(response.status===429){status.textContent='Повторите текущую страницу не раньше чем через минуту. Результаты сохранены в открытом окне.';return}
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();if(!data.success||data.page!==batch.page+1)throw Error('INVALID_PAGE_RESPONSE');
  for(const item of data.operations||[]){if(item.ledger_id)batch.results.set(item.kind+':'+item.ledger_id,item)}
  batch.page=data.page;batch.hasMore=Boolean(data.has_more);batch.total=(data.coverage||[]).reduce((n,x)=>n+Number(x.total||0),0);
  renderBatch();
 }catch{status.textContent='Проверка недоступна. Повторите текущую страницу. Предыдущие результаты сохранены в открытом окне.'}
 finally{checking=false;externalButton.disabled=false;nextButton.disabled=!batch?.hasMore}
}
externalButton.addEventListener('click',()=>runPage(true));
nextButton.addEventListener('click',()=>runPage(false));
for(const id of ['externalFrom','externalTo','externalKind'])$(id).addEventListener('change',()=>{if(checking)return;batch=null;nextButton.disabled=true;exportButton.disabled=true;$('externalRows').replaceChildren();$('externalSummary').textContent='';$('externalStatus').textContent='Начните новую проверку.'});
function csvCell(value){
 let v=String(value??'');
 if(/^[\s]*[=+@-]/.test(v))v="'"+v;
 return '"'+v.replaceAll('"','""')+'"';
}
exportButton.addEventListener('click',()=>{
 if(!batch?.results.size)return;
 const rows=[['Тип','ID HUB','ID МойСклад','Результат','HUB (руб.)','МойСклад (руб.)','Причины расхождения','Период с','Период по','Проверено записей','Всего связанных записей','Страницы закончены']];
 for(const item of batch.results.values())rows.push([labels[item.kind],item.ledger_id,item.external_id,names[item.status],item.local_amount,item.external_amount,(item.issues||[]).join(', '),batch.params.get('from'),batch.params.get('to'),batch.results.size,batch.total,batch.hasMore?'Нет':'Да']);
 const content='\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n');
 const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
 const link=document.createElement('a');link.href=url;link.download='HUB-reconciliation-'+new Date().toISOString().slice(0,10)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
