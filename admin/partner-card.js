import { supabase } from './guard.js';

const cfg=window.A4PRINT_CONFIG||{}, apiBase=String(cfg.apiBaseUrl||'').replace(/\/$/,''), $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const money=v=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2}).format(Number(v||0));
const count=v=>new Intl.NumberFormat('ru-RU').format(Number(v||0));
const dateTime=v=>{if(!v)return'—';const d=new Date(v);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short'}).format(d):'—'};
const partnerId=new URLSearchParams(location.search).get('id')||'';
let data=null, orderMode='hub';

async function token(){const {data:{session}}=await supabase.auth.getSession();return session?.access_token||''}
async function api(path,opt={}){const bearer=await token(),r=await fetch(`${apiBase}${path}`,{...opt,cache:'no-store',headers:{'Content-Type':'application/json',Authorization:`Bearer ${bearer}`,...(opt.headers||{})}}),j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.message||j.error||`HTTP ${r.status}`);return j}
const initials=name=>String(name||'П').split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]?.toUpperCase()||'').join('')||'П';
function statusText(v){const key=String(v||'').toUpperCase(),map={NEW:'Новый',CREATED:'Создан',IN_PROGRESS:'В работе',PROCESSING:'В работе',READY:'Готов',DONE:'Выполнен',COMPLETED:'Завершён',CANCELLED:'Отменён',CANCELED:'Отменён',PAID:'Оплачен',DRAFT:'Черновик'};return map[key]||String(v||'—').replaceAll('_',' ')}
function setFormStatus(text,type=''){const e=$('partnerFormStatus');e.textContent=text||'';e.className=`form-status ${type}`.trim()}
function setUserStatus(text,type=''){const e=$('userCreateStatus');if(!e)return;e.textContent=text||'';e.className=`form-status ${type}`.trim()}
function notify(tone,title,message,options={}){if(window.A4Feedback?.show)return window.A4Feedback.show({...options,tone,title,message});const method=tone==='error'?'error':tone==='warning'?'warn':'log';console[method]('[A4PRINT HUB]',title,message)}
function fillForm(p){const f=$('partnerForm');for(const n of ['name','legal_name','tax_id','contact_name','email','phone','address','discount_percent','payment_terms_days','credit_limit','notes'])if(f.elements[n])f.elements[n].value=p[n]??''}

function renderHero(){
  const p=data.partner,s=data.stats||{};
  $('partnerAvatar').textContent=initials(p.name);$('partnerName').textContent=p.name||'Партнёр';$('partnerMeta').textContent=[p.contact_name,p.phone,p.email].filter(Boolean).join(' · ')||'Контактные данные не указаны';
  $('partnerState').textContent=p.is_active?'Активен':'Отключён';$('partnerState').className=`state-pill ${p.is_active?'':'off'}`.trim();$('togglePartner').textContent=p.is_active?'Отключить доступ':'Включить доступ';$('togglePartner').className=p.is_active?'danger':'';
  document.title=`${p.name||'Партнёр'} — A4PRINT HUB`;$('pageTitle').textContent=p.name||'Карточка партнёра';$('pageSubtitle').textContent=`Профиль партнёра · создан ${dateTime(p.created_at)}`;
  for(const [id,val,note] of [['kpiFromOrders',count(s.orders_from_partner),'Заказов партнёра → A4PRINT'],['kpiFromTurnover',money(s.turnover_from_partner),'Оборот партнёра у A4PRINT'],['kpiToOrders',count(s.orders_to_partner),'Заказов A4PRINT → партнёру'],['kpiToTurnover',money(s.turnover_to_partner),'Закупки у партнёра'],['kpiCrmSales',money(s.crm_sales),'Продажи в Partner CRM'],['kpiCrmDebt',money(s.crm_receivable),'Дебиторка клиентов партнёра']]){$(id).querySelector('.partner-kpi-value').textContent=val;$(id).querySelector('.partner-kpi-note').textContent=note}
}
function renderUsers(){
  const rows=data.users||[];$('usersCount').textContent=`${rows.filter(x=>x.is_active).length} активных из ${rows.length}`;
  $('partnerUsers').innerHTML=rows.length?rows.map(u=>`<div class="partner-user" data-user-id="${esc(u.id)}"><div class="partner-user-top"><div><div class="partner-user-name">${esc(u.full_name||'Пользователь')}</div><div class="partner-user-meta">${esc(String(u.email||'').endsWith('@staff.a4print-hub.invalid')?'Вход по логину':u.email||'Email не указан')}${u.phone?' · '+esc(u.phone):''}<br>Доступ создан ${esc(dateTime(u.created_at))}</div></div><div class="partner-user-badges"><span class="mini-pill ${u.is_active?'ok':'off'}">${u.is_active?'Активен':'Отключён'}</span>${u.is_admin?'<span class="mini-pill">Администратор</span>':''}</div></div><div class="partner-user-actions"><button type="button" data-user-login>Настроить логин</button><button type="button" data-user-active>${u.is_active?'Отключить':'Включить'}</button><button type="button" data-user-admin>${u.is_admin?'Убрать права администратора':'Сделать администратором'}</button></div></div>`).join(''):'<div class="empty-state">У партнёра пока нет пользователей Partner CRM.</div>';
  $('partnerUsers').querySelectorAll('[data-user-id]').forEach(row=>{const u=rows.find(x=>x.id===row.dataset.userId);row.querySelector('[data-user-login]').onclick=e=>editPartnerLogin(u,e.currentTarget);row.querySelector('[data-user-active]').onclick=e=>updateUser(u,{is_active:!u.is_active},e.currentTarget);row.querySelector('[data-user-admin]').onclick=e=>updateUser(u,{is_admin:!u.is_admin},e.currentTarget)});
}
async function editPartnerLogin(user,btn){
  btn.disabled=true;
  const path='/api/v1/partner-admin/'+encodeURIComponent(partnerId)+'/users/'+encodeURIComponent(user.id)+'/login';
  try{
    if(!user.auth_user_id){
      const dialog=document.createElement('dialog');
      const form=document.createElement('form');form.method='dialog';
      const title=document.createElement('h3');title.textContent='Создать персональный доступ';
      const login=document.createElement('input');login.required=true;login.placeholder='Логин';login.autocomplete='off';login.maxLength=32;
      const password=document.createElement('input');password.type='password';password.required=true;password.minLength=10;password.autocomplete='new-password';password.placeholder='Пароль от 10 символов';
      const save=document.createElement('button');save.textContent='Создать доступ';save.type='submit';save.value='save';
      const cancel=document.createElement('button');cancel.textContent='Отмена';cancel.type='button';cancel.onclick=()=>dialog.close('cancel');
      const label1=document.createElement('label');label1.textContent='Логин ';label1.append(login);
      const label2=document.createElement('label');label2.textContent='Пароль ';label2.append(password);
      form.append(title,label1,label2,save,cancel);form.style.display='grid';form.style.gap='12px';
      dialog.append(form);document.body.append(dialog);
      let credentials;
      try{
        await new Promise(resolve=>{dialog.addEventListener('close',resolve,{once:true});dialog.showModal();});
        if(dialog.returnValue!=='save')return;
        credentials={login:login.value.trim().toLowerCase(),password:password.value};
      }finally{password.value='';dialog.remove();}
      if(!/^[a-z][a-z0-9._-]{2,31}$/.test(credentials.login)||credentials.password.length<10)throw new Error('Проверьте логин и пароль.');
      try{await api(path.replace(/\/login$/,'/provision-login'),{method:'POST',body:JSON.stringify(credentials)});}finally{credentials.password='';}
      notify('success','Доступ создан',credentials.login);await load();return;
    }
    const current=await api(path);
    const login=prompt('Логин пользователя (3–32 символа латиницей)',current.alias?.login||'');
    if(login===null)return;
    const normalized=login.trim().toLowerCase();
    if(!/^[a-z][a-z0-9._-]{2,31}$/.test(normalized))throw new Error('Некорректный логин.');
    if(!confirm('Сохранить логин и разрешить вход?'))return;
    await api(path,{method:'PUT',body:JSON.stringify({login:normalized,is_active:true})});
    notify('success','Логин сохранён',normalized);
    await load();
  }catch(e){notify('error','Не удалось настроить логин',e.message||String(e))}
  finally{btn.disabled=false}
}
async function updateUser(user,patch,btn){btn.disabled=true;try{await api(`/api/v1/partner-admin/${encodeURIComponent(partnerId)}/users/${encodeURIComponent(user.id)}`,{method:'PATCH',body:JSON.stringify(patch)});await load()}catch(e){notify('error','Не удалось изменить пользователя',e.message||String(e))}finally{btn.disabled=false}}
function renderServices(){const rows=data.supplier_services||[],s=data.stats||{};$('servicesCount').textContent=`${count(s.active_supplier_services)} активных из ${count(s.supplier_services_count)}`;$('supplierServices').innerHTML=rows.length?rows.slice(0,60).map(x=>`<div class="supplier-service"><div><div class="supplier-name">${esc(x.name)}</div><div class="supplier-meta">${esc(x.category||'Без категории')} · ${esc(x.unit||'шт.')}${x.is_active?'':' · отключена'}</div></div><div class="supplier-price">${esc(money(x.price))}</div></div>`).join(''):'<div class="empty-state">Партнёр ещё не заполнил собственный прайс.</div>'}
function direction(o){if(o.partner_id===partnerId&&o.fulfillment_partner_id===partnerId)return'Внутренний';if(o.partner_id===partnerId)return'Партнёр → A4PRINT';if(o.fulfillment_partner_id===partnerId)return'A4PRINT → Партнёр';return o.partner_direction||'—'}
function renderOrders(){
  document.querySelectorAll('[data-order-mode]').forEach(b=>b.classList.toggle('active',b.dataset.orderMode===orderMode));const target=$('ordersTable');
  if(orderMode==='hub'){const rows=data.orders||[];$('ordersPanelSub').textContent=`Показаны последние ${rows.length} связанных заказов A4PRINT HUB`;target.innerHTML=rows.length?`<div class="table-wrap"><table class="partner-table"><thead><tr><th>Заказ</th><th>Направление</th><th>Статус</th><th>Сумма</th><th>Дата</th></tr></thead><tbody>${rows.map(o=>`<tr><td><b>№${esc(o.order_number||'—')}</b><div class="order-direction">${esc(o.source||'HUB')}</div></td><td>${esc(direction(o))}</td><td><span class="order-status">${esc(statusText(o.status))}</span></td><td><b>${esc(money(o.total))}</b></td><td>${esc(dateTime(o.created_at))}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty-state">Связанных заказов между A4PRINT и этим партнёром пока нет.</div>'}
  else{const rows=data.crm_orders||[],s=data.stats||{};$('ordersPanelSub').textContent=`Показаны последние ${rows.length} из ${count(s.crm_orders_count)} заказов Partner CRM`;target.innerHTML=rows.length?`<div class="table-wrap"><table class="partner-table"><thead><tr><th>Заказ</th><th>Название</th><th>Статус</th><th>Продажа</th><th>Оплачено</th><th>Долг</th><th>Дата</th></tr></thead><tbody>${rows.map(o=>{const debt=Math.max(0,Number(o.sale_total||0)-Number(o.prepaid||0));return`<tr><td><b>№${esc(o.order_number||'—')}</b></td><td>${esc(o.title||'—')}</td><td><span class="order-status">${esc(statusText(o.status))}</span></td><td>${esc(money(o.sale_total))}</td><td>${esc(money(o.prepaid))}</td><td><b>${esc(money(debt))}</b></td><td>${esc(dateTime(o.created_at))}</td></tr>`}).join('')}</tbody></table></div>`:'<div class="empty-state">В Partner CRM пока нет собственных заказов этого партнёра.</div>'}
}
function render(){$('error').hidden=true;$('loading').hidden=true;$('partnerContent').hidden=false;renderHero();fillForm(data.partner);renderUsers();renderServices();renderOrders()}
async function load(){if(!partnerId){$('loading').hidden=true;$('error').hidden=false;$('errorText').textContent='В адресе страницы отсутствует ID партнёра.';return}try{data=await api(`/api/v1/partner-admin/${encodeURIComponent(partnerId)}`);render()}catch(e){$('loading').hidden=true;$('partnerContent').hidden=true;$('error').hidden=false;$('errorText').textContent=e.message}}

$('partnerForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,btn=$('savePartner'),fd=new FormData(f),payload={};btn.disabled=true;setFormStatus('Сохраняю…');for(const n of ['name','legal_name','tax_id','contact_name','email','phone','address','notes'])payload[n]=String(fd.get(n)||'').trim();payload.discount_percent=Number(fd.get('discount_percent')||0);payload.payment_terms_days=Number(fd.get('payment_terms_days')||0);payload.credit_limit=Number(fd.get('credit_limit')||0);try{await api(`/api/v1/partner-admin/${encodeURIComponent(partnerId)}`,{method:'PATCH',body:JSON.stringify(payload)});setFormStatus('Сохранено ✓','ok');await load()}catch(err){setFormStatus(err.message,'err')}finally{btn.disabled=false}});
$('togglePartner').addEventListener('click',async e=>{if(!data?.partner)return;const btn=e.currentTarget;btn.disabled=true;try{await api(`/api/v1/partner-admin/${encodeURIComponent(partnerId)}`,{method:'PATCH',body:JSON.stringify({is_active:!data.partner.is_active})});await load()}catch(err){notify('error','Не удалось изменить доступ партнёра',err.message||String(err))}finally{btn.disabled=false}});
$('toggleUserCreate').addEventListener('click',()=>{$('userCreateForm').hidden=!$('userCreateForm').hidden;setUserStatus('');if(!$('userCreateForm').hidden)$('userCreateForm').elements.full_name.focus()});
$('cancelUserCreate').addEventListener('click',()=>{$('userCreateForm').hidden=true;$('userCreateForm').reset();setUserStatus('')});
$('userCreateForm').addEventListener('submit',async e=>{e.preventDefault();const f=e.currentTarget,fd=new FormData(f),btn=$('createPartnerUser');btn.disabled=true;setUserStatus('Создаю доступ…');try{await api(`/api/v1/partner-admin/${encodeURIComponent(partnerId)}/users`,{method:'POST',body:JSON.stringify({full_name:String(fd.get('full_name')||'').trim(),login:String(fd.get('login')||'').trim().toLowerCase(),phone:String(fd.get('phone')||'').trim(),password:String(fd.get('password')||''),is_admin:Boolean(fd.get('is_admin'))})});setUserStatus('Пользователь создан ✓','ok');f.reset();f.hidden=true;await load()}catch(err){setUserStatus(err.message,'err')}finally{btn.disabled=false}});
$('refreshPartner').addEventListener('click',load);document.querySelectorAll('[data-order-mode]').forEach(b=>b.addEventListener('click',()=>{orderMode=b.dataset.orderMode;renderOrders()}));
load();
