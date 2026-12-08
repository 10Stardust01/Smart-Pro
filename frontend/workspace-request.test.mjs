import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceFetch} from './workspace-request.js';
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
