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

const externalButton=$('externalCheck');
externalButton.addEventListener('click',async()=>{
 externalButton.disabled=true;const status=$('externalStatus');const rows=$('externalRows');rows.replaceChildren();
 status.textContent='Проверяем выбранные документы…';
 $('externalSummary').textContent='';
 try{
  const {data:{session}}=await supabase.auth.getSession();
  if(!session)throw Error('AUTH_REQUIRED');
  const params=new URLSearchParams({kind:$('externalKind').value});
  const from=$('externalFrom').value,to=$('externalTo').value;
  if(from||to){if(!from||!to||from>to){status.textContent='Укажите корректные даты начала и окончания.';return}params.set('from',from);params.set('to',to)}
  const response=await fetch(endpoint+'/external?'+params,{cache:'no-store',headers:{Authorization:'Bearer '+session.access_token},signal:AbortSignal.timeout(90000)});
  if(response.status===429){status.textContent='Повторите проверку не раньше чем через минуту.';return}
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();
  const names={MATCH:'Совпадает',MISMATCH:'Расхождение',NOT_FOUND:'Не найден (HTTP 404)',UNAVAILABLE:'Недоступен',UNVERIFIED:'Не подтверждено'};
  for(const item of data.operations||[]){
   const tr=document.createElement('tr');
   for(const value of [labels[item.kind],item.external_id,names[item.status]||item.status,item.local_amount,item.external_amount]){
    const td=document.createElement('td');td.textContent=String(value??'—');tr.append(td);
   }rows.append(tr);
  }
  const coverage=Array.isArray(data.coverage)?data.coverage:[];
  status.textContent=coverage.length?coverage.map(x=>(labels[x.kind]||x.kind)+': '+x.inspected+' из '+(x.total??'—')).join(' · ')+(data.partial?' · Частичная выборка.':' · Все связанные документы выборки.'):'Проверено '+(data.operations||[]).length+' документов. Выборочная проверка.';
  const summary=data.summary;
  if(summary){
   const c=summary.status_counts||{};
   $('externalSummary').textContent='Совпало: '+(c.MATCH??0)+' · Расхождения: '+(c.MISMATCH??0)+' · Не найдено: '+(c.NOT_FOUND??0)+' · Недоступно/не подтверждено: '+((c.UNAVAILABLE??0)+(c.UNVERIFIED??0))+' · Сумма абсолютных денежных расхождений: '+(summary.amount_compared?Number(summary.absolute_amount_difference).toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽':'не определена')+' (только '+summary.amount_compared+' документов с двумя известными суммами).';
  }
 }catch{status.textContent='Проверка недоступна. Финансовые документы не изменены.'}
 finally{externalButton.disabled=false}
});
