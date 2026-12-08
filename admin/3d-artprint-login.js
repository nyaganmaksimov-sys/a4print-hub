const params=new URLSearchParams(location.search);
const requested=params.get('returnTo')||'./3d-artprint.html';
const target=new URL(requested,location.href);
const returnTo=target.origin===location.origin&&/\/admin\/3d-artprint(?:-workspace)?\.html$/.test(target.pathname)?target.pathname+target.search+target.hash:new URL('./3d-artprint.html',location.href).pathname;
const form=document.getElementById('employeeLogin'),message=document.getElementById('message'),button=document.getElementById('submit');
const config=window.A4PRINT_CONFIG||{};
const LOGIN_KEY='a4print_artprint_remembered_login';
const rememberLogin=document.getElementById('rememberLogin');
try{const saved=localStorage.getItem(LOGIN_KEY);if(saved&&/^[a-z][a-z0-9._-]{2,31}$/.test(saved))form.elements.login.value=saved;}catch{}
rememberLogin?.addEventListener('change',()=>{if(!rememberLogin.checked)try{localStorage.removeItem(LOGIN_KEY)}catch{}});
const create=window.supabase?.createClient;
if(!create){message.textContent='Модуль входа недоступен. Обновите страницу.'}
else{
 const db=create(config.supabaseUrl||'https://qgakliolffnwkymoqvzn.supabase.co',config.supabasePublishableKey||'sb_publishable_WbZxATu_lxqWF21jR_qFag_fcEeVIMu',{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(button.disabled)return;
  message.textContent='';button.disabled=true;
  try{
   const data=new FormData(form),login=String(data.get('login')||'').trim().toLowerCase(),password=String(data.get('password')||'');
   if(!/^[a-z][a-z0-9._-]{2,31}$/.test(login))throw Error('Укажите корректный логин');
   const api=String(config.apiBaseUrl||'https://a4print-hub-api.onrender.com').replace(/\/$/,'');
   let response;
   try{response=await fetch(api+'/api/v1/mobile/auth/username',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login,password}),cache:'no-store',signal:AbortSignal.timeout(25000)});}
   catch{throw Error('Сервис входа недоступен. Проверьте соединение и повторите попытку.');}
   if(response.status===401)throw Error('Неверный логин или пароль либо доступ отключён.');
   if(response.status===429)throw Error('Слишком много попыток входа. Повторите позже.');
   if(!response.ok)throw Error('Сервис входа временно недоступен (HTTP '+response.status+').');
   const payload=await response.json();
   if(!payload.success||!payload.session?.access_token||!payload.session?.refresh_token)throw Error('Сервер не вернул сессию.');
   const result=await db.auth.setSession({access_token:payload.session.access_token,refresh_token:payload.session.refresh_token});
   if(result.error)throw Error('Не удалось создать сессию. Повторите попытку.');
   const profileResult=await db.rpc('get_my_staff_profile');
   const profile=profileResult.data;
   if(profileResult.error||profile?.status!=='ACTIVE'||profile?.department?.organization?.code!=='3DARTPRINT'){
    await db.auth.signOut();throw Error('Нет активного доступа к 3D-ARTPRINT');
   }
   try{if(rememberLogin?.checked)localStorage.setItem(LOGIN_KEY,login);else localStorage.removeItem(LOGIN_KEY)}catch{}
   location.replace(returnTo);
  }catch(error){message.textContent=error?.message||'Ошибка входа';button.disabled=false}
 });
}