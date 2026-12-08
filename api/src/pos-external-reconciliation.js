// Read-only bounded inspection of known external financial documents.
export function compareDocument(local,remote,kind){
 const amount=kind==='sale'?local.total:local.amount;
 if(amount==null||remote?.sum==null||!Number.isFinite(Number(amount))||!Number.isFinite(Number(remote.sum)))return {status:'UNVERIFIED'};
 const localMinor=Math.round(Number(amount)*100),externalMinor=Math.round(Number(remote.sum));
 const issues=[];
 if(localMinor!==externalMinor)issues.push('AMOUNT_MISMATCH');
 if(kind!=='cash'){
  const method=String(local.payment_method||'').trim().toLowerCase();
  const cash=/^(наличные|cash)$/.test(method),card=/^(карта|банковская карта|card)$/.test(method),qr=/^(сбп|sbp)$/.test(method);
  if(cash||card||qr){
   const fields=['cashSum','noCashSum','qrSum'];
   if(fields.some(k=>remote[k]==null||!Number.isFinite(Number(remote[k]))))return {status:issues.length?'MISMATCH':'UNVERIFIED',issues,local_amount:localMinor/100,external_amount:externalMinor/100};
   const expected=cash?'cashSum':card?'noCashSum':'qrSum';
   if(Number(remote[expected])!==localMinor||fields.some(k=>k!==expected&&Number(remote[k])!==0))issues.push('PAYMENT_MISMATCH');
  }else return {status:issues.length?'MISMATCH':'UNVERIFIED',issues,local_amount:localMinor/100,external_amount:externalMinor/100};
 }
 return {status:issues.length?'MISMATCH':'MATCH',issues,local_amount:localMinor/100,external_amount:externalMinor/100};
}
export async function inspectDocument({token,local,kind,id,entity,fetcher=fetch}){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id||'')))return {status:'UNVERIFIED'};
 try{
  const res=await fetcher('https://api.moysklad.ru/api/remap/1.2/entity/'+entity+'/'+encodeURIComponent(id),{method:'GET',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json;charset=utf-8'},signal:AbortSignal.timeout(5000)});
  if(res.status===404)return {status:'NOT_FOUND'};
  if(!res.ok)return {status:'UNAVAILABLE'};
  const remote=await res.json();
  if(remote?.id!==id)return {status:'UNVERIFIED'};
  return compareDocument(local,remote,kind);
 }catch{return {status:'UNAVAILABLE'}}
}

export function reconciliationFilter(query={}){
 const kind=query.kind??'all';
 if(!['all','sale','return','cash'].includes(kind))return null;
 const from=query.from,to=query.to;
 if(from==null&&to==null)return {kind,from:null,to:null};
 const parse=v=>{
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return null;
  const d=new Date(v+'T00:00:00Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)return null;
  return d.getTime()-10800000;
 };
 const a=parse(from),b=parse(to);
 if(a===null||b===null||b<a||b-a>=366*86400000)return null;
 return {kind,from:new Date(a).toISOString(),to:new Date(b+86400000).toISOString()};
}
export function summarizeReconciliation(rows){
 const status_counts={MATCH:0,MISMATCH:0,NOT_FOUND:0,UNAVAILABLE:0,UNVERIFIED:0};
 let absoluteMinor=0,amountCompared=0;
 for(const row of rows){
  if(Object.hasOwn(status_counts,row.status))status_counts[row.status]++;
  if(row.local_amount!=null&&row.external_amount!=null&&Number.isFinite(row.local_amount)&&Number.isFinite(row.external_amount)){
   absoluteMinor+=Math.abs(Math.round(row.local_amount*100)-Math.round(row.external_amount*100));amountCompared++;
  }
 }
 return {status_counts,absolute_amount_difference:absoluteMinor/100,amount_compared:amountCompared};
}
