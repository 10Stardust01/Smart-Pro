import assert from 'node:assert/strict';
import test from 'node:test';
import {studentProjectSummary,projectLifecycle,proposalForm} from './proposal.js';
import {natural} from './workflow.js';
import {studentRecordLead,synopsisVersionReview,studentOverallReceipt,studentAttemptHistory,studentSubmissionActions} from './documents.js';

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

test('student record places the current modification above academic progression',()=>{
 const project={id:'p',title:'Test',team:'Team',case:{state:'CHANGES_REQUESTED',attempts:[{number:1,versionId:'v1',state:'CHANGES_REQUESTED'}],versions:[{id:'v1',version:1}]},prc:{enabled:true,latestDecision:'REQUEST_MODIFICATION',history:[{attemptNo:1,decision:'REQUEST_MODIFICATION',comment:'Clarify sampling'}]}};
 const state={workspace:{reviews:[],department:{name:'CSE'}}};
 const html=studentRecordLead(project,state,String,String,true);
 assert.match(html,/Revise your synopsis/);assert.match(html,/Clarify sampling/);
 assert.ok(html.indexOf('Clarify sampling')<html.indexOf('Project progression'));
 assert.match(html,/data-action="focus-synopsis"/);
 project.case.attempts.push({number:2,state:'SUBMITTED'});
 project.case.state='AWAITING_REVIEW';project.prc.latestDecision=null;
 const current=studentRecordLead(project,state,String,String,false);
 assert.match(current,/Awaiting PRC decision on attempt 2/);
 assert.doesNotMatch(current,/Clarify sampling|Revise your synopsis|data-action="focus-synopsis"/);
});
test('synopsis review names exact version, preceding attempt and command revision',()=>{
 const project={id:'p',case:{version:4,state:'CHANGES_REQUESTED',attempts:[{number:1,versionId:'v1'}],versions:[{id:'v1',version:1}]},prc:{latestDecision:'REJECT'}};
 const html=synopsisVersionReview(project,{id:'v2',version:2,bytes:430080,createdAt:'today'},String,String);
 assert.match(html,/Check your fresh synopsis/);assert.match(html,/Attempt 1 · Synopsis v1/);
 assert.match(html,/PDF · 420 KB/);assert.match(html,/data-id="v2" data-version="4"/);
 assert.match(html,/Pending after submission/);
});

test('student overall receipt renders current and earlier personal marks only',()=>{
 const project={overallResults:[{version:1,createdAt:'first',results:{self:76,other:99}},{version:2,createdAt:'second',results:{self:78,other:98}}]};
 const html=studentOverallReceipt(project,'self',String,String);
 assert.match(html,/CURRENT OVERALL RELEASE · v2/);assert.match(html,/Your previous overall mark was 76/);assert.match(html,/Overall v1 · Earlier/);assert.doesNotMatch(html,/99|98/);
 assert.match(studentOverallReceipt(project,'absent',String,String),/No mark in this release/);
});

test('student history binds feedback to the exact historical attempt and version',()=>{
 const project={case:{versions:[{id:'v1',version:1},{id:'v2',version:2}],attempts:[{number:1,versionId:'v1',state:'CHANGES_REQUESTED'},{number:2,versionId:'v2',state:'SUBMITTED'}]},prc:{history:[{attemptNo:1,decision:'REQUEST_MODIFICATION',comment:'Clarify sampling'}]}};
 const html=studentAttemptHistory(project,String,String);
 assert.match(html,/Attempt 2 · Current/);assert.match(html,/Attempt 1 · Earlier/);assert.match(html,/data-id="v1"/);assert.match(html,/data-id="v2"/);assert.ok(html.indexOf('Clarify sampling')>html.indexOf('Attempt 1 · Earlier'));
});

test('next-action area puts unsubmitted evidence before upload and excludes sealed versions',()=>{
 const project={id:'p',case:{version:3,versions:[{id:'v1',version:1,bytes:1024},{id:'v2',version:2,bytes:2048}],attempts:[{number:1,versionId:'v1'}]},prc:{latestDecision:'REQUEST_MODIFICATION'}};
 const html=studentSubmissionActions(project,String,String);
 assert.match(html,/Review saved synopsis/);assert.match(html,/Preview selected PDF/);assert.match(html,/data-id="v2" data-version="3"/);assert.doesNotMatch(html,/data-id="v1"/);assert.ok(html.indexOf('Submit v2 for review')<html.indexOf('Upload another version'));
});

test('stage publication is not overall publication, and missing evidence is not a negative finding',()=>{
 const reviews=[{label:'Review 1',state:'PUBLISHED'}];
 assert.match(projectLifecycle({}, {}, reviews,String,natural),/Stage results available · overall not published/);
 assert.match(projectLifecycle({}, {overallFinalPublished:true},[],String,natural),/Overall result published · history available/);
 assert.match(projectLifecycle({},null,reviews,String,natural),/Open project for overall status/);
});
test('published overall result takes precedence over old modification or pending attempt in the record lead',()=>{
 const project={id:'p',overallFinalPublished:true,case:{state:'CHANGES_REQUESTED',attempts:[{number:1,state:'CHANGES_REQUESTED'}]},prc:{enabled:true,history:[{attemptNo:1,decision:'REQUEST_MODIFICATION',comment:'Old note'}]}};
 const state={workspace:{reviews:[],actor:{id:'s'}}};
 const html=studentRecordLead(project,state,String,String,false);
 assert.match(html,/<h2>Overall result published<\/h2>/);assert.doesNotMatch(html,/Revise your synopsis|student-current-decision/);
});

test('configured report reviewer sees exact current evidence before one authorized review form',async()=>{
 const {configuredRequirementCards}=await import('./document-requirements.js');
 const requirement={key:'FINAL_REPORT',name:'Final report',required:true,opensAt:'2026-01-01',closesAt:'2027-01-01',maxBytes:2097152,canReview:true,allowChanges:true,allowApproval:false,case:{state:'AWAITING_REVIEW',version:7,versions:[{id:'old-pdf',version:1,createdAt:'date',uploadedBy:'Student'},{id:'current-pdf',version:2,createdAt:'date',uploadedBy:'Student'}],attempts:[{id:'old-attempt',number:1,versionId:'old-pdf',state:'DECIDED',submittedAt:'date',feedback:[]},{id:'current-attempt',number:2,versionId:'current-pdf',state:'SUBMITTED',submittedAt:'date',feedback:[]}]}};
 const project={id:'p',canSubmit:false,requirements:[requirement]};
 const html=configuredRequirementCards(project,String,String);
 assert.match(html,/Final report · Attempt 2 · Version 2/);
 assert.match(html,/data-id="current-pdf">Open submitted PDF/);
 assert.match(html,/data-attempt="current-attempt" data-version="7"/);
 assert.equal((html.match(/data-form="review-synopsis"/g)||[]).length,1);
 assert.ok(html.indexOf('Open submitted PDF')<html.indexOf('Save review'));
 assert.ok(html.indexOf('Save review')<html.indexOf('Feedback and submission history'));
 assert.doesNotMatch(html,/data-id="old-pdf">Open submitted PDF|data-attempt="old-attempt"|Approve document/);
 requirement.canReview=false;
 assert.doesNotMatch(configuredRequirementCards(project,String,String),/data-form="review-synopsis"/);
});

test('waiting student record presents one current decision heading and exact evidence link',()=>{
 const project={id:'p',case:{state:'AWAITING_REVIEW',attempts:[{number:2,versionId:'v2',state:'SUBMITTED'}],versions:[{id:'v2',version:2}]},prc:{enabled:true,approved:false}};
 const html=studentRecordLead(project,{workspace:{reviews:[]}},String,String,false);
 assert.match(html,/Awaiting PRC decision on attempt 2/);
 assert.doesNotMatch(html,/record-facts-heading[^]*?<span class="badge/);
 assert.match(html,/data-action="preview-document" data-id="v2">Open PDF/);
 assert.match(html,/After PRC approval/);
});

test('Existing offering project replaces registration form while preserving offering selection',()=>{
 const s={offerings:[{id:'o1',label:'Mini'},{id:'o2',label:'Major'}],memberships:[{teamId:'t1',teamName:'Team A'}],projects:[{id:'p1',offeringId:'o1',teamId:'t1',title:'Current project'},{id:'p2',offeringId:'o2',teamId:'t2',title:'Other project'}],proposalConfig:{submissionState:'OPEN',requiresSynopsis:true}};
 const render=()=>proposalForm(s,String,()=> 'o1',o=>o.label);
 assert.match(render(),/Project already registered/);assert.match(render(),/data-project="p1"/);
 assert.match(render(),/offeringChoice/);assert.doesNotMatch(render(),/prepare-proposal|Other project/);
 s.projects=[s.projects[1]];
 assert.match(render(),/prepare-proposal/);assert.match(render(),/Automatically selected/);
});

test('Student PRC decision has attribution and does not repeat its mirrored document approval',()=>{
 const d={attemptNo:1,decision:'APPROVE',comment:'Committee remark',recorderName:'Anika Rao',recorderRole:'DESIGNATED_PRC_RECORDER',mirroredFeedbackAt:'stamp'};
 const project={case:{attempts:[{number:1,state:'APPROVED',versionId:'v1',feedback:[{by:'Anika Rao',decision:'APPROVE',comment:'Committee remark',at:'stamp'},{by:'Other reviewer',decision:'COMMENT',comment:'Independent feedback',at:'other'}]}],versions:[{id:'v1',version:1}]},prc:{history:[d]}};
 const html=studentAttemptHistory(project,String,String);
 assert.equal((html.match(/Committee remark/g)||[]).length,1);
 assert.match(html,/Recorded by <strong>Anika Rao<\/strong> · Faculty · Designated PRC recorder/);
 assert.match(html,/Faculty reviewer · Other reviewer/);assert.match(html,/Independent feedback/);assert.doesNotMatch(html,/Anika Rao · Approve/);
});


test('registration heading reflects the selected offering and existing team project', async()=>{
 const {proposalPageCopy}=await import('./proposal.js');
 const state={offerings:[{id:'a'},{id:'b'}],memberships:[{teamId:'t'}],projects:[{offeringId:'a',teamId:'t'}]};
 assert.equal(proposalPageCopy(state,()=> 'a').title,'Your registered project');
 assert.equal(proposalPageCopy(state,()=> 'b').title,'Register a project');
});
