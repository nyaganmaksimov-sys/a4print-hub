(()=>{
  'use strict';
  if(window.__A4_KASSA_REPORT_SOURCE__)return;
  window.__A4_KASSA_REPORT_SOURCE__=true;
  const cfg=window.A4PRINT_CONFIG||{};
  const createClient=window.supabase?.createClient;if(!createClient)return;
  const supabase=createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{global:{fetch:window.A4SupabaseFetch||fetch},auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
  const DB=window.A4KassaDB;
  const API=String(cfg.apiBaseUrl||'').replace(/\/$/,'');
  const $=id=>document.getElementById(id);
  const money=v=>Number(v||0).toLocaleString('ru-RU',{minimumFractionDigits:0,maximumFractionDigits:2})+' ₽';
  let timer=null;
  let liveTimer=null;

  function reportMoscowStart(key,now){
    const moscow=new Date(now.getTime()+3*3600000);
    if(key==='today')return new Date(Date.UTC(moscow.getUTCFullYear(),moscow.getUTCMonth(),moscow.getUTCDate())-3*3600000);
    if(key==='7d'||key==='30d')return new Date(now.getTime()-(key==='7d'?7:30)*86400000);
    return new Date(Date.UTC(moscow.getUTCFullYear(),0,1)-3*3600000);
  }
  function reportShiftDate(value){
    const raw=String(value||'').trim().replace(' ','T');
    return new Date(/Z$|[+-]\d{2}:?\d{2}$/i.test(raw)?raw:raw+'+03:00');
  }
  async function range(){
    const active=document.querySelector('[data-report-period].active')?.dataset.reportPeriod||'today';
    const now=new Date(),end=new Date(now.getTime()+1000);let start;
    if(active==='shift'){
      const shift=DB?await DB.getMeta('shift'):null;
      if(!shift?.openDate)return null;
      start=reportShiftDate(shift.openDate);
    }else start=reportMoscowStart(active,now);
    if(!Number.isFinite(start.getTime())||start>=end)throw Error('Некорректный период отчёта.');
    return{start,end};
  }

  function ensureCashCard(){
    let card=$('reportCashRegisterCard');
    if(card)return card;
    const grid=$('reportSalesTotal')?.closest('.stats-grid');
    if(!grid)return null;
    card=document.createElement('article');
    card.id='reportCashRegisterCard';
    card.className='stat-card cash-stat';
    card.innerHTML='<span>Наличные в кассе</span><strong id="reportCashRegister">—</strong><small id="reportCashRegisterNote">МойСклад</small>';
    grid.append(card);
    return card;
  }

  async function accessToken(){
    const r=await supabase.auth.getSession();
    const session=r.data?.session||null;
    if(!session)return null;
    return session.access_token;
  }

  async function fetchCashBalance(retry=true){
    if(!API)return null;
    let token=await accessToken();
    if(!token)return null;
    const response=await fetch(`${API}/api/v1/pos/cash-balance?report_cash=${Date.now()}`,{
      cache:'no-store',
      headers:{Authorization:`Bearer ${token}`,Accept:'application/json'}
    });
    if(response.status===401&&retry){
      const refreshed=await supabase.auth.refreshSession();
      if(refreshed.data?.session)return fetchCashBalance(false);
    }
    const data=await response.json().catch(()=>null);
    return data||{success:false};
  }

  function applyCashState(status){
    const value=$('reportCashRegister'),note=$('reportCashRegisterNote');
    const cash=Number(status?.cash);
    if(status?.success&&status?.available&&status.cash!=null&&Number.isFinite(cash)){
      value.textContent=money(cash);
      if(status?.source==='MOYSKLAD_LEDGER')note.textContent=status?.shift?`МойСклад · по операциям · смена ${status.shift.name||''}`.trim():'МойСклад · по кассовым операциям';
      else note.textContent=status?.source==='MANUAL_BASELINE'?'Контрольный остаток':`HUB · предварительный остаток${status?.stale?' · устаревшие данные':''}`;
      return;
    }
    value.textContent='—';
    if(status?.requires_baseline||status?.source==='BASELINE_REQUIRED')note.textContent='Укажите фактический остаток в Настройках';
    else note.textContent='Остаток МойСклад недоступен';
  }

  async function refreshCash(){
    const card=ensureCashCard();if(!card)return;
    try{applyCashState(await fetchCashBalance())}
    catch{applyCashState(null)}
  }

  async function refresh(){
    if($('reportsView')?.hidden)return;
    ensureCashCard();
    refreshCash().catch(()=>{});
    const r=await range();if(!r)return;
    const operator=$('reportOperator')&&!$('reportOperator').hidden&&$('reportOperator').value?$('reportOperator').value:null;
    const session=(await supabase.auth.getSession()).data?.session;if(!session)return;
    const params=new URLSearchParams({from:r.start.toISOString(),to:r.end.toISOString()});if(operator)params.set('operator_id',operator);
    const response=await fetch(`${API}/api/v1/pos/reports/dashboard?${params.toString()}`,{cache:'no-store',headers:{Authorization:`Bearer ${session.access_token}`,Accept:'application/json'}});
    const out=await response.json().catch(()=>({}));if(!response.ok)return;
    const card=$('reportSalesCount')?.closest('.stat-card');if(!card)return;
    let note=$('reportSourceNote');
    if(!note){note=document.createElement('small');note.id='reportSourceNote';note.style.cssText='display:block;margin-top:6px;color:#718096;font-size:11px;line-height:1.35';card.append(note)}
    const d=out.dashboard||{};
    note.textContent=`A4PRINT KASSA: ${Number(d.sales_kassa_count||0).toLocaleString('ru-RU')} · из МойСклад: ${Number(d.sales_imported_count||0).toLocaleString('ru-RU')}`;
  }

  function schedule(){clearTimeout(timer);timer=setTimeout(()=>refresh().catch(()=>{}),350)}
  function maintainLiveCash(){
    clearInterval(liveTimer);
    liveTimer=setInterval(()=>{if(!$('reportsView')?.hidden)refreshCash().catch(()=>{})},15000);
  }
  document.addEventListener('click',e=>{if(e.target?.closest?.('[data-section="reports"],[data-report-period]'))schedule()},true);
  document.addEventListener('change',e=>{if(e.target?.id==='reportOperator')schedule()},true);
  window.addEventListener('a4:kassa-shift',()=>{if(!$('reportsView')?.hidden)refreshCash().catch(()=>{})});
  window.addEventListener('a4:kassa-cash-operation',()=>{if(!$('reportsView')?.hidden)refreshCash().catch(()=>{})});
  window.addEventListener('a4:kassa-cash-balance',e=>{
    if($('reportsView')?.hidden)return;
    const detail=e.detail||{};
    applyCashState({success:Boolean(detail.available),available:Boolean(detail.available),cash:detail.cash,...(detail.data||{})});
  });
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{ensureCashCard();maintainLiveCash()},{once:true});
  else{ensureCashCard();maintainLiveCash()}
})();
