import {projectLifecycle,studentProjectSummary} from './proposal.js';
import {natural} from './workflow.js';

// Rendering only. The selected offering, project access and academic states
// are provided by the existing scoped API; no academic decisions occur here.
export function studentHome(state,{esc,heading,selectedOffering,studentOfferingContext,displayDate,academicText=String}){
 if(state.homeOverview)return studentOverview(state,{esc,heading,displayDate,academicText});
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
 // Use only the decision pinned to the current attempt. Candidate 077
 // supplies it in the compact read; older projections omit it honestly.
 const possibleDecision=submission?.prc?.currentDecision||submission?.prc?.history?.find(h=>Number(h.attemptNo)===Number(attempt?.number));
 const decision=attempt&&possibleDecision&&Number(possibleDecision.attemptNo)===Number(attempt.number)?possibleDecision:null;
 const waiting=attempt?.state==='SUBMITTED'||submission?.case?.state==='AWAITING_REVIEW';
 const revision=!waiting&&!submission?.overallFinalPublished&&summary.title==='Changes requested';
 const fresh=!waiting&&!submission?.overallFinalPublished&&summary.title==='Fresh synopsis required';
 const decisionLabel=({APPROVE:'Approved',REJECT:'Rejected',REQUEST_MODIFICATION:'Modification requested'})[decision?.decision];
 const label=revision?'Review feedback and revise':fresh?'Review feedback and submit fresh synopsis':'Open project';
 const nextTitle=revision?'Revise your synopsis':fresh?'Submit a fresh synopsis':summary.title;
 const action=!w.enrolled||!offering?'<button class="primary" data-go="enrollment">View enrollment</button>':
  current?`<button class="primary" data-action="open-project" data-project="${esc(current.id)}">${label}</button>`:
  `<button class="primary" data-go="${team?'projects':'teams'}">${team?'Register a project':'Find a team'}</button>`;
 const offeringLabel=offering?[offering.label,offering.semester].filter(Boolean).map(academicText).join(' · '):'Academic project';
 const title=current?esc(current.title):'My academic journey';
 const header=current?`<header class="student-record-header"><div><span class="section-kicker">${esc(offeringLabel)}</span><h1>${title}</h1><p>${esc(team?.teamName||academicText(w.actor?.name||''))}</p></div><button class="secondary" data-action="refresh">Refresh</button></header>`:
  heading('STUDENT WORKSPACE','My academic journey');
 const tabs=current?`<nav class="record-tabs" aria-label="Project sections"><button type="button" aria-current="page" data-go="overview">Overview</button><button data-action="open-project" data-project="${esc(current.id)}">Documents</button><button data-go="history">History</button></nav>`:'';
 const status=current?`<details class="student-home-status"><summary>Academic progress</summary>${projectLifecycle(current,submission,reviews.filter(r=>r.projectId===current.id),esc,natural)}</details>`:'';
 const otherProjects=state.projects.filter(p=>p.id!==current?.id);
 const selectionNotice=selection?.offeringSelection==='unavailable'||selection?.projectSelection==='unavailable'
  ?'<p class="notice" role="status">The previous project is no longer available. Showing your current project.</p>':'';
 const pageControls=selection&&(state.homeProjectCursor||selection.projectPage?.hasMore)?`<nav class="actions" aria-label="Home project pages">${state.homeProjectCursor?'<button class="secondary" data-action="home-project-first">First page</button>':''}${selection.projectPage?.hasMore?'<button class="secondary" data-action="home-project-next">More projects</button>':''}</nav>`:'';
 const guide=submission?.guide?.name||(submission&&submission.prc?.approved===false?'Awaiting PRC approval':submission?'Not assigned':'Unavailable');
 const actor=revision||fresh?'Student team':waiting?(submission?.prc?.enabled?'PRC':'Assigned reviewer'):null;
 return header+tabs+selectionNotice+
  `<div class="student-home-grid"><section class="panel student-home-project" aria-labelledby="student-next-title">
    <div class="student-home-next"><span class="section-kicker">YOUR NEXT STEP</span>${!waiting&&decisionLabel&&!submission?.overallFinalPublished&&decisionLabel!==summary.title?`<span class="badge ${summary.tone==='amber'?'amber':summary.tone==='green'?'green':''}">${esc(decisionLabel)}</span>`:''}<h2 id="student-next-title">${esc(nextTitle)}</h2>
    <p>${esc(summary.detail)}</p>
    ${!waiting&&(revision||fresh)&&decision?.comment?`<blockquote class="record-feedback"><small>PRC · Attempt ${esc(attempt.number)}${decision.recordedAt?' · '+esc(displayDate(decision.recordedAt)):''}</small>${esc(decision.comment)}</blockquote>`:''}
    ${state.documentError?`<p class="error" role="alert">Project details could not be loaded. ${esc(state.documentError)}</p>`:''}
    <div class="actions">${action}</div></div>
    ${current&&attempt?`<section class="record-evidence" aria-labelledby="latest-submission-title"><div class="panel-title"><h2 id="latest-submission-title">Latest submission</h2><button class="quiet" data-go="history">Submission history</button></div><div class="record-file-row"><span class="record-file-icon" aria-hidden="true">PDF</span><div><strong>Project synopsis</strong><p>${version?'Version '+esc(version.version)+' · ':''}Attempt ${esc(attempt.number)}${attempt.submittedAt?' · '+esc(displayDate(attempt.submittedAt)):''}</p></div><button class="secondary" data-action="open-project" data-project="${esc(current.id)}">View submission</button></div></section>`:''}
    ${status}
    ${otherProjects.length?`<div class="student-home-other"><h3>Other projects in this offering</h3>${otherProjects.map(p=>`<div class="student-home-link"><span>${esc(p.title)}</span><button class="quiet" data-action="open-project" data-project="${esc(p.id)}" aria-label="Open project: ${esc(p.title)}">Open →</button>${selection?`<button class="secondary" data-action="select-home-project" data-project="${esc(p.id)}" aria-label="Show on Home: ${esc(p.title)}">Show on Home</button>`:''}</div>`).join('')}</div>`:''}${pageControls}
  </section><aside class="panel student-home-context" aria-label="Your academic context">
    <div>${studentOfferingContext()}<h2>Project record</h2><dl class="record-facts">${actor?`<div><dt>Next actor</dt><dd>${esc(actor)}</dd></div>`:''}<div><dt>Guide</dt><dd>${esc(guide)}</dd></div><div><dt>Team</dt><dd>${esc(team?.teamName||'No current team')}</dd></div></dl><button class="secondary" data-go="teams">View team</button></div>
    <div class="student-record-shortcuts"><h2>Academic records</h2><div class="student-home-record-links"><button class="quiet" data-go="documents">All my projects →</button><button class="quiet" data-go="results">View results →</button><button class="quiet" data-go="history">Project history →</button></div></div>
  </aside></div>`;
}

/** Bounded offering overview. Individual records and document history remain in My projects. */
export function studentOverview(state,{esc,heading,displayDate,academicText=String}){
 const cards=state.homeOverview.cards,profile=state.profile;
 const offeringAction=(id,dest,label)=>`<button class="secondary" data-action="home-offering-open" data-offering="${esc(id)}" data-destination="${dest}">${label}</button>`;
 const rows=cards.map(card=>{
  const o=card.offering,projects=card.projects||[];
  const summaries=projects.map(project=>{
   const summary=studentProjectSummary(project.summary),s=project.summary;
   const attempt=s?.case?.attempts?.at(-1),decision=s?.prc?.currentDecision;
   const change=summary.title==='Changes requested'||summary.title==='Fresh synopsis required';
   const exact=change&&attempt&&decision&&Number(attempt.number)===Number(decision.attemptNo);
   const label=summary.title==='Changes requested'?'Review feedback and revise':summary.title==='Fresh synopsis required'?'Review feedback and submit fresh synopsis':'Open project';
   return `<article class="offering-project-summary"><h3>${esc(project.title)}</h3><div class="student-home-next"><span class="badge ${summary.tone||''}">${esc(summary.title)}</span><p>${esc(summary.detail)}</p>${exact&&decision.comment?`<blockquote class="record-feedback">${esc(decision.comment)}</blockquote>`:''}<button class="primary" data-action="open-project" data-project="${esc(project.id)}">${label}</button></div></article>`;
  }).join('');
  const noProject=card.membership?`<p>Your team is ready. Register your project for this offering.</p>${offeringAction(o.id,'projects','Register a project')}`:`<p>Join or create a team to get started.</p>${offeringAction(o.id,'teams','Find your team')}`;
  return `<section class="panel home-offering-card"><header><h2>${esc(academicText(o.label))}</h2><p class="muted">${esc(academicText(o.semester))}${o.cycle?.code?' · '+esc(academicText(o.cycle.code)):''}</p></header>${card.membership?`<p><strong>Team:</strong> ${esc(card.membership.teamName)}</p>`:''}${projects.length?summaries:noProject}${card.hasMoreProjects?`<p>More projects in this offering.</p>${offeringAction(o.id,'documents','View all projects in this offering')}`:''}</section>`;
 }).join('');
 return heading('STUDENT WORKSPACE','My academic overview',`${academicText(profile?.department?.name||'')}${profile?.semester?' · '+academicText(profile.semester):''}`)+
 `<section class="home-offering-overview" aria-labelledby="home-offerings-title"><div class="panel-title"><h2 id="home-offerings-title">Your academic offerings</h2><button class="secondary" data-go="documents">My projects</button></div><div class="home-offering-grid">${rows||'<section class="panel"><h3>No academic offerings available</h3><p>Your department will publish offerings when you are eligible.</p><button class="secondary" data-go="enrollment">View enrollment</button></section>'}</div>${state.homeOfferingCursor||state.homeOverview.nextCursor?`<nav class="actions" aria-label="Academic offering pages">${state.homeOfferingCursor?'<button class="secondary" data-action="home-offerings-first">First page</button>':''}${state.homeOverview.nextCursor?'<button class="secondary" data-action="home-offerings-next">More offerings</button>':''}</nav>`:''}</section>`;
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
 rows||`<div class="project-work-empty"><h3>${filtered?'No projects match these filters':'No projects to show yet'}</h3><p>${filtered?'Change the search or offering to find your records.':'Your projects will appear here after registration.'}</p></div>`}
 ${result?.total?`<nav class="project-work-pagination" aria-label="Project work pages"><span role="status">Showing ${first+1}–${first+result.projects.length} of ${result.total}</span><div class="actions"><button class="secondary" data-action="work-page" data-page="${result.page-1}" ${result.page===1?'disabled':''}>Previous</button><button class="secondary" data-action="work-page" data-page="${result.page+1}" ${first+result.projects.length>=result.total?'disabled':''}>Next</button></div></nav>`:''}</section>`;
}
