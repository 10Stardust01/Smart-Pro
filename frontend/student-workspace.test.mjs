import assert from 'node:assert/strict';
import test from 'node:test';
import {studentProjectSummary,projectLifecycle} from './proposal.js';
import {natural} from './workflow.js';

test('a document approval does not imply PRC approval',()=>{
 const project={case:{state:'APPROVED'},prc:{enabled:false}};
 assert.equal(studentProjectSummary(project).title,'Synopsis approved');
 assert.match(studentProjectSummary(project).detail,/separate project states/);
 assert.match(projectLifecycle(project,project,[],String,natural),/Not active for this offering/);
});

test('a newly submitted attempt supersedes an earlier rejected PRC outcome',()=>{
 const project={case:{state:'AWAITING_REVIEW',attempts:[{state:'DECIDED'},{state:'SUBMITTED'}]},prc:{enabled:true,approved:false,latestDecision:'REJECT'}};
 assert.equal(studentProjectSummary(project).title,'Awaiting PRC review');
});

test('rejection and modification have distinct next steps and retain history',()=>{
 assert.equal(studentProjectSummary({prc:{enabled:true,approved:false,latestDecision:'REJECT'}}).title,'Fresh synopsis required');
 const modified=studentProjectSummary({prc:{enabled:true,approved:false,latestDecision:'REQUEST_MODIFICATION'}});
 assert.equal(modified.title,'Changes requested');
 assert.match(modified.detail,/submission window/);
});

test('a saved PDF remains unsubmitted; attempted versions are not treated as saved drafts',()=>{
 const project={case:{versions:[{id:'old'},{id:'new'}],attempts:[{versionId:'old',state:'DECIDED'}]}};
 assert.equal(studentProjectSummary(project).title,'PDF saved · not submitted');
 assert.notEqual(studentProjectSummary({case:{versions:[{id:'old'}],attempts:project.case.attempts}}).title,'PDF saved · not submitted');
});

test('closed and unopened windows do not promise immediate submission',()=>{
 const closed=studentProjectSummary({requirement:{opensAt:'2020-01-01',closesAt:'2020-02-01'}});
 assert.match(closed.detail,/window is closed/);
 const future=studentProjectSummary({requirement:{opensAt:'2099-01-01',closesAt:'2100-01-01'}});
 assert.match(future.detail,/has not opened/);
});

test('overall publication takes precedence over historical review and closes the next-step loop',()=>{
 assert.equal(studentProjectSummary({overallFinalPublished:true,case:{state:'AWAITING_REVIEW'}}).title,'Overall result published');
});

test('only explicit PRC evidence yields a PRC-approved summary',()=>{
 assert.equal(studentProjectSummary({prc:{enabled:true,approved:true},guide:null}).title,'PRC approved');
 assert.equal(studentProjectSummary({prc:{enabled:true,approved:false},guide:{name:'Guide'}}).title,'PRC approval required');
 assert.equal(studentProjectSummary(undefined).title,'Project details unavailable');
});
