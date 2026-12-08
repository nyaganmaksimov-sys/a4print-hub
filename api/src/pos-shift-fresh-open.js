import express from 'express';

// Opening a shift must never close an existing external shift. The main
// handler already attaches to the current open shift when one exists.
// Serialize open/close requests in this process to prevent simultaneous
// requests from both observing the same pre-operation state.
let shiftMutationInFlight=false;
export async function withShiftMutation(handler,onBusy){
  if(shiftMutationInFlight)return onBusy();
  shiftMutationInFlight=true;
  try{return await handler()}finally{shiftMutationInFlight=false}
}

// Historical closeStaleOpenShifts behavior intentionally removed:
// legacy shifts require explicit administrative reconciliation, not bulk PUT.
const originalPost=express.application.post;
express.application.post=function patchedFreshShiftPost(path,...handlers){
  if((path==='/api/v1/pos/shift/open'||path==='/api/v1/pos/shift/close')&&handlers.length){
    const index=handlers.length-1;
    const originalHandler=handlers[index];
    handlers[index]=async function safeShiftMutation(req,res,next){
      return withShiftMutation(
        ()=>originalHandler(req,res,next),
        ()=>res.status(409).json({success:false,error:'SHIFT_MUTATION_IN_PROGRESS',message:'Операция со сменой уже выполняется. Проверьте состояние смены перед повтором.'})
      );
    };
  }
  return originalPost.call(this,path,...handlers);
};
