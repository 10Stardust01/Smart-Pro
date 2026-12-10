import {projectLifecycle,studentProjectSummary} from './proposal.js';
import {natural} from './workflow.js';

// Rendering only. The selected offering, project access and academic states
// are provided by the existing scoped API; no academic decisions occur here.
export function studentHome(state,{esc,heading,selectedOffering,studentOfferingContext,displayDate}){
 const w=state.workspace,offering=state.offerings.find(o=>o.id===selectedOffering());
 const selection=state.studentHomeSelection;
 const current=selection?state.projects.find(p=>p.id===state.homeProjectId):state.projects[0];
 const submission=state.documents?.projects.find(p=>p.id===current?.id);
 const reviews=w.reviews.filter(r=>state.projects.some(p=>p.id===r.projectId));
 const team=current?state.memberships.find(m=>m.teamId===current.teamId):state.memberships[0],attempt=submission?.case?.attempts?.at(-1);
 const version=submission?.case?.versions?.find(v=>v.id===attempt?.versionId);
 const summary=!w.enrolled?{title:'Confirm your enrollment',detail:'Confirm your approved department record before accessing an offering.'}:
  !offering?{title:'No eligible offering yet',detail:'Your department has not published an offering for your enrollment.'}:
  !current?{title:team?'Register your project':'Find your team',detail:team?'Your team is ready. Register your project under this offering.':'Create or join a team before registering your project.'}:
  studentProjectSummary(submission);
 const action=!w.enrolled||!offering?'<button class="primary" data-go="enrollment">View enrollment</button>':
  current?`<button class="primary" data-action="open-project" data-project="${esc(current.id)}">Open project</button>`:
  `<button class="primary" data-go="${team?'projects':'teams'}">${team?'Register a project':'Find a team'}</button>`;
 const status=current?`<div class="student-home-status"><h3>Academic progress</h3>${projectLifecycle(current,submission,reviews.filter(r=>r.projectId===current.id),esc,natural)}</div>`:'';
 const otherProjects=state.projects.filter(p=>p.id!==current?.id);
 const selectionNotice=selection?.offeringSelection==='unavailable'||selection?.projectSelection==='unavailable'
  ?'<p class="notice" role="status">The previous selection is no longer available. Showing the current authorized selection.</p>':'';
 const pageControls=selection&&(state.homeProjectCursor||selection.projectPage?.hasMore)?`<nav class="actions" aria-label="Home project pages">${state.homeProjectCursor?'<button class="secondary" data-action="home-project-first">First page</button>':''}${selection.projectPage?.hasMore?'<button class="secondary" data-action="home-project-next">More projects</button>':''}</nav>`:'';
 return heading('STUDENT WORKSPACE','My academic journey')+studentOfferingContext()+selectionNotice+
  `<div class="student-home-grid"><section class="panel student-home-project" aria-labelledby="student-next-title">
    <div class="student-home-next"><div><span class="section-kicker">YOUR NEXT STEP</span><h2 id="student-next-title">${esc(summary.title)}</h2>
    ${current?`<p class="student-home-project-name">${esc(current.title)}</p>`:''}<p>${esc(summary.detail)}</p>
    ${attempt?`<p class="hint">${version?`Synopsis version ${esc(version.version)} · `:''}Attempt ${esc(attempt.number)} · ${esc(displayDate(attempt.submittedAt))}</p>`:''}
    ${state.documentError?`<p class="error" role="alert">Project details could not be loaded. ${esc(state.documentError)}</p>`:''}
    </div><div class="actions">${action}${current?'<button class="quiet" data-go="documents">All my projects</button>':''}</div></div>
    ${status}
    ${otherProjects.length?`<div class="student-home-other"><h3>Other projects in this offering</h3>${otherProjects.map(p=>`<div class="student-home-link"><span>${esc(p.title)}</span><button class="quiet" data-action="open-project" data-project="${esc(p.id)}" aria-label="Open project: ${esc(p.title)}">Open →</button>${selection?`<button class="secondary" data-action="select-home-project" data-project="${esc(p.id)}" aria-label="Show on Home: ${esc(p.title)}">Show on Home</button>`:''}</div>`).join('')}</div>`:''}${pageControls}
  </section><aside class="panel student-home-context" aria-label="Your academic context">
    <div><span class="section-kicker">TEAM</span><h2>${team?esc(team.teamName):'No current team'}</h2><p class="muted">${team?'Active membership in this offering.':offering?'Join or create a team to get started.':'Select an eligible offering.'}</p><button class="secondary" data-go="teams">View team</button></div>
    <div><span class="section-kicker">ACADEMIC RECORDS</span><h2>Results and history</h2><p class="muted">${reviews.length} assigned or historical review${reviews.length===1?'':'s'} for the listed projects.</p><div class="student-home-record-links"><button class="quiet" data-go="results">View results →</button><button class="quiet" data-go="history">Project history →</button></div></div>
  </aside></div>`;
}

/** Student project listing owns only presentation of its authorized read model. */
export function studentProjectList(state,{esc,heading,displayOffering}){
 const result=state.workListing, query=state.workQuery||'',filter=state.workOffering||'';
 const options=state.offerings.map(o=>`<option value="${esc(o.id)}" ${o.id===filter?'selected':''}>${esc(displayOffering(o))}</option>`).join('');
 const unavailableOption=filter&&!state.offerings.some(o=>o.id===filter)?'<option value="'+esc(filter)+'" selected>Previously selected offering</option>':'';
 const first=result?(result.page-1)*result.pageSize:0;
 const filtered=Boolean(query||filter);
 const toolbar=`<div class="project-work-toolbar"><form data-form="work-search" class="project-work-filters"><label>Search projects<input type="search" name="q" maxlength="120" value="${esc(query)}" placeholder="Project title or team"></label><label>Academic offering<select name="offering"><option value="">All eligible offerings</option>${options}${unavailableOption}</select></label><button class="secondary">Apply filters</button></form>${state.workOfferingError?'<p class="hint" role="status">Offering choices are temporarily unavailable. Your project records remain available.</p>':''}</div>`;
 const rows=result?.projects.map(project=>`<article class="project-work-row"><div class="project-work-name"><h3>${esc(project.title)}</h3><p class="muted">${esc(project.team||'Team not available')}</p></div><div class="project-work-meta"><span class="section-kicker">GUIDE</span><span>${esc(project.guide||'Not assigned')}</span></div><div class="project-work-meta"><span class="section-kicker">SUBMISSION</span><span class="badge">${esc(natural(project.submissionStatus||'NO_SUBMISSION'))}</span></div><button class="secondary" data-action="open-project" data-project="${esc(project.id)}" aria-label="Open project: ${esc(project.title)}">Open project →</button></article>`).join('');
 return heading('PROJECT WORK','My projects','Open a project to submit work, check feedback and access academic records.')+
 `<section class="panel project-work-library" aria-labelledby="project-work-title"><header class="project-work-header"><div><span class="section-kicker">YOUR ACADEMIC PROJECTS</span><h2 id="project-work-title">${result?esc(result.total)+' project'+(result.total===1?'':'s'):'Project records'}</h2></div><div class="actions"><button class="primary" data-go="projects">Register a project</button><button class="quiet" data-go="history">Project history</button></div></header>${toolbar}
 ${!result?`<div class="project-work-empty"><h3>Project records unavailable</h3><p role="alert">${esc(state.documentError||'Could not load project records.')}</p><button class="secondary" data-action="refresh">Retry loading projects</button></div>`:
 rows||`<div class="project-work-empty"><h3>${filtered?'No projects match these filters':'No projects to show yet'}</h3><p>${filtered?'Change the search or offering to find your records.':'Your authorized academic projects will appear here. Register a project when your offering and team permit it.'}</p></div>`}
 ${result?.total?`<nav class="project-work-pagination" aria-label="Project work pages"><span role="status">Showing ${first+1}–${first+result.projects.length} of ${result.total}</span><div class="actions"><button class="secondary" data-action="work-page" data-page="${result.page-1}" ${result.page===1?'disabled':''}>Previous</button><button class="secondary" data-action="work-page" data-page="${result.page+1}" ${first+result.projects.length>=result.total?'disabled':''}>Next</button></div></nav>`:''}</section>`;
}
