import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {workspaceFetch,commandTicket,discardLegacyPendingKeys,workspaceOperation,resetWorkspaceScope,makeStudentMetadata,readStudentMetadata} from './workspace-request.js';
test('read retries one transient network interruption', async()=>{
  let calls=0; const response={ok:true};
  assert.equal(await workspaceFetch('/read',{},async()=>{if(++calls===1)throw new TypeError('network');return response;}),response);
  assert.equal(calls,2);
});
test('persistent network failure is explicit and bounded',async()=>{
  let calls=0;
  await assert.rejects(workspaceFetch('/read',{},async()=>{calls++;throw new TypeError('network');}),/Could not connect/);
  assert.equal(calls,2);
});
test('uncertain writes are never retried',async()=>{
  let calls=0;
  await assert.rejects(workspaceFetch('/write',{method:'POST'},async()=>{calls++;throw new TypeError('network');}),/could not be confirmed/);
  assert.equal(calls,1);
});
test('abort remains an abort, with no retry',async()=>{
  let calls=0;const error=new DOMException('Aborted','AbortError');
  await assert.rejects(workspaceFetch('/read',{},async()=>{calls++;throw error;}),e=>e===error);
  assert.equal(calls,1);
});
test('HTTP responses are interpreted by the existing API layer, not retried',async()=>{
  let calls=0;const response={ok:false,status:403};
  assert.equal(await workspaceFetch('/read',{},async()=>{calls++;return response;}),response);
  assert.equal(calls,1);
});

function memoryStorage(){
 const entries=new Map();
 return {get length(){return entries.size;},key:i=>[...entries.keys()][i],getItem:k=>entries.get(k)||null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k),entries};
}
test('retry token is opaque, exact, role-scoped and retired only after settlement',async()=>{
 const storage=memoryStorage(),context={storage,alias:'student',role:'Student',method:'POST',path:'/commands',body:{feedback:'Private feedback',marks:17}};
 const first=await commandTicket(context,webcrypto);
 const retry=await commandTicket(context,webcrypto);
 assert.equal(first.key,retry.key);
 assert.doesNotMatch(JSON.stringify([...storage.entries]),/Private feedback|marks|student|commands/);
 const otherRole=await commandTicket({...context,role:'Faculty'},webcrypto);
 const edited=await commandTicket({...context,body:{...context.body,marks:18}},webcrypto);
 assert.notEqual(first.key,otherRole.key);assert.notEqual(first.key,edited.key);
 first.settle();assert.notEqual(first.key,(await commandTicket(context,webcrypto)).key);
});
test('legacy plaintext keys are discarded without deleting unrelated storage',()=>{
 const storage=memoryStorage();storage.setItem('smartpro.pending.student','private');storage.setItem('smartpro.identity','student');
 discardLegacyPendingKeys(storage);assert.equal(storage.getItem('smartpro.pending.student'),null);assert.equal(storage.getItem('smartpro.identity'),'student');
});
test('acknowledged command remains acknowledged when refresh fails',async()=>{
 let writes=0;
 const result=await workspaceOperation({command:true,perform:async()=>{writes++;},receipt:()=> 'Saved',refresh:async()=>{throw Error('offline');}});
 assert.equal(result.kind,'saved-refresh-failed');assert.equal(result.receipt,'Saved');assert.equal(writes,1);
 const refreshed=await workspaceOperation({perform:async()=>{},refresh:async()=>{}});
 assert.equal(refreshed.kind,'loaded');assert.equal(writes,1);
});
test('rejected and unconfirmed commands never refresh or claim success',async()=>{
 for(const unknown of [false,true]){
  const error=Object.assign(Error('failure'),unknown?{commandOutcome:'unknown'}:{});
  const result=await workspaceOperation({command:true,perform:async()=>{throw error;},receipt:()=> 'Saved',refresh:async()=>assert.fail('unexpected refresh')});
  assert.equal(result.kind,unknown?'unknown':'rejected');
 }
});
test('superseded operation cannot report a receipt or start another read',async()=>{
 let current=true;
 const result=await workspaceOperation({command:true,current:()=>current,perform:async()=>{current=false;},receipt:()=>assert.fail('stale receipt'),refresh:async()=>assert.fail('stale refresh')});
 assert.equal(result.kind,'superseded');
});

test('role reset clears old resource projections, route ids, drafts and errors before the next load',()=>{
 const state={alias:'same-user',role:'Faculty',generation:8,workspace:{actor:{name:'Private'}},documents:{projects:[{title:'Private record'}]},projectId:'old-project',reviewId:'old-review',offeringId:'old-offering',courseId:'old-course',proposalDraft:{description:'Private draft'},guideFinalCorrections:{marks:[42]},commandReceipt:'Old receipt',navigationPending:true,unknownFutureCache:{private:true}};
 resetWorkspaceScope(state,'same-user','Coordinator','courses');
 assert.equal(state.generation,9);assert.equal(state.role,'Coordinator');assert.equal(state.view,'courses');
 for(const key of ['workspace','projectId','reviewId','offeringId','courseId','proposalDraft'])assert.equal(state[key],null,key);
 assert.equal(state.documents,undefined);assert.equal(state.guideFinalCorrections,undefined);assert.equal(state.unknownFutureCache,undefined);assert.equal(state.commandReceipt,'');assert.equal(state.navigationPending,false);
 assert.doesNotMatch(JSON.stringify(state),/Private|old-project|old-review|old-course/);
});

test('student metadata survives unrelated route changes but expires and never crosses scope',()=>{
 const context={alias:'student-a',role:'Student',generation:3,actorId:'a',departmentId:'d'};
 const metadata=makeStudentMetadata(context,{enrollment:'ENROLLED'},[],1000);
 const state={...context,studentMetadata:metadata,profile:metadata.profile,offerings:metadata.offerings};
 Object.assign(state,{view:'results',profile:null,offerings:[],memberships:[],projects:[]});
 assert.equal(readStudentMetadata(state.studentMetadata,context,8999),metadata);
 assert.equal(readStudentMetadata(state.studentMetadata,context,9000),null);
 for(const [key,value] of Object.entries({alias:'student-b',role:'Faculty',generation:4,actorId:'b',departmentId:'other'})){
   assert.equal(readStudentMetadata(metadata,{...context,[key]:value},1001),null,key);
 }
 assert.equal(readStudentMetadata(null,context,1001),null);
 resetWorkspaceScope(state,'student-b','Student');
 assert.equal(state.studentMetadata,null);
});
