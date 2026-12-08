const config = window.A4PRINT_CONFIG || {};
const url = config.supabaseUrl || 'https://qgakliolffnwkymoqvzn.supabase.co';
const key = config.supabasePublishableKey || 'sb_publishable_WbZxATu_lxqWF21jR_qFag_fcEeVIMu';

async function loadLocalSupabase() {
  if (window.supabase?.createClient) return window.supabase.createClient;
  await new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-a4-supabase-local]');
    if (existing) {
      if (window.supabase?.createClient) return resolve();
      existing.addEventListener('load', resolve, { once: true });
      existing.addEventListener('error', () => reject(new Error('Не удалось загрузить модуль авторизации.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = new URL('./vendor/supabase.js?v=20260905-1', import.meta.url).href;
    script.dataset.a4SupabaseLocal = '1';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Не удалось загрузить модуль авторизации.'));
    document.head.appendChild(script);
  });
  if (!window.supabase?.createClient) throw new Error('Модуль авторизации загружен некорректно.');
  return window.supabase.createClient;
}

async function getSharedSupabaseClient() {
  if (window.__A4_SUPABASE_CLIENT__) return window.__A4_SUPABASE_CLIENT__;
  if (window.__A4_SUPABASE_CLIENT_PROMISE__) return window.__A4_SUPABASE_CLIENT_PROMISE__;

  window.__A4_SUPABASE_CLIENT_PROMISE__ = (async () => {
    const createClient = await loadLocalSupabase();
    if (window.__A4_SUPABASE_CLIENT__) return window.__A4_SUPABASE_CLIENT__;

    const client = createClient(url, key, {
      global: { fetch: window.A4SupabaseFetch || fetch },
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });
    window.__A4_SUPABASE_CLIENT__ = client;
    return client;
  })();

  try {
    return await window.__A4_SUPABASE_CLIENT_PROMISE__;
  } catch (error) {
    delete window.__A4_SUPABASE_CLIENT_PROMISE__;
    throw error;
  }
}

const supabase = await getSharedSupabaseClient();

const page = location.pathname.split('/').pop();
const params = new URLSearchParams(location.search);
const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const mobileContext = params.get('mobile') === '1' || params.get('app') === '1' || (standalone && window.matchMedia?.('(max-width:900px)').matches);
const publicPages = new Set(['login.html','register.html','pending.html','reset-password.html']);
const supportAllowedPages = new Set(['support.html','help.html','profile.html']);

function mobileLogin(reason='session') {
  const ret = location.pathname + location.search + location.hash;
  location.replace(new URL(`../mobile/?login=1&reason=${encodeURIComponent(reason)}&return=${encodeURIComponent(ret)}`, import.meta.url).href);
}
function login(reason='session') {
  if (mobileContext) mobileLogin(reason);
  else {
    const ret = location.pathname + location.search + location.hash;
    location.replace(`./login.html?returnTo=${encodeURIComponent(ret)}`);
  }
}

async function currentSession() {
  try {
    let { data: { session }, error } = await supabase.auth.getSession();
    if (error) console.warn('Auth session read failed', error);
    if (!session) return null;

    let claimsResult = await supabase.auth.getClaims(session.access_token);
    if (claimsResult.error && /expired|jwt|token/i.test(String(claimsResult.error.message || ''))) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error || !refreshed.data.session) return null;
      session = refreshed.data.session;
      claimsResult = await supabase.auth.getClaims(session.access_token);
    }
    if (claimsResult.error || !claimsResult.data?.claims?.sub) return null;
    return session;
  } catch (e) {
    console.warn('Auth validation failed', e);
    return null;
  }
}

if (!publicPages.has(page)) {
  const session = await currentSession();
  if (!session) {
    login('session');
  } else {
    try {
      const [profileResult, roleResult] = await Promise.all([
        page === 'profile.html' ? Promise.resolve({ data: { status: 'ACTIVE' }, error: null }) : supabase.rpc('get_my_staff_profile'),
        supabase.rpc('get_my_roles')
      ]);

      const { data: profileData, error: profileError } = profileResult;
      if (profileError || profileData?.status !== 'ACTIVE') {
        if (mobileContext) mobileLogin(profileData?.status || 'access');
        else if (profileData?.status === 'UNREGISTERED') location.replace('./register.html');
        else location.replace('./pending.html');
      }

      const { data: roleData, error: roleError } = roleResult;
      if (!roleError && Array.isArray(roleData)) {
        const supportOnly = roleData.includes('SUPPORT') && !roleData.includes('ADMIN');
        window.__A4_SUPPORT_ONLY__ = supportOnly;
        window.__A4_CURRENT_ROLES__ = roleData;
        window.dispatchEvent(new CustomEvent('a4:roles-ready', { detail: { roles: roleData } }));
        if (supportOnly && !supportAllowedPages.has(page)) {
          location.replace(new URL(`./support.html${mobileContext?'?mobile=1':''}`, import.meta.url).href);
        }
      }
    } catch (e) {
      console.warn('Staff access check failed', e);
    }
  }
}

async function installIntegratedChat() {
  if (publicPages.has(page) || window.__A4_SUPPORT_ONLY__) return;
  try {
    const { installHubChatDrawer } = await import('../shared/hub-chat-drawer.js?v=20260913-drawer1');
    await installHubChatDrawer({ supabase, context:'staff', loginUrl:'./login.html' });
  } catch (error) {
    console.warn('Integrated HUB chat failed to load', error);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installIntegratedChat, { once:true });
else queueMicrotask(installIntegratedChat);

export { supabase };
