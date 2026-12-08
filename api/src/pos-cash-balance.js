import express from 'express';
import { createClient } from '@supabase/supabase-js';
import { calculateCashBalance, setCashBaseline } from './pos-cash-ledger.js';
import { requireMoySkladOrganization, moySkladTenantError, configuredMoySkladOrganizationCode } from './pos-moysklad-tenant.js';

const token=process.env.MOYSKLAD_TOKEN;
const supabaseUrl=process.env.SUPABASE_URL;
const serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
const service=supabaseUrl&&serviceKey?createClient(supabaseUrl,serviceKey,{auth:{autoRefreshToken:false,persistSession:false}}):null;
const installed=Symbol.for('a4print.pos.cash.balance.installed');
const CACHE_TTL_MS=15000;
const STALE_TTL_MS=5*60*1000;
let balanceCache=null;
let balanceInFlight=null;
let localBalanceCache=null;
let localBalanceInFlight=null;
const LOCAL_BALANCE_FRESH_MS=5000;
const LOCAL_BALANCE_STALE_MS=60000;

function clean(value,max=3000){return String(value||'').trim().slice(0,max)}
function isRateLimit(error){return /MoySklad HTTP 429|"code"\s*:\s*(1049|1073)|code\D+(1049|1073)/i.test(String(error?.message||error||''))}
function isCash(method){return /налич|cash/i.test(String(method||''))}

async function auth(req){
  if(!service)return{error:'DATABASE_NOT_CONFIGURED'};
  const bearer=clean(req.headers.authorization).replace(/^Bearer\s+/i,'');
  if(!bearer)return{error:'AUTH_REQUIRED'};
  const {data,error}=await service.auth.getClaims(bearer);
  const claims=data?.claims;
  if(error||!claims?.sub)return{error:'INVALID_SESSION'};
  const user={id:String(claims.sub),email:String(claims.email||'')};
  const {data:profile,error:pErr}=await service.from('users').select('id,is_active').eq('auth_user_id',user.id).eq('is_active',true).limit(1).maybeSingle();
  if(pErr)throw pErr;
  if(!profile||profile.is_active===false)return{error:'POS_ACCESS_REQUIRED'};
  const {data:roles,error:rErr}=await service.from('user_roles').select('roles(name)').eq('user_id',profile.id);
  if(rErr)throw rErr;
  const names=(roles||[]).map(x=>x.roles?.name).filter(Boolean);
  if(!names.some(x=>x==='ADMIN'||x==='POS_OPERATOR'))return{error:'POS_ACCESS_REQUIRED'};
  return{user,profile,isAdmin:names.includes('ADMIN')};
}

async function getCashBalance(){
  const now=Date.now();
  if(balanceCache&&now-balanceCache.at<CACHE_TTL_MS){
    return{...balanceCache.result,cached:true,calculated_at:new Date(balanceCache.at).toISOString()};
  }
  if(balanceInFlight)return balanceInFlight;

  balanceInFlight=(async()=>{
    const tenant=await requireMoySkladOrganization({service,posApp:true});
    if(!tenant.ok)throw Error('POS_ORGANIZATION_REQUIRED');
    const result=await calculateCashBalance({token,service,organizationId:tenant.organization.id});
    const at=Date.now();
    balanceCache={at,result};
    return{...result,cached:false,calculated_at:new Date(at).toISOString()};
  })();

  try{return await balanceInFlight}
  finally{balanceInFlight=null}
}

function sum(rows,field){return (rows||[]).reduce((total,row)=>total+Number(row?.[field]||0),0)}

async function calculateDatabaseCashBalance(){
  if(!service)throw new Error('DATABASE_NOT_CONFIGURED');
  const {data:org,error:orgErr}=await service.from('organizations').select('id').eq('code',configuredMoySkladOrganizationCode()).eq('is_active',true).maybeSingle();
  if(orgErr)throw orgErr;
  if(!org?.id)throw Error('POS_ORGANIZATION_REQUIRED');
  const orgId=org.id;
  const shiftResult=await service.from('pos_shift_sessions').select('moysklad_shift_id,moysklad_shift_name,store_id,store_name,opened_at,status').eq('organization_id',orgId).order('opened_at',{ascending:false}).limit(1).maybeSingle();
  if(shiftResult.error)throw shiftResult.error;
  const anchor=shiftResult.data;
  const {data:baseline,error:bErr}=anchor?.store_id?await service
    .from('pos_cash_balance_state')
    .select('store_id,store_name,baseline_amount,baseline_at,updated_at')
    .eq('organization_id',orgId)
    .eq('store_id',anchor.store_id)
    .maybeSingle():{data:null,error:null};
  if(bErr)throw bErr;
  if(!baseline){
    return{available:false,requires_baseline:true,source:'BASELINE_REQUIRED',store:null,shift:null,cash:null,cached:false,provisional:true};
  }

  const after=baseline.baseline_at;
  const fields='total,payment_method,sold_at,created_at';
  const returnFields='amount,payment_method,returned_at,created_at';
  const stores=await service.from('pos_shift_sessions').select('store_id').eq('organization_id',orgId).not('store_id','is',null);
  if(stores.error)throw stores.error;
  if((stores.data||[]).length>=1000||new Set((stores.data||[]).map(x=>x.store_id)).size!==1)throw Error('CASH_STORE_RECONCILIATION_REQUIRED');
  const [salesTimed,salesUntimed,returnsTimed,returnsUntimed,ops]=await Promise.all([
    service.from('pos_sales').select(fields).eq('organization_id',orgId).gt('sold_at',after),
    service.from('pos_sales').select(fields).eq('organization_id',orgId).is('sold_at',null).gt('created_at',after),
    service.from('pos_returns').select(returnFields).eq('organization_id',orgId).gt('returned_at',after),
    service.from('pos_returns').select(returnFields).eq('organization_id',orgId).is('returned_at',null).gt('created_at',after),
    service.from('pos_cash_operations').select('operation_type,amount,created_at').eq('organization_id',orgId).gt('created_at',after)
  ]);

  for(const result of [salesTimed,salesUntimed,returnsTimed,returnsUntimed,ops]){
    if(result.error)throw result.error;
    if((result.data||[]).length>=1000)throw Error('CASH_LEDGER_PAGINATION_REQUIRED');
  }

  const sales=[...(salesTimed.data||[]),...(salesUntimed.data||[])].filter(x=>isCash(x.payment_method));
  const returns=[...(returnsTimed.data||[]),...(returnsUntimed.data||[])].filter(x=>isCash(x.payment_method));
  const operations=ops.data||[];
  const cashIn=sum(operations.filter(x=>x.operation_type==='CASH_IN'),'amount');
  const cashOut=sum(operations.filter(x=>x.operation_type==='CASH_OUT'),'amount');
  const cashSales=sum(sales,'total');
  const cashReturns=sum(returns,'amount');
  const delta=cashSales+cashIn-cashReturns-cashOut;
  const cash=Number(baseline.baseline_amount)+delta;
  const shift=anchor?.status==='OPEN'?anchor:null;

  return{
    available:true,
    requires_baseline:false,
    source:'HUB_LEDGER_FALLBACK',
    provisional:true,
    warning:'MOYSKLAD_LIVE_CALCULATION_CONTINUES',
    store:{id:shift?.store_id||baseline.store_id,name:shift?.store_name||baseline.store_name||null},
    shift:shift?.moysklad_shift_id?{id:shift.moysklad_shift_id,name:shift.moysklad_shift_name||null}:null,
    cash:Math.round((cash+Number.EPSILON)*100)/100,
    baseline:{amount:Number(baseline.baseline_amount),at:baseline.baseline_at},
    delta:Math.round((delta+Number.EPSILON)*100)/100,
    totals:{cash_sales:cashSales,cash_returns:cashReturns,cash_in:cashIn,cash_out:cashOut,sales_count:sales.length,returns_count:returns.length,cashin_count:operations.filter(x=>x.operation_type==='CASH_IN').length,cashout_count:operations.filter(x=>x.operation_type==='CASH_OUT').length},
    cached:false,
    calculated_at:new Date().toISOString()
  };
}

function refreshDatabaseCashBalance(){
  if(localBalanceInFlight)return localBalanceInFlight;
  localBalanceInFlight=calculateDatabaseCashBalance()
    .then(result=>{localBalanceCache={at:Date.now(),result};return result})
    .finally(()=>{localBalanceInFlight=null});
  return localBalanceInFlight;
}

async function databaseCashBalance(){
  const now=Date.now();
  if(localBalanceCache&&now-localBalanceCache.at<LOCAL_BALANCE_FRESH_MS)return{...localBalanceCache.result,cached:true};
  if(localBalanceCache&&now-localBalanceCache.at<LOCAL_BALANCE_STALE_MS){
    refreshDatabaseCashBalance().catch(()=>{});
    return{...localBalanceCache.result,cached:true,refreshing:true};
  }
  return refreshDatabaseCashBalance();
}

async function responsiveCashBalance(){
  // Cashier UI is local-first: HUB is the immediate operational ledger.
  // Start MoySklad reconciliation in the background only; it must never delay
  // opening a shift, a cash dialog, or moving between POS screens.
  const local=await databaseCashBalance();
  getCashBalance().catch(()=>{});
  return local;
}

if(service){
  const warm=setTimeout(()=>refreshDatabaseCashBalance().catch(()=>{}),2500);
  warm.unref?.();
}

const originalListen=express.application.listen;
express.application.listen=function patchedCashBalanceListen(...args){
  if(!this[installed]){
    this[installed]=true;

    this.get('/api/v1/pos/cash-balance',async(req,res,next)=>{
      try{
        const ctx=await auth(req);
        if(ctx.error)return res.status(ctx.error.includes('AUTH')||ctx.error==='INVALID_SESSION'?401:403).json({success:false,error:ctx.error});
        if(!token)return res.status(503).json({success:false,error:'MOYSKLAD_NOT_CONFIGURED'});
        const tenant=await requireMoySkladOrganization({service,authUserId:ctx.user.id,posApp:true});
        if(!tenant.ok)return moySkladTenantError(res,tenant);

        let result;
        try{
          result=await responsiveCashBalance();
        }catch(error){
          if(isRateLimit(error)&&balanceCache&&Date.now()-balanceCache.at<STALE_TTL_MS){
            return res.json({
              success:true,
              ...balanceCache.result,
              cached:true,
              stale:true,
              warning:'MOYSKLAD_RATE_LIMIT',
              calculated_at:new Date(balanceCache.at).toISOString(),
              updated_at:new Date().toISOString()
            });
          }
          throw error;
        }

        if(result.requires_baseline){
          return res.status(409).json({success:false,...result,message:'Укажите текущий фактический остаток наличных один раз в Настройках кассы.'});
        }
        return res.json({success:true,...result,updated_at:new Date().toISOString()});
      }catch(error){return next(error)}
    });

    this.post('/api/v1/pos/cash-balance/baseline',express.json(),async(req,res,next)=>{
      try{
        const ctx=await auth(req);
        if(ctx.error)return res.status(ctx.error.includes('AUTH')||ctx.error==='INVALID_SESSION'?401:403).json({success:false,error:ctx.error});
        if(!ctx.isAdmin)return res.status(403).json({success:false,error:'ADMIN_REQUIRED',message:'Контрольный остаток может задавать только администратор.'});
        if(!token)return res.status(503).json({success:false,error:'MOYSKLAD_NOT_CONFIGURED'});
        const tenant=await requireMoySkladOrganization({service,authUserId:ctx.user.id,posApp:true});
        if(!tenant.ok)return moySkladTenantError(res,tenant);
        const amount=Number(req.body?.amount);
        if(!Number.isFinite(amount)||amount<0)return res.status(400).json({success:false,error:'INVALID_AMOUNT',message:'Укажите фактическую сумму наличных в кассе.'});
        if(amount>10000000)return res.status(400).json({success:false,error:'AMOUNT_TOO_LARGE',message:'Слишком большая сумма.'});
        const result=await setCashBaseline({token,service,amount,userId:ctx.profile.id,organizationId:tenant.organization.id});
        localBalanceCache=null;
        const at=Date.now();
        balanceCache={at,result};
        return res.json({success:true,...result,cached:false,calculated_at:new Date(at).toISOString(),updated_at:new Date().toISOString()});
      }catch(error){return next(error)}
    });
  }
  return originalListen.apply(this,args);
};
