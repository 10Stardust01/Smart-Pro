import test from 'node:test';
import assert from 'node:assert/strict';
import {studentHome,studentProjectList} from './student-home.js';
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const helpers={esc,heading:(_a,b)=>b,selectedOffering:()=> 'o',studentOfferingContext:()=>'',displayDate:()=> 'date'};
const base=()=>({workspace:{enrolled:true,reviews:[]},offerings:[{id:'o'}],memberships:[],projects:[],documents:null});
test('student home guides an enrolled student without team to team selection',()=>{
 const html=studentHome(base(),helpers);
 assert.match(html,/Find your team/);assert.match(html,/data-go="teams"/);
 assert.doesNotMatch(html,/Academic progress/);
});
test('student home offers registration for a team without a project',()=>{
 const state=base();state.memberships=[{teamName:'Team A'}];
 assert.match(studentHome(state,helpers),/Register your project/);
});
test('project details unavailable is not represented as an academic decision',()=>{
 const state=base();state.projects=[{id:'p',title:'<script>'}];state.documentError='Network failure';
 const html=studentHome(state,helpers);assert.match(html,/Project details unavailable/);
 assert.match(html,/Network failure/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
});
test('other projects remain individually reachable',()=>{
 const state=base();state.projects=[{id:'p',title:'Primary'},{id:'q',title:'Second'}];
 const html=studentHome(state,helpers);assert.match(html,/data-project="p"/);assert.match(html,/data-project="q"/);
});

test('project library preserves registration and history with multiple projects',()=>{
 const state={...base(),workListing:{total:2,page:1,pageSize:20,projects:[{id:'p',title:'First',team:'A'},{id:'q',title:'Second',team:'B'}]}};
 const html=studentProjectList(state,{...helpers,displayOffering:o=>o.id});
 assert.match(html,/data-go="projects"/);assert.match(html,/data-go="history"/);
 assert.match(html,/data-project="p"/);assert.match(html,/data-project="q"/);
});
test('project library differentiates error, empty and filtered state',()=>{
 const h={...helpers,displayOffering:o=>o.id};
 assert.match(studentProjectList({...base(),documentError:'offline'},h),/Project records unavailable/);
 assert.doesNotMatch(studentProjectList({...base(),documentError:'offline'},h),/No projects to show yet/);
 assert.match(studentProjectList({...base(),workQuery:'query',workListing:{total:0,page:1,pageSize:20,projects:[]}},h),/No projects match these filters/);
});

test('project record prioritizes only current attempt feedback and revision',()=>{
 const state=base();
 state.projects=[{id:'p',title:'Campus water quality',teamId:'t'}];
 state.memberships=[{teamId:'t',teamName:'Team A'}];
 state.documents={projects:[{id:'p',case:{state:'CHANGES_REQUESTED',attempts:[{number:2,versionId:'v2',state:'CHANGES_REQUESTED'}],versions:[{id:'v2',version:2}]},prc:{enabled:true,approved:false,latestDecision:'REQUEST_MODIFICATION',currentDecision:{attemptNo:2,decision:'REQUEST_MODIFICATION',comment:'<New sampling instructions>',recordedAt:'2026-12-10'}}}]};
 const html=studentHome(state,helpers);
 assert.match(html,/<h1>Campus water quality<\/h1>/);
 assert.match(html,/Review feedback and revise/);
 assert.match(html,/&lt;New sampling instructions&gt;/);
 assert.match(html,/PRC · Attempt 2/);
 assert.match(html,/Latest submission/);
 assert.match(html,/View submission/);
 assert.match(html,/Submission history/);
 assert.doesNotMatch(html,/Recent evidence|Open evidence/);
 assert.ok(html.indexOf('Review feedback and revise')<html.indexOf('Latest submission'));
 state.documents.projects[0].prc.currentDecision.attemptNo=1;
 assert.doesNotMatch(studentHome(state,helpers),/New sampling instructions/);
 state.documents.projects[0].case.state='AWAITING_REVIEW';
 state.documents.projects[0].case.attempts[0].state='SUBMITTED';
 assert.doesNotMatch(studentHome(state,helpers),/Review feedback and revise|New sampling instructions/);
});


test('overview shows multiple offerings, next actions and bounded paging without project detail tabs',()=>{
 const state={...base(),profile:{department:{name:'CSE'},semester:'SEM-3'},homeOverview:{nextCursor:'next',cards:[{offering:{id:'a',label:'Project A'},membership:{teamName:'A team'},projects:[{id:'pa',title:'Water study',summary:{prc:{enabled:true,approved:true}}}]},{offering:{id:'b',label:'Project B'},membership:{teamName:'B team'},projects:[]},{offering:{id:'c',label:'Project C'},projects:[]}]}};
 const html=studentHome(state,helpers);
 assert.match(html,/My academic overview/);assert.match(html,/Project A/);assert.match(html,/Project B/);assert.match(html,/Project C/);
 assert.match(html,/PRC approved/);assert.match(html,/data-project="pa"/);assert.match(html,/data-offering="b" data-destination="projects"/);assert.match(html,/data-offering="c" data-destination="teams"/);assert.match(html,/More offerings/);assert.doesNotMatch(html,/record-tabs|record-feedback|The synopsis has been received|Team:|class="primary"/);assert.match(html,/home-project-link/);
});
