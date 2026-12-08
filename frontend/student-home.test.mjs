import test from 'node:test';
import assert from 'node:assert/strict';
import {studentHome} from './student-home.js';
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
