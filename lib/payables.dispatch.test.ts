import assert from 'node:assert/strict';
import { test } from 'node:test';
import { useCorePool } from './core.server';
import { sendThroughRail } from './payables.server';
const tenant='11111111-1111-4111-8111-111111111111', actor='22222222-2222-4222-8222-222222222222', payment='33333333-3333-4333-8333-333333333333', sender='44444444-4444-4444-8444-444444444444';
for (const outcome of ['success','timeout','lost-receipt']) test(`live dispatch ${outcome} permits only one external transfer attempt`, async () => {
 let claimed=false, sends=0;
 const db={async query(sql:string){
  if(sql.includes('claim_bank_dispatch')) {const win=!claimed;claimed=true;return {rows:[{claimed:win}]};}
  if(sql.includes('submit_payment_to_bank') && outcome==='lost-receipt') throw new Error('lost receipt');
  if(sql.includes('from core.payments')) return {rows:[{state:'INSTRUCTED',amount_minor:10000,currency:'NGN',account_no:'1012345678',bank_name:'Bank',account_name:'Supplier'}]};
  return {rows:[{demo:false}]};
 },release(){}};
 useCorePool({query:db.query,connect:async()=>db});
 const original=globalThis.fetch, url=process.env.OASWARD_BANK_URL, key=process.env.OASWARD_BANK_KEY;
 process.env.OASWARD_BANK_URL='https://bank.test';process.env.OASWARD_BANK_KEY='test';
 globalThis.fetch=async()=>{sends++;if(outcome==='timeout')throw new Error('bank accepted then disconnected');return Response.json({reference:'BANK-REF-123456'});};
 try {
  const results=await Promise.all([sendThroughRail({tenant,owner:actor},actor,payment,sender),sendThroughRail({tenant,owner:actor},actor,payment,sender)]);
  assert.equal(sends,1);
  assert.equal(results.filter(x=>'error' in x).length,outcome==='success'?1:2);
 }finally{globalThis.fetch=original;useCorePool(null);if(url===undefined)delete process.env.OASWARD_BANK_URL;else process.env.OASWARD_BANK_URL=url;if(key===undefined)delete process.env.OASWARD_BANK_KEY;else process.env.OASWARD_BANK_KEY=key;}
});
