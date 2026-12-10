import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluationQueue,finalRevisionPanel,submissionAttention,coordinatorPeopleRegister,academicPeriod} from './course-management.js';
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const course={id:'o',responsibilities:['EVALUATORS']};
const stage={name:'Review 1',key:'s',mode:'TEAM',policyVersion:2,evaluators:[],finalized:0,quorum:1};
const project={id:'p',title:'Alpha',team:'A',guide:'Faculty A',stages:[stage],overallBlocker:'Awaiting marks'};
const state={courseEvaluationQueue:{page:1,pageSize:20,total:1,projects:[project]},courses:{faculty:[]}};
test('coordinator queue retains stage and evidence actions with clear status',()=>{
 const html=evaluationQueue(course,state,esc,String,String);
 assert.match(html,/Awaiting marks/);assert.match(html,/0 of 1 published/);
 assert.match(html,/data-form="course-stage"/);assert.match(html,/data-action="course-project-evidence"/);
 assert.doesNotMatch(html,/Publish overall result/);
});
test('queue distinguishes unavailable and empty results',()=>{
 assert.match(evaluationQueue(course,{courseEvaluationError:'offline'},esc,String,String),/Evaluation queue unavailable/);
 assert.match(evaluationQueue(course,{courseEvaluationQueue:{projects:[],total:0}},esc,String,String),/No projects match/);
});

test('overall correction displays exact release and change with no default consequential decision',()=>{
 const item={id:'r',project_id:'p',expected_version:1,student_name:'Student A',display_name:'Guide',reason:'Transcription',approved:null,snapshot:{type:'DIRECT_AUTHORIZED_OVERALL_CORRECTION',changes:[{studentId:'s',from:76,to:78}]}};
 const ctx={role:'Coordinator',courseDetail:{},finalRevisionListing:{requests:[item],page:1,pageSize:25,total:1}};
 const html=finalRevisionPanel({id:'o',responsibilities:['CORRECTIONS']},[project],ctx,esc);
 assert.match(html,/RELEASE v1/);assert.match(html,/Student A/);assert.match(html,/<td>76<\/td><td>78<\/td>/);assert.match(html,/required><option value="">Choose a decision/);
 assert.match(html,/same person/);assert.match(html,/Retained as released/);
 assert.doesNotMatch(finalRevisionPanel({id:'o',responsibilities:['CORRECTIONS']},[project],{...ctx,role:'HOD'},esc),/data-form="final-revision-authorization"/);
});

test('offering overview never reports up to date for unavailable counts or pending revisions',()=>{
 assert.match(submissionAttention(undefined,undefined),/Status unavailable/);
 assert.match(submissionAttention(0,2),/2 pending/);
 assert.match(submissionAttention(0,0),/Up to date/);
});

test('people register pins project and review context and does not invent schedules',()=>{
 const html=coordinatorPeopleRegister([{id:'p',title:'<Campus>',guide:{name:'Guide A'},team:'Team 1'}],[{id:'r',projectId:'p',label:'Review A',round:2,scheduledAt:'2026-12-15'},{id:'foreign',projectId:'other',label:'Other'}],'assignments',esc,String);
 assert.match(html,/&lt;Campus>/);
 assert.match(html,/Guide A/);
 assert.match(html,/data-review="r" data-project="p"/);
 assert.match(html,/Planned 2026-12-15/);
 assert.doesNotMatch(html,/data-review="foreign"/);
 assert.match(coordinatorPeopleRegister([{id:'p',title:'Project'}],[],'assignments',esc,String),/No assessment in the current workspace/);
 assert.doesNotMatch(coordinatorPeopleRegister([{id:'p',title:'Project'}],[],'submissions',esc,String),/data-action="open-review"/);
});
test('academic period display normalizes fixture codes, not arbitrary record content',()=>{
 assert.equal(academicPeriod('SYNTHETIC-SEM-5'),'Semester 5');
 assert.equal(academicPeriod('DEMO-2026'),'Academic cycle 2026');
 assert.equal(academicPeriod('DEMO-2026-27'),'DEMO-2026-27');
 assert.equal(academicPeriod('Semester 3'),'Semester 3');
});
