import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluationQueue} from './course-management.js';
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
