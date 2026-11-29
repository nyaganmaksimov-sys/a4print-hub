const createClient=window.supabase?.createClient;
if(!createClient)throw new Error('Локальный модуль авторизации не загрузился. Обновите страницу.');

const cfg = window.A4PRINT_CONFIG || {};
const supabase = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
const form = document.getElementById('form');
const btn = document.getElementById('submit');
const err = document.getElementById('error');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const show = message => { err.textContent = message; err.style.display = 'block'; };

async function checkRoleWithRetry() {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(1500 * attempt);
    const [{ data: admin, error: adminError }, { data: operator, error: operatorError }] = await Promise.all([
      supabase.rpc('has_role', { required_role: 'ADMIN' }),
      supabase.rpc('has_role', { required_role: 'POS_OPERATOR' })
    ]);
    const roleError = adminError || operatorError;
    if (!roleError) return { admin: Boolean(admin), operator: Boolean(operator) };
    lastError = roleError;
    if (!/jwt issued at future/i.test(String(roleError.message || ''))) throw roleError;
  }
  throw lastError || new Error('JWT issued at future');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  err.style.display = 'none';
  btn.disabled = true;
  btn.textContent = 'Входим...';

  try {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});

    const login=document.getElementById('email').value.trim().toLowerCase(),password=document.getElementById('password').value;
    let result;
    if(login.includes('@'))result=await supabase.auth.signInWithPassword({email:login,password});
    else{
      const base=String(cfg.apiBaseUrl||'https://a4print-hub-api.onrender.com').replace(/\/$/,'');
      const r=await fetch(base+'/api/v1/mobile/auth/username',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({login,password}),cache:'no-store'});
      const d=await r.json().catch(()=>({}));
      if(!r.ok||!d.success||!d.session?.access_token||!d.session?.refresh_token)throw new Error(d.message||'Вход по логину временно недоступен.');
      result=await supabase.auth.setSession({access_token:d.session.access_token,refresh_token:d.session.refresh_token});
    }
    const signInError=result.error;
    if (signInError) throw signInError;

    const role = await checkRoleWithRetry();
    if (!role.admin && !role.operator) {
      await supabase.auth.signOut();
      throw new Error('Нет доступа к кассе.');
    }

    location.replace('./index.html');
  } catch (error) {
    const message = String(error?.message || 'Не удалось войти');
    if (/jwt issued at future/i.test(message)) {
      show('На этом компьютере неверно синхронизированы дата или время. Включите автоматическую дату, время и часовой пояс в Windows, затем повторите вход.');
    } else {
      show(message);
    }
  } finally {
    btn.disabled = false;
    btn.textContent = 'Войти в кассу';
  }
});
