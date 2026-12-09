import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { registerTelegramRoutes } from './telegram.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const internalPort = Number(process.env.MOBILE_INTERNAL_API_PORT || 3001);
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
const renderCommit = String(process.env.RENDER_GIT_COMMIT || '').trim();
const runtimeBuild = renderCommit ? `git-${renderCommit.slice(0, 12)}` : 'local';

const configuredOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map(v => v.trim())
  .filter(Boolean);
const trustedOrigins = new Set([
  ...configuredOrigins,
  'https://a4print-hub.ru',
  'https://www.a4print-hub.ru',
  'https://nyaganmaksimov-sys.github.io',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173'
]);
const corsOptions = {
  origin(origin, callback) {
    if (!origin || trustedOrigins.has('*') || trustedOrigins.has(origin)) return callback(null, true);
    if (/^https:\/\/[a-z0-9-]+\.a4print-hub\.ru$/i.test(origin)) return callback(null, true);
    if (/^http:\/\/(?:127\.0\.0\.1|localhost):4784[1-3]$/.test(origin)) return callback(null, true);
    return callback(new Error(`CORS_ORIGIN_DENIED: ${origin}`));
  },
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Authorization', 'Content-Type', 'Accept', 'X-Telegram-Bot-Api-Secret-Token',
    'apikey', 'x-client-info', 'prefer', 'accept-profile', 'content-profile',
    'range', 'range-unit', 'x-supabase-api-version', 'x-upsert', 'cache-control',
    'if-match', 'if-none-match', 'if-modified-since', 'if-unmodified-since'
  ],
  exposedHeaders: [
    'content-range', 'preference-applied', 'location', 'www-authenticate',
    'etag', 'last-modified', 'cache-control', 'content-length', 'content-type',
    'x-supabase-api-version'
  ],
  maxAge: 86400
};
app.use('/api/v1/artprint/web-requests', cors({origin(origin,cb){cb(null,origin==='https://3d-artprint.ru'||origin==='https://www.3d-artprint.ru')},methods:['POST','OPTIONS'],allowedHeaders:['Content-Type'],maxAge:600}));
app.use((req,res,next)=>req.path==='/api/v1/artprint/web-requests'?next():cors(corsOptions)(req,res,next));
app.use(express.json({ limit: '2mb' }));

// Render does not expose request logs/latency for this service, so keep a
// lightweight server-side trace for genuinely slow requests. Never log query
// strings or request bodies here because they may contain sensitive data.
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    if (durationMs < 750) return;
    console.warn('[SLOW_REQUEST]', JSON.stringify({
      method: req.method,
      path: req.path,
      status: res.statusCode,
      duration_ms: durationMs
    }));
  });
  next();
});

const service = supabaseUrl && serviceKey
  ? createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } })
  : null;

// Public website intake only; never exposes the employee order RPC.
const artprintOrigins = new Set(['https://3d-artprint.ru','https://www.3d-artprint.ru']);
const artprintPath = '/api/v1/artprint/web-requests';
const artprintHits = new Map();
let artprintGlobal = {start:Date.now(),count:0};
function artprintLimit(req,res,next){
  if(process.env.ARTPRINT_WEB_INTAKE_ENABLED !== 'true')return res.status(503).json({success:false,error:'INTAKE_DISABLED'});
  if(!artprintOrigins.has(req.get('Origin')))return res.status(403).json({success:false,error:'ORIGIN_DENIED'});
  const now=Date.now(), key=req.socket.remoteAddress || 'unknown';
  if(now-artprintGlobal.start>=60000)artprintGlobal={start:now,count:0};
  for(const [k,v] of artprintHits)if(now-v.start>=600000)artprintHits.delete(k);
  let hit=artprintHits.get(key);if(!hit){if(artprintHits.size>=10000)return res.status(429).json({success:false,error:'RATE_LIMIT'});hit={start:now,count:0};artprintHits.set(key,hit)}
  if(++artprintGlobal.count>60||++hit.count>20){res.set('Retry-After','600');return res.status(429).json({success:false,error:'RATE_LIMIT'})}
  next();
}
app.post(artprintPath,artprintLimit,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!service)return res.status(503).json({success:false,error:'DATABASE_UNAVAILABLE'});
  const b=req.body;
  if(!b||typeof b!=='object'||Array.isArray(b))return res.status(400).json({success:false,error:'INVALID_REQUEST'});
  const clean=(v,max)=>typeof v==='string'&&v.trim().length<=max?v.trim():null;
  const name=clean(b.name,120),contact=clean(b.contact,180),task=clean(b.task,10000),key=clean(b.request_key,36);
  const kinds=new Set(['print','resin','cnc','scan','cad','air','canvas','souvenir','other']);
  const qty=b.quantity==null?null:b.quantity;
  const date=b.desired_date==null||b.desired_date===''?null:b.desired_date;
  const links=b.file_links??[];
  const validLink=v=>{if(typeof v!=='string'||v.length>1000)return false;try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}};
  if(!name||!contact||!task||!key||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key)||!kinds.has(b.service)||(qty!==null&&(!Number.isInteger(qty)||qty<1||qty>100000))||(date!==null&&(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))||!Array.isArray(links)||links.length>20||!links.every(validLink))return res.status(400).json({success:false,error:'INVALID_REQUEST'});
  try{
    const org=await service.from('organizations').select('id').eq('code','3DARTPRINT').single();
    if(org.error||!org.data?.id)throw new Error('organization unavailable');
    const result=await service.from('artprint_web_requests').insert({organization_id:org.data.id,request_key:key,customer_name:name,contact,service:b.service,task,quantity:qty,desired_date:date,file_links:links}).select('id').single();
    if(result.error){
      if(result.error.code==='23505')return res.status(200).json({success:true,request_key:key});
      throw result.error;
    }
    return res.status(201).json({success:true,request_key:key});
  }catch(err){console.error('[ARTPRINT_INTAKE]',String(err?.code||'UNAVAILABLE'));return res.status(503).json({success:false,error:'INTAKE_UNAVAILABLE'})}
});

app.get('/api/v1/health', (_req, res) => res.json({
  success: true,
  service: 'a4print-hub-api',
  status: 'ok',
  build: runtimeBuild,
  databaseConfigured: Boolean(service),
  moyskladConfigured: Boolean(process.env.MOYSKLAD_TOKEN),
  capabilities: {
    posSale: true,
    posShift: true,
    posReturns: true,
    telegram: true,
    supabaseFallback: true,
    supabaseStorageProxy: true
  }
}));

app.get('/api/v1/mobile/health', (_req, res) => res.json({
  success: true,
  service: 'a4print-hub-mobile-api',
  mobileAuth: true,
  authConfigured: Boolean(supabaseUrl && publishableKey),
  databaseConfigured: Boolean(service)
}));

app.get('/api/v1/system/health', async (_req, res, next) => {
  try {
    if (!service) {
      return res.status(503).json({ success: false, status: 'UNKNOWN', error: 'DATABASE_NOT_CONFIGURED' });
    }
    const { data, error } = await service
      .from('system_self_test_runs')
      .select('started_at,finished_at,status,details')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return res.status(503).json({ success: false, status: 'UNKNOWN', error: 'NO_SYSTEM_SELF_TEST_RESULTS' });
    }
    const ageMs = Date.now() - new Date(data.finished_at || data.started_at).getTime();
    const fresh = Number.isFinite(ageMs) && ageMs <= 36 * 60 * 60 * 1000;
    const healthy = data.status === 'PASS' && fresh;
    return res.status(healthy ? 200 : 503).json({
      success: healthy,
      status: data.status,
      fresh,
      started_at: data.started_at,
      finished_at: data.finished_at,
      details: data.details || {}
    });
  } catch (e) { next(e); }
});

function publicClient() {
  if (!supabaseUrl || !publishableKey) return null;
  return createClient(supabaseUrl, publishableKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

function sessionView(session) {
  if (!session) return null;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in,
    expires_at: session.expires_at,
    token_type: session.token_type || 'bearer',
    user: session.user ? {
      id: session.user.id,
      email: session.user.email,
      user_metadata: session.user.user_metadata || {}
    } : null
  };
}

function authMessage(error) {
  const msg = String(error?.message || 'Не удалось войти.');
  if (/invalid login credentials/i.test(msg)) return 'Неверный email или пароль.';
  if (/email not confirmed/i.test(msg)) return 'Email ещё не подтверждён.';
  return msg;
}

async function currentUser(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || !service) return { error: 'AUTH_REQUIRED' };
  const { data, error } = await service.auth.getClaims(token);
  const claims = data?.claims;
  if (error || !claims?.sub) return { error: 'INVALID_SESSION' };
  return { token, user: { id: String(claims.sub), email: String(claims.email || '') } };
}

async function requireAdmin(req, res, next) {
  try {
    if (!service) return res.status(503).json({ success: false, error: 'DATABASE_NOT_CONFIGURED' });
    const auth = await currentUser(req);
    if (auth.error) return res.status(401).json({ success: false, error: auth.error });
    const { data: profile, error: profileError } = await service
      .from('users')
      .select('id,is_active')
      .eq('auth_user_id', auth.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile || profile.is_active === false) return res.status(403).json({ success: false, error: 'ADMIN_REQUIRED' });
    const { data: roleRows, error: roleError } = await service
      .from('user_roles')
      .select('roles(name)')
      .eq('user_id', profile.id);
    if (roleError) throw roleError;
    if (!(roleRows || []).some(row => row.roles?.name === 'ADMIN')) return res.status(403).json({ success: false, error: 'ADMIN_REQUIRED' });
    req.authUser = auth.user;
    req.staffProfile = profile;
    next();
  } catch (e) { next(e); }
}

// Only active administrators of the 3D-ARTPRINT organization may manage website requests.
async function artprintManager(req,res,next){
  res.set('Cache-Control','no-store');
  try{
    if(!service)return res.status(503).json({success:false,error:'DATABASE_UNAVAILABLE'});
    const token=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'').trim();
    if(!token)return res.status(401).json({success:false,error:'AUTH_REQUIRED'});
    const identity=await service.auth.getUser(token);
    if(identity.error||!identity.data?.user?.id)return res.status(401).json({success:false,error:'INVALID_SESSION'});
    const staff=await service.from('users').select('id,is_active,organization_units(organizations(id,code,is_active))').eq('auth_user_id',identity.data.user.id).maybeSingle();
    if(staff.error)throw staff.error;
    const org=staff.data?.organization_units?.organizations;
    if(staff.data?.is_active!==true||org?.code!=='3DARTPRINT'||org?.is_active!==true)return res.status(403).json({success:false,error:'FORBIDDEN'});
    const roles=await service.from('user_roles').select('roles(name)').eq('user_id',staff.data.id);
    if(roles.error)throw roles.error;
    if(!roles.data?.some(r=>r.roles?.name==='ADMIN'))return res.status(403).json({success:false,error:'FORBIDDEN'});
    req.artprintOrg=org.id;next();
  }catch(e){console.error('[ARTPRINT_MANAGER]',String(e?.code||'UNAVAILABLE'));res.status(503).json({success:false,error:'UNAVAILABLE'})}
}
const managerPath='/api/v1/artprint/manager/requests';
app.get(managerPath,artprintManager,async(req,res)=>{
  try{
    const status=String(req.query.status||'new');
    const page=Number(req.query.page||1);
    const allowed=['all','new','review','quoted','confirmed','rejected'];
    if(!allowed.includes(status)||!Number.isInteger(page)||page<1||page>1000)return res.status(400).json({success:false,error:'INVALID_FILTER'});
    let q=service.from('artprint_web_requests').select('id,request_key,created_at,customer_name,contact,service,task,quantity,desired_date,file_links,status,agreed_price,manager_note,order_id',{count:'exact'}).eq('organization_id',req.artprintOrg);
    if(status!=='all')q=q.eq('status',status);
    const result=await q.order('created_at',{ascending:false}).order('id',{ascending:false}).range((page-1)*25,page*25-1);
    if(result.error)throw result.error;
    res.json({success:true,rows:result.data,total:result.count,page});
  }catch(e){console.error('[ARTPRINT_MANAGER_LIST]',String(e?.code||'UNAVAILABLE'));res.status(503).json({success:false,error:'UNAVAILABLE'})}
});
app.patch(managerPath+'/:id',artprintManager,async(req,res)=>{
  const id=req.params.id,b=req.body;
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||!b||typeof b!=='object'||Array.isArray(b))return res.status(400).json({success:false,error:'INVALID_REQUEST'});
  const transitions={new:['review','rejected'],review:['quoted','rejected'],quoted:['review','confirmed','rejected'],confirmed:[],rejected:[]};
  const from=b.expected_status,to=b.status,price=b.agreed_price,note=b.manager_note;
  if(!Object.hasOwn(transitions,from)||!transitions[from].includes(to)||typeof note!=='string'||note.length>4000||(price!==null&&(typeof price!=='number'||!Number.isFinite(price)||price<0||price>9999999999.99))||(['quoted','confirmed'].includes(to)&&price===null))return res.status(400).json({success:false,error:'INVALID_TRANSITION'});
  try{
    const result=await service.from('artprint_web_requests').update({status:to,agreed_price:price,manager_note:note.trim()}).eq('id',id).eq('organization_id',req.artprintOrg).eq('status',from).is('order_id',null).select('id').maybeSingle();
    if(result.error)throw result.error;
    if(!result.data)return res.status(409).json({success:false,error:'REQUEST_CHANGED'});
    res.json({success:true});
  }catch(e){console.error('[ARTPRINT_MANAGER_UPDATE]',String(e?.code||'UNAVAILABLE'));res.status(503).json({success:false,error:'UNAVAILABLE'})}
});

if (service && serviceKey) registerTelegramRoutes({ app, supabase: service, requireAdmin, serviceKey });

app.post('/api/v1/mobile/auth/password', async (req, res, next) => {
  try {
    const client = publicClient();
    if (!client) return res.status(503).json({ success: false, error: 'AUTH_NOT_CONFIGURED', message: 'Авторизация временно недоступна.' });
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) return res.status(400).json({ success: false, error: 'EMAIL_PASSWORD_REQUIRED', message: 'Введите email и пароль.' });

    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data?.session) {
      return res.status(error?.status === 429 ? 429 : 401).json({
        success: false,
        error: 'LOGIN_FAILED',
        message: authMessage(error)
      });
    }
    res.json({ success: true, session: sessionView(data.session) });
  } catch (e) { next(e); }
});

// Username aliases are assigned explicitly to existing auth UUIDs; never infer from email.
// Bounded, per-process throttling. Production ingress must also enforce a shared limit.
const usernameAttempts=new Map();
const usernameWindowMs=60_000;
function allowUsernameAttempt(key,limit,now=Date.now()){
  const entry=usernameAttempts.get(key);
  if(entry&&entry.until>now){if(entry.count>=limit)return false;entry.count++;return true;}
  if(usernameAttempts.size>=10000){
    for(const [k,v] of usernameAttempts){if(v.until<=now)usernameAttempts.delete(k);}
    if(usernameAttempts.size>=10000&&!usernameAttempts.has(key))return false;
  }
  usernameAttempts.set(key,{count:1,until:now+usernameWindowMs});
  return true;
}
app.post(['/api/v1/mobile/auth/username','/api/v1/hub/auth/username'], async (req, res, next) => {
  const expectedOrganization=req.path==='/api/v1/hub/auth/username'?'A4PRINT':'3DARTPRINT';
  res.set('Cache-Control', 'no-store');
  const fail = () => res.status(401).json({success:false,error:'LOGIN_FAILED',message:'Неверный логин или пароль.'});
  try {
    const client = publicClient();
    if (!client || !service) return res.status(503).json({success:false,error:'AUTH_NOT_CONFIGURED'});
    const login = typeof req.body?.login === 'string' ? req.body.login.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const limited=()=>{res.set('Retry-After','60');return res.status(429).json({success:false,error:'RATE_LIMITED',message:'Слишком много попыток. Повторите позже.'});};
    // req.ip uses the configured Express trust-proxy policy, not arbitrary forwarded headers.
    if(!allowUsernameAttempt('ip:'+String(req.ip||'unknown'),120))return limited();
    if (!/^[a-z][a-z0-9._-]{2,31}$/.test(login) || !password || password.length > 1024) return fail();
    if(!allowUsernameAttempt('login:'+login,10))return limited();
    // Require a provisioned alias, and do not disclose the underlying email.
    const {data: alias, error: aliasError} = await service.from('auth_login_aliases')
      .select('auth_user_id').eq('login', login).eq('is_active', true).maybeSingle();
    if (aliasError) return res.status(503).json({success:false,error:'AUTH_UNAVAILABLE'});
    if (!alias) return fail();
    const {data: identity, error: identityError} = await service.auth.admin.getUserById(alias.auth_user_id);
    if (identityError || !identity?.user?.email) return fail();
    const {data, error} = await client.auth.signInWithPassword({email:identity.user.email,password});
    if (error?.status === 429) return res.status(429).json({success:false,error:'RATE_LIMITED'});
    if (error || !data?.session || data.user?.id !== alias.auth_user_id) return fail();
    const staff=await service.from('users').select('is_active,organization_units(organizations(code,is_active))').eq('auth_user_id',alias.auth_user_id).maybeSingle();
    if(staff.error||staff.data?.is_active!==true||staff.data?.organization_units?.organizations?.code!==expectedOrganization||staff.data?.organization_units?.organizations?.is_active!==true){
      await client.auth.signOut({scope:'local'}).catch(()=>{});return fail();
    }
    return res.json({success:true,session:sessionView(data.session)});
  } catch (e) { next(e); }
});

app.post('/api/v1/mobile/auth/refresh', async (req, res, next) => {
  try {
    const client = publicClient();
    if (!client) return res.status(503).json({ success: false, error: 'AUTH_NOT_CONFIGURED' });
    const refreshToken = String(req.body?.refresh_token || '').trim();
    if (!refreshToken) return res.status(400).json({ success: false, error: 'REFRESH_TOKEN_REQUIRED' });
    const { data, error } = await client.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data?.session) return res.status(401).json({ success: false, error: 'REFRESH_FAILED', message: authMessage(error) });
    res.json({ success: true, session: sessionView(data.session) });
  } catch (e) { next(e); }
});

app.get('/api/v1/mobile/bootstrap', async (req, res, next) => {
  try {
    if (!service) return res.status(503).json({ success: false, error: 'DATABASE_NOT_CONFIGURED' });
    const auth = await currentUser(req);
    if (auth.error) return res.status(401).json({ success: false, error: auth.error });

    const { data: profile, error: profileError } = await service
      .from('users')
      .select('id,auth_user_id,full_name,email,phone,is_active,created_at')
      .eq('auth_user_id', auth.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!profile) return res.status(403).json({ success: false, error: 'STAFF_PROFILE_NOT_FOUND', message: 'Профиль сотрудника не найден.' });
    if (profile.is_active === false) return res.status(403).json({ success: false, error: 'STAFF_DISABLED', message: 'Учётная запись сотрудника отключена.' });

    // Use the caller's JWT and database RLS rather than service-role access for orders.
    if(!publishableKey)return res.status(503).json({success:false,error:'AUTH_NOT_CONFIGURED'});
    const scopedClient=createClient(supabaseUrl,publishableKey,{global:{headers:{Authorization:'Bearer '+auth.token}},auth:{autoRefreshToken:false,persistSession:false}});
    const [{ data: roleRows, error: rolesError }, { data: orders, error: ordersError }] = await Promise.all([
      service.from('user_roles').select('roles(name)').eq('user_id', profile.id),
      scopedClient.from('orders')
        .select('id,order_number,status,total,model_name,source,business_unit,created_at,customers(full_name,company_name)')
        .order('created_at', { ascending: false })
        .limit(100)
    ]);
    if (rolesError) throw rolesError;
    if (ordersError) throw ordersError;

    res.json({
      success: true,
      profile: {
        id: profile.id,
        full_name: profile.full_name,
        email: profile.email,
        phone: profile.phone || '',
        roles: (roleRows || []).map(x => x.roles?.name).filter(Boolean)
      },
      orders: orders || []
    });
  } catch (e) { next(e); }
});

const proxyRequestHeaders = new Set([
  'authorization', 'apikey', 'content-type', 'accept', 'prefer',
  'accept-profile', 'content-profile', 'range', 'range-unit',
  'x-client-info', 'x-supabase-api-version'
]);
const proxyResponseHeaders = new Set([
  'content-type', 'content-range', 'preference-applied', 'location',
  'www-authenticate', 'x-supabase-api-version'
]);

app.use('/api/v1/supabase', async (req, res, next) => {
  try {
    if (!supabaseUrl) return res.status(503).json({ success: false, error: 'SUPABASE_PROXY_NOT_CONFIGURED' });
    const suffix = req.originalUrl.replace(/^\/api\/v1\/supabase/, '') || '/';
    const upstream = new URL(suffix, supabaseUrl);
    const expectedOrigin = new URL(supabaseUrl).origin;
    if (upstream.origin !== expectedOrigin || !/^\/(auth|rest|functions)\/v1(?:\/|$)/.test(upstream.pathname)) {
      return res.status(400).json({ success: false, error: 'SUPABASE_PROXY_PATH_DENIED' });
    }

    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (value != null && proxyRequestHeaders.has(name.toLowerCase())) headers[name] = value;
    }
    if (!headers.apikey && publishableKey) headers.apikey = publishableKey;

    const method = req.method.toUpperCase();
    const hasBody = !['GET', 'HEAD'].includes(method);
    let body;
    if (hasBody && req.body != null) {
      if (Buffer.isBuffer(req.body) || typeof req.body === 'string') body = req.body;
      else body = JSON.stringify(req.body);
    }

    const response = await fetch(upstream, { method, headers, body, redirect: 'manual' });
    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (proxyResponseHeaders.has(key.toLowerCase())) res.setHeader(key, value);
    });
    res.setHeader('Cache-Control', 'no-store');
    const payload = Buffer.from(await response.arrayBuffer());
    res.send(payload);
  } catch (e) { next(e); }
});

const child = spawn(process.execPath, ['src/server.js'], {
  cwd: process.cwd(),
  env: { ...process.env, PORT: String(internalPort) },
  stdio: 'inherit'
});
child.on('exit', code => {
  console.error('Internal API exited with code', code);
  process.exit(code || 1);
});
process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));

app.use(async (req, res, next) => {
  const posCashTrace = /^\/api\/v1\/pos\/cash(?:out|in|\-balance)(?:\?|$)/.test(req.originalUrl);
  try {
    if (posCashTrace) console.log('[MOBILE_PROXY_POS_CASH]', JSON.stringify({ step: 'forward_start', method: req.method, path: req.path, hasAuth: Boolean(req.headers.authorization) }));
    const url = `http://127.0.0.1:${internalPort}${req.originalUrl}`;
    const headers = { ...req.headers };
    delete headers.host;
    delete headers['content-length'];
    const method = req.method.toUpperCase();
    const hasBody = !['GET', 'HEAD'].includes(method);
    const response = await fetch(url, {
      method,
      headers,
      body: hasBody && req.body != null ? JSON.stringify(req.body) : undefined
    });
    if (posCashTrace) console.log('[MOBILE_PROXY_POS_CASH]', JSON.stringify({ step: 'forward_response', method, path: req.path, status: response.status }));
    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (!['content-encoding', 'transfer-encoding', 'content-length', 'connection'].includes(key.toLowerCase())) res.setHeader(key, value);
    });
    const body = Buffer.from(await response.arrayBuffer());
    res.send(body);
  } catch (e) {
    if (posCashTrace) console.error('[MOBILE_PROXY_POS_CASH_ERROR]', JSON.stringify({ method: req.method, path: req.path, name: e?.name || null }));
    next(e);
  }
});

app.use((err, req, res, _next) => {
  console.error('[MOBILE_PROXY_ERROR]', JSON.stringify({ method: req?.method || null, url: req?.originalUrl || null, message: String(err?.message || err), name: err?.name || null, cause: err?.cause ? String(err.cause?.message || err.cause) : null, stack: err?.stack || null }));
  res.status(500).json({ success: false, error: 'INTERNAL_SERVER_ERROR', message: err.message });
});

app.listen(port, () => console.log(`A4PRINT HUB mobile proxy listening on port ${port}; internal API ${internalPort}`));
