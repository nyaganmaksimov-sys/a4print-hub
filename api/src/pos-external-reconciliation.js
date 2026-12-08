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
