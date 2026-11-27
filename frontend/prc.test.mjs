import assert from 'node:assert/strict';
import {test} from 'node:test';
import {prcStatus,prcOffering} from './prc.js';
import {guideForm} from './coordination.js';
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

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
