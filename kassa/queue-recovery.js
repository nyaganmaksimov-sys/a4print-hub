(()=>{
  'use strict';
  if(window.__A4_KASSA_QUEUE_RECOVERY__)return;
  window.__A4_KASSA_QUEUE_RECOVERY__=true;

  const DB=window.A4KassaDB;
  const cfg=window.A4PRINT_CONFIG||{};
  const API=String(cfg.apiBaseUrl||'').replace(/\/$/,'');
  const createClient=window.supabase?.createClient;
  if(!DB||!createClient||!cfg.supabaseUrl||!cfg.supabasePublishableKey)return;

  const supabase=createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{
    global:{fetch:window.A4SupabaseFetch||fetch},
    auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}
  });

  let running=false;
  let wakeTimer=null;
  // Keep the original operation ID and payload. Backoff only delays a check,
  // never authorizes a new sale or changes the financial stage.
  function queueRetryDue(sale,now=Date.now()){
    return !Number.isFinite(sale?.next_sync_at)||sale.next_sync_at<=now;
  }
  function queueRetryFailure(sale,error,now=Date.now()){
    const code=String(error?.code||'');
    const review=Boolean(sale.reconciliation_required)||code==='SALE_RECONCILIATION_REQUIRED';
    const tries=Math.max(0,Number(sale.tries)||0)+1;
    const delay=review?300000:Math.min(120000,15000*2**Math.min(tries-1,3));
    return {...sale,tries,reconciliation_required:review,next_sync_at:now+delay,
      last_error:review?'Требуется сверка с МойСклад. Не создавайте повторную продажу.':String(error?.message||error||'SYNC_ERROR')};
  }


  // Never allow a later error handler to move a sale backwards from
  // backend_done to queued. That used to make already-created MoySklad sales
  // appear stuck forever in the local queue.
  if(DB.put&&!DB.put.__a4QueueStageGuard){
    const previousPut=DB.put.bind(DB);
    const rank={queued:0,backend_done:1,done:2};
    const guarded=async function(name,value){
      let next=value;
      const freshQueuedSale=name==='queue'&&value?.id&&value?.stage==='queued'&&Number(value?.tries||0)===0&&!value?.backend_result&&!value?.last_error;
      // A freshly created sale always has a new client UUID. There cannot be a
      // previous stage to protect, so avoid an extra IndexedDB read on the
      // cashier's critical payment path. Retries and recovery writes still go
      // through the monotonic stage check below.
      if(name==='queue'&&value?.id&&!freshQueuedSale){
        try{
          const existing=await DB.get('queue',value.id);
          const existingRank=rank[existing?.stage]??-1;
          const nextRank=rank[value?.stage]??-1;
          if(existing&&existingRank>nextRank){
            next={
              ...value,
              stage:existing.stage,
              backend_result:existing.backend_result||value.backend_result||null,
              hub_result:existing.hub_result||value.hub_result||null,
              tries:Math.max(Number(existing.tries||0),Number(value.tries||0)),
              last_error:value.last_error||existing.last_error||null
            };
          }
        }catch{}
      }
      return previousPut(name,next);
    };
    guarded.__a4QueueStageGuard=true;
    DB.put=guarded;
  }

  async function updateQueueBadge(){
    try{
      const rows=await DB.getAll('queue');
      const chip=document.getElementById('queueChip');
      if(chip){
        const span=chip.querySelector('span');
        if(span)span.textContent=`Очередь ${rows.length}`;
        chip.className='status-chip '+(rows.length?'warn':'ok');
      }
    }catch{}
  }

  async function session(){
    let current=(await supabase.auth.getSession()).data?.session||null;
    if(current)return current;
    const refreshed=await supabase.auth.refreshSession();
    return refreshed.data?.session||null;
  }

  async function sendToBackend(sale,accessToken){
    if(!API||!sale?.id)return null;
    const response=await fetch(`${API}/api/v1/pos/sale`,{
      method:'POST',
      cache:'no-store',
      headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({
        items:sale.items,
        payment_method:sale.payment_method,
        customer_id:sale.customer_id,
        operator_id:sale.operator_id,
        client_operation_id:sale.id,
        order_id:sale.order_id||null
      })
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok){
      const error=new Error(data.message||data.error||`HTTP ${response.status}`);
      error.code=data.error||`HTTP_${response.status}`;
      throw error;
    }
    if(!data?.moysklad?.id)throw new Error('MOYSKLAD_SALE_ID_MISSING');
    return data;
  }

  async function isHubSynced(moyskladId,accessToken){
    if(!moyskladId)return false;
    const response=await fetch(`${API}/api/v1/pos/sale/sync-state?moysklad_sale_id=${encodeURIComponent(moyskladId)}`,{
      cache:'no-store',headers:{Authorization:`Bearer ${accessToken}`,Accept:'application/json'}
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||data.error||`HTTP ${response.status}`);
    return Boolean(data?.synced);
  }

  async function writeHubSale(sale,accessToken){
    const d=sale.backend_result||{};
    if(!d?.moysklad?.id)return false;
    const body={
      rpc:sale.order_id?'record_pos_sale_v2':'record_pos_sale',
      p_moysklad_sale_id:d.moysklad.id,
      p_moysklad_sale_name:d.moysklad.name||null,
      p_moysklad_shift_id:sale.shift?.id||null,
      p_operator_id:sale.operator_id||null,
      p_customer_id:sale.customer_id||null,
      p_cash_account_id:sale.cash_account_id||null,
      p_payment_method:sale.payment_method,
      p_total:Number(d.sum??sale.total),
      p_items:sale.items||[]
    };
    if(sale.order_id)body.p_order_id=sale.order_id;
    const response=await fetch(`${API}/api/v1/pos/sale/record`,{
      method:'POST',cache:'no-store',
      headers:{Authorization:`Bearer ${accessToken}`,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify(body)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.message||data.error||`HTTP ${response.status}`);
    sale.hub_result=data.id||null;
    return true;
  }

  async function finalizeSale(sale){
    const receipt={...sale,stage:'done',last_error:null,reconciliation_required:false,next_sync_at:null,synced_at:new Date().toISOString()};
    await DB.put('receipts',receipt);
    await DB.del('queue',sale.id);
    await DB.trimReceipts(100);
    window.dispatchEvent(new CustomEvent('a4:kassa-queue-recovered',{detail:{
      id:sale.id,
      moyskladId:sale.backend_result?.moysklad?.id||null,
      orderId:sale.order_id||null,
      hubResult:sale.hub_result||null
    }}));
  }

  async function recoverOnce(){
    if(running||!navigator.onLine)return;
    running=true;
    try{
      const currentSession=await session();
      if(!currentSession)return;

      const queue=await DB.getAll('queue');
      for(const original of queue){
        let sale=original;
        if(!queueRetryDue(sale))continue;
        try{
          if(sale?.stage==='queued'){
            const backend=await sendToBackend(sale,currentSession.access_token);
            sale={...sale,stage:'backend_done',backend_result:backend,last_error:null,reconciliation_required:false,next_sync_at:null,tries:Number(sale.tries||0)+1};
            await DB.put('queue',sale);
          }

          if(sale?.stage!=='backend_done')continue;
          const moyskladId=sale?.backend_result?.moysklad?.id;
          if(!moyskladId)continue;

          // A HUB order payment must always pass through record_pos_sale_v2.
          // A plain pos_sales row can already exist (for example after receipt
          // recovery) while its orders/payments linkage is still missing.
          if(!sale.order_id&&await isHubSynced(moyskladId,currentSession.access_token)){
            await finalizeSale(sale);
            continue;
          }

          if(await writeHubSale(sale,currentSession.access_token)){
            await finalizeSale(sale);
            continue;
          }
        }catch(error){
          const failed=queueRetryFailure(sale,error);
          await DB.put('queue',failed).catch(()=>{});
        }
      }
      await updateQueueBadge();
    }catch(error){
      console.warn('A4PRINT KASSA queue recovery:',error);
    }finally{
      running=false;
    }
  }

  window.A4KassaQueueRecovery={
    run:recoverOnce,
    refreshBadge:updateQueueBadge,
    isRunning:()=>running
  };

  function wake(delay=0){
    clearTimeout(wakeTimer);
    wakeTimer=setTimeout(()=>{if(!document.hidden)recoverOnce()},delay);
  }
  // Recovery is event-driven on the cashier path. Keep only a slow safety pass
  // for a tab that stays open for a long time.
  wake(500);
  setInterval(()=>{if(!document.hidden)recoverOnce()},60000);
  window.addEventListener('online',()=>wake(0));
  window.addEventListener('focus',()=>wake(0));
  window.addEventListener('a4:kassa-shift',()=>wake(300));
  window.addEventListener('a4:kassa-queue-pending',()=>wake(0));
})();
