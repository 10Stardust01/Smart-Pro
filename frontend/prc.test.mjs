import {documentReviewComment} from './document-requirements.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prcStatus,prcOffering,prcEvidence,prcCurrentLabel,ordinarySynopsisFeedback,prcDecisionRecorder,recorderInbox,committeePanel,guideChoices,guidePager,guideApproaches} from './prc.js';
import {guideForm} from './coordination.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

test('Committee members get exact evidence and only the recorder gets a decision form',()=>{
 const row={title:'A & B',attempt:2,files:[{id:'version-two',version:2}],canRecord:false};
 const render=()=>recorderInbox({committeeInbox:[row]},escape);
 assert.match(render(),/A &amp; B/);
 assert.match(render(),/data-id="version-two"/);
 assert.doesNotMatch(render(),/committee-record/);
 row.canRecord=true;
 assert.match(render(),/committee-record/);
});
test('Coordinator controls carry membership and recorder versions',()=>{
 const html=committeePanel({courseId:'course',courses:{faculty:[]},prcMembers:[
  {id:'term-a',facultyId:'a',name:'First',term:'current'},{id:'term-b',facultyId:'b',name:'Second'}]},escape);
 assert.match(html,/data-member="term-b" data-faculty="b" data-term="current"/);
 assert.match(html,/Designate recorder/);
});
test('Guide choice pagination permits returning from an empty final page',()=>{
 assert.equal(guideChoices({prc:{guideChoices:[]}},escape),'');
 assert.match(guideChoices({prc:{guidePage:2,guideChoices:[]}},escape),/guide-options-prev/);
 assert.match(guidePager(1,25,'guide-inbox'),/guide-inbox-next/);
});

test('Inactive PRC does not change ordinary project instructions',()=>{
 assert.equal(prcStatus({enabled:false},escape),'');
});
test('Rejection and modifications give distinct instructions and retain history',()=>{
 const history=[{attemptNo:1,decision:'REJECT',comment:'New subject <needed>'}];
 assert.match(prcStatus({enabled:true,latestDecision:'REJECT',history},escape),/fresh synopsis/);
 const html=prcStatus({enabled:true,latestDecision:'REQUEST_MODIFICATION',history},escape);
 assert.match(html,/Revise and resubmit/);
 assert.match(html,/New subject &lt;needed&gt;/);
 assert.match(html,/Submission 1/);
});
test('Fresh pending attempt does not show historical rejection as current',()=>{
 const html=prcStatus({enabled:true,approved:false,latestDecision:null,synopsisState:'AWAITING_REVIEW',history:[]},escape);
 assert.match(html,/awaiting PRC review/);assert.doesNotMatch(html,/rejected|may proceed/);
});
test('Current approval explains Guide eligibility',()=>{
 assert.match(prcStatus({enabled:true,approved:true},escape),/Guide allocation may proceed/);
});
test('Coordinator progress offers evidence and pagination without unapproved commands',()=>{
 const html=prcOffering({prcOverview:{enabled:true,page:2,pageSize:25,total:51,projects:[{id:'p',title:'<script>',status:{enabled:true}}]}},escape);
 assert.match(html,/Page 2 of 3/);assert.match(html,/data-page="1"/);assert.match(html,/data-page="3"/);
 assert.match(html,/&lt;script&gt;/);assert.match(html,/Open project evidence/);
 assert.doesNotMatch(html,/<form|Assign PRC|Record official|Enable PRC/);
});
test('Unavailable service shows an escaped error',()=>{
 assert.match(prcOffering({prcError:'Unavailable <now>'},escape),/Unavailable &lt;now&gt;/);
});
test('Guide allocation controls wait for PRC approval and preserve ordinary offerings',()=>{
 const state={workspace:{access:{admin:true},faculty:[]},setup:{coordination:{canGuide:true}}};
 const blocked=guideForm({id:'p',prc:{enabled:true,approved:false}},state,escape);
 assert.match(blocked,/awaits PRC approval/);assert.doesNotMatch(blocked,/<form/);
 assert.match(guideForm({id:'p',prc:{enabled:true,approved:true}},state,escape),/data-form="guide"/);
 assert.match(guideForm({id:'p'},state,escape),/data-form="guide"/);
});

test('Guide receipts remain available after eligibility changes',()=>{
 const prc={guideChoices:[],guideHistory:[{name:'Guide <A>',status:'Accepted',decidedAt:'2026-12-07T12:00:00Z'}]};
 assert.match(guideChoices({prc},escape),/Guide &lt;A&gt;.*Accepted/);
 assert.doesNotMatch(guideChoices({prc},escape),/guide-approach/);
 const inbox=guideApproaches([{id:'r',projectId:'p',title:'Thesis',blocker:'Active load changed'}],escape);
 assert.match(inbox,/Active load changed/);
 assert.match(inbox,/value="ACCEPT" disabled/);
 assert.match(inbox,/value="DECLINE">Decline/);
});

test('Report section findings stay attached to the authorized feedback, with optional revision extent',()=>{
 const form={querySelectorAll:()=>[{querySelector:key=>({value:key.includes('sectionName')?'Methods':'Supply the sampling dates'})}]};
 const values={decision:'REQUEST_CHANGES',comment:'Revise the evidence.',correctionExtent:'Minor'};
 assert.equal(documentReviewComment(form,values),'Revise the evidence.\nRequested revisions: Minor\nMethods — Supply the sampling dates');
 assert.doesNotMatch(documentReviewComment(form,{...values,decision:'APPROVE'}),/Requested revisions/);
 assert.throws(()=>documentReviewComment(form,{...values,comment:'x'.repeat(4000)}),/4,000/);
});

test('PRC queue is a comparable table without per-row historical decision clutter',()=>{
 const state={prcOverview:{enabled:true,page:1,pageSize:25,total:1,projects:[{id:'p',title:'Project',status:{enabled:true,synopsisState:'AWAITING_REVIEW',history:[{attemptNo:1,decision:'REJECT',comment:'Old decision'}]}}]}};
 const html=prcOffering(state,escape);
 assert.match(html,/<table/);assert.match(html,/Awaiting decision/);assert.doesNotMatch(html,/Old decision|Fresh synopsis required|<form/);
});
test('PRC evidence pins old decision to its exact earlier attempt and never exposes edit forms',()=>{
 const state={courseProjectId:'p',documents:{projects:[{id:'p',title:'Example',prc:{enabled:true,synopsisState:'AWAITING_REVIEW',history:[{attemptNo:1,decision:'REQUEST_MODIFICATION',comment:'Earlier feedback'}]},case:{versions:[{id:'v1',version:1,bytes:10},{id:'v2',version:2,bytes:20}],attempts:[{number:1,versionId:'v1',state:'DECIDED'},{number:2,versionId:'v2',state:'SUBMITTED'}]}}]}};
 const html=prcEvidence(state,escape,String);
 assert.match(html,/Awaiting decision/);assert.match(html,/Attempt 2 · Current/);
 assert.match(html,/Attempt 1 · Earlier/);assert.match(html,/data-id="v1"/);assert.match(html,/data-id="v2"/);
 assert.ok(html.indexOf('Earlier feedback')>html.indexOf('Attempt 1 · Earlier'));
 assert.doesNotMatch(html,/<form|data-form="guide"|committee-record/);
});
test('missing or inactive gate is not interpreted as approval',()=>{
 assert.equal(prcCurrentLabel(null),'PRC status unavailable');
 assert.equal(prcCurrentLabel({enabled:false,approved:true}),'PRC status unavailable');
});

test('eligible third team request describes checked capacity without inventing assignment origins',()=>{
 const html=guideApproaches([{id:'r',projectId:'p',title:'Thesis',blocker:null}],escape);
 assert.match(html,/Other active teams/);assert.match(html,/3 active teams/);assert.match(html,/No additional Coordinator approval/);
 const blocked=guideApproaches([{id:'r',projectId:'p',title:'Thesis',blocker:'Capacity changed'}],escape);
 assert.doesNotMatch(blocked,/3 active teams/);assert.match(blocked,/value="ACCEPT" disabled/);
});

test('enhanced queue displays exact current evidence, global filters and matched count',()=>{
 const html=prcOffering({prcOverview:{enhanced:true,enabled:true,page:1,pageSize:25,total:1,offeringTotal:101,query:'water',filter:'awaiting',sort:'title',projects:[{id:'p',title:'Water quality',team:'Group A',projectCode:'P01',currentAttempt:2,currentVersion:3,activityAt:'2026-12-08T00:00:00Z',status:{enabled:true,synopsisState:'AWAITING_REVIEW'}}]}},escape,String);
 assert.match(html,/1 of 101 projects/);assert.match(html,/Attempt 2 · v3/);assert.match(html,/Group A<span class="prc-project-code" title="P01" aria-label="Project code: P01">P01<\/span>/);assert.match(html,/data-form="prc-filters"/);assert.match(html,/value="awaiting" selected/);assert.match(html,/value="title" selected/);assert.doesNotMatch(html,/data-form="committee-record"/);
});
test('enhanced queue differentiates filtered empty results from no records',()=>{
 const data={enhanced:true,enabled:true,page:1,pageSize:25,total:0,offeringTotal:101,projects:[]};
 assert.match(prcOffering({prcOverview:data},escape),/No projects match these filters/);
 assert.match(prcOffering({prcOverview:{...data,offeringTotal:0}},escape),/No projects in this offering/);
});

test('PRC project title opens only its exact scoped record, with honest next actor',()=>{
 const data={enhanced:true,enabled:true,page:1,pageSize:25,total:3,offeringTotal:3,projects:[
  {id:'p1',title:'Modify this project',status:{enabled:true,latestDecision:'REQUEST_MODIFICATION'}},
  {id:'p2',title:'Current attempt',status:{enabled:true,synopsisState:'AWAITING_REVIEW',latestDecision:'REQUEST_MODIFICATION'}},
  {id:'p3',title:'Approved project',status:{enabled:true,approved:true}}]};
 const html=prcOffering({prcOverview:data},escape,String);
 assert.equal((html.match(/data-action="course-project-evidence"/g)||[]).length,3);
 assert.match(html,/data-project="p1" aria-label="Open project evidence: Modify this project"/);
 assert.match(html,/<td data-label="Next actor">Student team<\/td>/);
 assert.match(html,/<td data-label="Next actor">PRC<\/td>/);
 assert.match(html,/<td data-label="Next actor">—<\/td>/);
});

test('PRC register separates full project code from its team label',()=>{
 const html=prcOffering({prcOverview:{enhanced:true,enabled:true,page:1,pageSize:25,total:1,offeringTotal:1,projects:[{id:'p',title:'Water quality',team:'Group A',projectCode:'PROJECT-01234567890123456789',status:{enabled:true}}]}},escape,String);
 assert.match(html,/class="prc-project-code" title="PROJECT-01234567890123456789"/);
 assert.match(html,/data-project="p"/);
});

test('Only an exact server-identified approval mirror is hidden and recorder is historically attributed',()=>{
 const d={decision:'APPROVE',comment:'Same remark',recorderName:'Anika <Rao>',recorderRole:'DESIGNATED_PRC_RECORDER',mirroredFeedbackAt:'2026-12-11T06:49:00.09+00:00'};
 const mirror={by:d.recorderName,comment:d.comment,decision:'APPROVE',at:d.mirroredFeedbackAt};
 const independent={...mirror,at:'2026-12-11T06:48:00+00:00'};
 assert.deepEqual(ordinarySynopsisFeedback({feedback:[mirror,independent]},d),[independent]);
 assert.deepEqual(ordinarySynopsisFeedback({feedback:[mirror,mirror]},d),[mirror,mirror]);
 assert.deepEqual(ordinarySynopsisFeedback({feedback:[mirror]},{...d,mirroredFeedbackAt:null}),[mirror]);
 assert.match(prcDecisionRecorder(d,escape),/Anika &lt;Rao&gt;.*Faculty · Designated PRC recorder/);
 assert.doesNotMatch(prcDecisionRecorder({...d,recorderRole:null},escape),/Designated/);
 assert.match(prcStatus({enabled:true,approved:true,history:[{...d,attemptNo:1}]},escape),/Submission 1 · Approved/);
});
