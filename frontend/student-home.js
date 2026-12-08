import {projectLifecycle,studentProjectSummary} from './proposal.js';
import {natural} from './workflow.js';

// Rendering only. The selected offering, project access and academic states
// are provided by the existing scoped API; no academic decisions occur here.
export function studentHome(state,{esc,heading,selectedOffering,studentOfferingContext,displayDate}){
 const w=state.workspace,offering=state.offerings.find(o=>o.id===selectedOffering());
 const current=state.projects[0], submission=state.documents?.projects.find(p=>p.id===current?.id);
 const reviews=w.reviews.filter(r=>state.projects.some(p=>p.id===r.projectId));
 const team=state.memberships[0],attempt=submission?.case?.attempts?.at(-1);
 const version=submission?.case?.versions?.find(v=>v.id===attempt?.versionId);
 const summary=!w.enrolled?{title:'Confirm your enrollment',detail:'Confirm your approved department record before accessing an offering.'}:
  !offering?{title:'No eligible offering yet',detail:'Your department has not published an offering for your enrollment.'}:
  !current?{title:team?'Register your project':'Find your team',detail:team?'Your team is ready. Register your project under this offering.':'Create or join a team before registering your project.'}:
  studentProjectSummary(submission);
 const action=!w.enrolled||!offering?'<button class="primary" data-go="enrollment">View enrollment</button>':
  current?`<button class="primary" data-action="open-project" data-project="${esc(current.id)}">Open project</button>`:
  `<button class="primary" data-go="${team?'projects':'teams'}">${team?'Register a project':'Find a team'}</button>`;
 const status=current?`<div class="student-home-status"><h3>Academic progress</h3>${projectLifecycle(current,submission,reviews.filter(r=>r.projectId===current.id),esc,natural)}</div>`:'';
 const otherProjects=state.projects.slice(1);
 return heading('STUDENT WORKSPACE','My academic journey')+studentOfferingContext()+
  `<div class="student-home-grid"><section class="panel student-home-project" aria-labelledby="student-next-title">
    <div class="student-home-next"><div><span class="section-kicker">YOUR NEXT STEP</span><h2 id="student-next-title">${esc(summary.title)}</h2>
    ${current?`<p class="student-home-project-name">${esc(current.title)}</p>`:''}<p>${esc(summary.detail)}</p>
    ${attempt?`<p class="hint">${version?`Synopsis version ${esc(version.version)} · `:''}Attempt ${esc(attempt.number)} · ${esc(displayDate(attempt.submittedAt))}</p>`:''}
    ${state.documentError?`<p class="error" role="alert">Project details could not be loaded. ${esc(state.documentError)}</p>`:''}
    </div><div class="actions">${action}${current?'<button class="quiet" data-go="documents">All my projects</button>':''}</div></div>
    ${status}
    ${otherProjects.length?`<div class="student-home-other"><h3>Other projects in this offering</h3>${otherProjects.map(p=>`<div class="student-home-link"><span>${esc(p.title)}</span><button class="quiet" data-action="open-project" data-project="${esc(p.id)}" aria-label="Open project: ${esc(p.title)}">Open →</button></div>`).join('')}</div>`:''}
  </section><aside class="panel student-home-context" aria-label="Your academic context">
    <div><span class="section-kicker">TEAM</span><h2>${team?esc(team.teamName):'No current team'}</h2><p class="muted">${team?'Active membership in this offering.':offering?'Join or create a team to get started.':'Select an eligible offering.'}</p><button class="secondary" data-go="teams">View team</button></div>
    <div><span class="section-kicker">ACADEMIC RECORDS</span><h2>Results and history</h2><p class="muted">${reviews.length} assigned or historical review${reviews.length===1?'':'s'} in this offering.</p><div class="student-home-record-links"><button class="quiet" data-go="results">View results →</button><button class="quiet" data-go="history">Project history →</button></div></div>
  </aside></div>`;
}
