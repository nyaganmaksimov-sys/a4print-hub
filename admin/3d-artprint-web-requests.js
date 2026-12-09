import {supabase} from './guard.js?v=20260905-netfix1';
const $=id=>document.getElementById(id);
const root=$('webRequestsList'),status=$('webRequestsStatus'),filter=$('webRequestsFilter');
const endpoint=()=>{const base=String(window.A4PRINT_CONFIG?.apiBaseUrl||'').trim();if(!base)throw Error('Не настроен адрес API.');const url=new URL(base);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw Error('Некорректный адрес API.');if(url.username||url.password||url.search||url.hash||url.pathname!=='/')throw Error('Некорректный адрес API.');return url.origin+'/api/v1/artprint/manager/requests'};
const names={new:'Новая',review:'На рассмотрении',quoted:'Цена согласовывается',confirmed:'Подтверждена',rejected:'Отклонена'};
const services={print:'3D-печать FDM',resin:'Фотополимерная печать',cnc:'ЧПУ-фрезеровка',scan:'3D-сканирование',cad:'3D-моделирование',air:'Аэрография',canvas:'Художественная мастерская',souvenir:'Сувениры',other:'Другая задача'};
const transitions={new:['review','rejected'],review:['quoted','rejected'],quoted:['review','confirmed','rejected'],confirmed:[],rejected:[]};
let page=1,busy=false,refreshPending=false;
function node(tag,text){const el=document.createElement(tag);if(text!=null)el.textContent=String(text);return el}
async function api(path='',options={}){
 const {data,error}=await supabase.auth.getSession();
 if(error||!data?.session?.access_token)throw new Error('Войдите в кабинет повторно.');
 const response=await fetch(endpoint()+path,{...options,headers:{Authorization:'Bearer '+data.session.access_token,...(options.body?{'Content-Type':'application/json'}:{})},cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(25000)});
 if(response.status===403)throw new Error('Раздел доступен администраторам 3D-ARTPRINT.');
 if(response.status===401)throw new Error('Сессия истекла. Войдите повторно.');
 if(response.status===409)throw new Error('Заявка уже изменена. Обновите список.');
 if(!response.ok)throw new Error('Сервер не подтвердил операцию ('+response.status+').');
 const result=await response.json();if(result.success!==true)throw new Error('Операция не подтверждена.');return result;
}
function card(r){
 const a=node('article');a.className='web-request';
 a.append(node('h3','AP-'+String(r.request_key).toUpperCase()+' · '+(names[r.status]||r.status)));
 a.append(node('p',new Date(r.created_at).toLocaleString('ru-RU')+' · '+(services[r.service]||r.service)));
 a.append(node('p','Клиент: '+r.customer_name),node('p','Контакт: '+r.contact),node('p','Количество: '+(r.quantity??'Не указано')+' · Срок: '+(r.desired_date||'Не указан')),node('p',r.task));
 for(const link of r.file_links||[]){try{const u=new URL(link);if(u.protocol!=='https:')continue;const l=node('a',link);l.href=u.href;l.target='_blank';l.rel='noopener noreferrer';a.append(l)}catch{}}
 if(r.order_id)a.append(node('p','Связанный заказ: '+r.order_id));
 const allowed=transitions[r.status]||[];
 if(!allowed.length||r.order_id){a.append(node('p','Согласованная стоимость: '+(r.agreed_price??'—')+' ₽'),node('p',r.manager_note||''));return a}
 const form=node('form'),p=node('label','Стоимость, ₽'),price=node('input');price.type='number';price.min='0';price.max='9999999999.99';price.step='0.01';price.value=r.agreed_price??'';p.append(price);
 const n=node('label','Комментарий менеджера'),note=node('textarea');note.maxLength=4000;note.value=r.manager_note||'';n.append(note);
 const l=node('label','Следующий статус'),select=node('select');for(const x of allowed)select.add(new Option(names[x],x));l.append(select);
 const button=node('button','Сохранить');button.type='submit';const msg=node('p');msg.setAttribute('role','status');
 form.append(p,n,l,button,msg);a.append(form);
 form.onsubmit=async e=>{e.preventDefault();if(button.disabled)return;const value=price.value===''?null:Number(price.value);if(['quoted','confirmed'].includes(select.value)&&value===null){msg.textContent='Укажите стоимость.';return}button.disabled=true;msg.textContent='Сохранение…';try{await api('/'+encodeURIComponent(r.id),{method:'PATCH',body:JSON.stringify({expected_status:r.status,status:select.value,agreed_price:value,manager_note:note.value})});await load()}catch(e){msg.textContent=e.message;button.disabled=false}};
 return a;
}
async function load(){
 if(busy){refreshPending=true;return;}busy=true;status.textContent='Загрузка…';$('webRequestsReload').disabled=true;filter.disabled=true;$('webRequestsPrev').disabled=true;$('webRequestsNext').disabled=true;
 try{let data=await api('?status='+encodeURIComponent(filter.value)+'&page='+page);const lastPage=Math.max(1,Math.ceil(Number(data.total||0)/25));if(page>lastPage){page=lastPage;data=await api('?status='+encodeURIComponent(filter.value)+'&page='+page)}root.replaceChildren();for(const r of data.rows||[])root.append(card(r));if(!data.rows?.length)root.append(node('p','Заявок пока нет.'));$('webRequestsCount').textContent='Всего: '+data.total;status.textContent='Данные обновлены';$('webRequestsPrev').disabled=page===1;$('webRequestsNext').disabled=page*25>=data.total}
 catch(e){root.replaceChildren();$('webRequestsCount').textContent='';status.textContent=e.message}
 finally{busy=false;$('webRequestsReload').disabled=false;filter.disabled=false;if(refreshPending){refreshPending=false;queueMicrotask(load)}}
}
$('webRequestsReload').onclick=load;filter.onchange=()=>{page=1;load()};$('webRequestsPrev').onclick=()=>{if(page>1){page--;load()}};$('webRequestsNext').onclick=()=>{page++;load()};load();
