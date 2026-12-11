// Role-scoped project evidence and offering committee workflows.
export function prcStatus(status,escape){
  if(!status?.enabled)return '';
  return renderProgress(status,escape,true);
}

function renderProgress(status,escape,standalone){
  const line=status.approved?'PRC approved. Guide allocation may proceed.':
    status.latestDecision==='REJECT'?'PRC rejected this synopsis. Submit a fresh synopsis for review.':
    status.latestDecision==='REQUEST_MODIFICATION'?'PRC requested modifications. Revise and resubmit the synopsis.':
    status.synopsisState==='AWAITING_REVIEW'?'The synopsis is awaiting PRC review.':
    'PRC approval is required before Guide allocation.';
  return `${standalone?'<section class="panel"><h2>PRC progress</h2>':''}<p role="status">${escape(line)}</p>
    ${(status.history||[]).length?`<details><summary>PRC decision history</summary>${status.history.map(h=>
      `<article class="project-card"><h3>Submission ${escape(h.attemptNo)} · ${escape(decisionLabel(h.decision))}</h3>${prcDecisionRecorder(h,escape)}${h.comment?`<p>${escape(h.comment)}</p>`:''}</article>`).join('')}</details>`:''}${standalone?'</section>':''}`;
}

// Presentation of the authoritative current outcome only. Prior decisions
// are displayed against the exact attempt in the evidence record.
export function prcCurrentLabel(status){
  if(!status||!status.enabled)return 'PRC status unavailable';
  if(status.approved)return 'Approved';
  if(status.synopsisState==='AWAITING_REVIEW')return 'Awaiting decision';
  if(status.latestDecision==='REJECT')return 'Fresh synopsis required';
  if(status.latestDecision==='REQUEST_MODIFICATION')return 'Modification requested';
  return 'Approval outstanding';
}
export const decisionLabel=value=>({APPROVE:'Approved',REJECT:'Rejected',REQUEST_MODIFICATION:'Modification requested'})[value]||'Decision unavailable';
export function prcDecisionRecorder(decision,escape){
  if(!decision?.recorderName)return '<p class="muted">Recorder details unavailable.</p>';
  const role=decision.recorderRole==='DESIGNATED_PRC_RECORDER'?'Faculty · Designated PRC recorder':'PRC decision recorder · Historical appointment not recorded';
  return `<p class="muted">Recorded by <strong>${escape(decision.recorderName)}</strong> · ${escape(role)}</p>`;
}
// Hide only the exact server-identified mirror of a collective decision.
// An ordinary review with identical wording is still distinct evidence.
export function ordinarySynopsisFeedback(attempt,decision){
  const rows=attempt.feedback||[];
  if(!decision?.mirroredFeedbackAt||!decision.recorderName)return rows;
  const expected=decision.decision==='APPROVE'?'APPROVE':'REQUEST_CHANGES';
  const matches=f=>f.at===decision.mirroredFeedbackAt&&f.by===decision.recorderName&&f.decision===expected&&f.comment===decision.comment;
  return rows.filter(matches).length===1?rows.filter(f=>!matches(f)):rows;
}
export const feedbackOutcome=value=>({APPROVE:'Approved',REQUEST_CHANGES:'Changes requested',REJECT:'Rejected',COMMENT:'Feedback recorded'})[value]||'Feedback recorded';
export function synopsisFeedback(f,escape){
  return `<strong>${escape(feedbackOutcome(f.decision))}</strong><p class="muted">Faculty reviewer · ${escape(f.by||'Name unavailable')}</p><p>${escape(f.comment)}</p>`;
}
export function prcOffering(state,escape,displayDate=value=>new Date(value).toLocaleString()){
  const title='<h2 id="prc-queue-title" tabindex="-1">PRC progress</h2>';
  if(state.prcError)return `<section class="panel">${title}<p role="alert">${escape(state.prcError)}</p><button class="secondary" data-action="refresh">Retry loading queue</button></section>`;
  const data=state.prcOverview;
  if(!data)return `<section class="panel">${title}<p role="alert">PRC progress is unavailable.</p><button class="secondary" data-action="refresh">Retry loading queue</button></section>`;
  const pages=Math.max(1,Math.ceil(data.total/data.pageSize)),first=(data.page-1)*data.pageSize,enhanced=data.enhanced===true;
  const opt=(value,label,selected)=>`<option value="${value}" ${selected===value?'selected':''}>${label}</option>`;
  const filters=enhanced?`<form class="project-work-filters prc-filters" data-form="prc-filters"><label>Find project, team or code<input type="search" name="q" maxlength="120" value="${escape(data.query)}"></label><label>PRC state<select name="state">${[['all','All states'],['awaiting','Awaiting decision'],['modification','Modification requested'],['rejected','Fresh synopsis required'],['approved','Approved'],['outstanding','Approval outstanding']].map(([v,l])=>opt(v,l,data.filter)).join('')}</select></label><label>Order<select name="sort">${opt('recent','Most recent activity',data.sort)}${opt('title','Project title A–Z',data.sort)}</select></label><button class="primary" type="submit">Apply filters</button></form>`:'';
  const nextActor=p=>p.status?.approved?'—':p.status?.synopsisState==='AWAITING_REVIEW'?'PRC':p.status?.latestDecision==='REQUEST_MODIFICATION'||p.status?.latestDecision==='REJECT'?'Student team':'—';
  const rows=data.projects.map(p=>`<tr><th scope="row"><button class="record-link" data-action="course-project-evidence" data-project="${escape(p.id)}" aria-label="Open project evidence: ${escape(p.title)}">${escape(p.title)}</button>${enhanced?`<span class="muted prc-project-meta">${escape(p.team||'')}${p.projectCode?`<span class="prc-project-code" title="${escape(p.projectCode)}" aria-label="Project code: ${escape(p.projectCode)}">${escape(p.projectCode)}</span>`:''}</span>`:''}</th><td data-label="Synopsis">${enhanced?(p.currentAttempt!=null?`Attempt ${escape(p.currentAttempt)}${p.currentVersion!=null?' · v'+escape(p.currentVersion):' · version unavailable'}`:'No submitted attempt'):(p.status?.synopsisState?escape(String(p.status.synopsisState).toLowerCase().replaceAll('_',' ')):'No submission state recorded')}</td><td data-label="PRC state"><span class="badge ${p.status?.approved?'green':p.status?.latestDecision==='REQUEST_MODIFICATION'||p.status?.latestDecision==='REJECT'||p.status?.synopsisState==='AWAITING_REVIEW'?'amber':''}">${escape(prcCurrentLabel(p.status))}</span></td>${enhanced?`<td data-label="Last recorded activity">${p.activityAt?escape(displayDate(p.activityAt)):'Unavailable'}</td>`:''}<td data-label="Next actor">${escape(nextActor(p))}</td></tr>`).join('');
  return `<section class="panel prc-queue" aria-labelledby="prc-queue-title"><div class="evaluation-queue-heading"><div><span class="section-kicker">OFFERING OVERSIGHT</span>${title}<p class="muted">Read-only synopsis and PRC progress for your assigned offering. Open a project for the exact attempt and decision history.</p></div><span class="badge">${escape(data.total)}${enhanced?' of '+escape(data.offeringTotal):''} projects</span></div>
    ${data.enabled?'':'<p role="alert">PRC gate configuration is unavailable or inactive. This is not evidence of approval.</p>'}
    ${filters?`<details class="coordinator-filters" open><summary>Search and filter · ${escape(data.total)} projects</summary>${filters}</details>`:''}
    ${!enhanced?'<p class="hint">Offering-wide filters and exact attempt summaries require the updated queue service.</p>':''}
    ${rows?`<div class="table-wrap prc-table-wrap" role="region" aria-label="PRC projects"><table class="prc-progress-table"><caption>Projects in this offering</caption><thead><tr><th scope="col">Project</th><th scope="col">Synopsis</th><th scope="col">PRC state</th>${enhanced?'<th scope="col">Last recorded activity</th>':''}<th scope="col">Next actor</th></tr></thead><tbody>${rows}</tbody></table></div>`:`<p class="project-work-empty">${enhanced&&data.offeringTotal>0&&data.total===0?'No projects match these filters.':data.total>0?'No projects on this page.':'No projects in this offering.'}</p>`}
    <nav class="project-work-pagination" aria-label="PRC project pages"><p role="status">Page ${escape(data.page)} of ${escape(pages)} · ${data.projects.length?`Showing ${first+1}–${first+data.projects.length} of ${escape(data.total)}`:`${escape(data.total)} projects`}</p><div class="actions">
      ${data.page>1?`<button class="secondary" data-action="queue-page" data-page="${data.page-1}">Previous page</button>`:''}
      ${data.page<pages?`<button class="secondary" data-action="queue-page" data-page="${data.page+1}">Next page</button>`:''}</div></nav></section>`;
}

// The Coordinator's PRC record is deliberately read-only. It does not reuse
// document editing or guide allocation forms. All file actions retain the
// existing access-checked content endpoint and version identifiers.
export function prcEvidence(state,escape,displayDate){
 const project=state.documents?.projects?.find(p=>p.id===state.courseProjectId);
 const back=`<button class="secondary" data-action="course-project-evidence" data-project="${escape(state.courseProjectId)}">← Back to PRC progress</button>`;
 if(!project)return back+`<section class="panel"><h2>Synopsis evidence unavailable</h2><p role="alert">${escape(state.documentError||'This project record could not be loaded in your current scope.')}</p><button class="secondary" data-action="refresh">Retry loading evidence</button></section>`;
 const attempts=project.case?.attempts||[],versions=project.case?.versions||[],latest=attempts.at(-1);
 const history=project.prc?.history||[];
 const date=value=>value?escape(displayDate(value)):'Date unavailable';
 const attemptRow=attempt=>{
   const version=versions.find(v=>v.id===attempt.versionId);
   const decision=history.filter(h=>Number(h.attemptNo)===Number(attempt.number));
   return `<article class="prc-attempt"><header><h3>Attempt ${escape(attempt.number)} · ${attempt===latest?'Current':'Earlier'}</h3><p class="muted">${date(attempt.submittedAt)} · ${escape(attempt.state||'State unavailable')}</p></header>
   ${version?`<p>Synopsis v${escape(version.version)} · ${escape(version.bytes)} bytes</p><div class="actions"><button class="secondary" data-action="preview-document" data-id="${escape(version.id)}">Preview v${escape(version.version)}</button><button class="quiet" data-action="download-document" data-id="${escape(version.id)}">Download v${escape(version.version)}</button></div>`:'<p>Document version unavailable.</p>'}
   ${decision.map(h=>`<div class="prc-decision"><strong>${escape(decisionLabel(h.decision))} · ${date(h.recordedAt)}</strong>${prcDecisionRecorder(h,escape)}${h.comment?`<blockquote>${escape(h.comment)}</blockquote>`:''}</div>`).join('')}
   ${ordinarySynopsisFeedback(attempt,decision[0]).map(f=>`<div class="prc-ordinary-feedback">${synopsisFeedback(f,escape)}</div>`).join('')}</article>`;
 };
 return back+`<section class="panel prc-evidence" aria-labelledby="prc-evidence-title"><header><span class="section-kicker">PROJECT RECORD / SYNOPSIS</span><h2 id="prc-evidence-title">Synopsis evidence</h2><p>${escape(project.title)}${project.team?' · '+escape(project.team):''}</p></header><div class="prc-evidence-layout"><div><div class="academic-signal"><span class="section-kicker">CURRENT ATTEMPT</span><h3>${escape(prcCurrentLabel(project.prc))}</h3><p>${latest?'Attempt '+escape(latest.number)+' · received '+date(latest.submittedAt):'No submitted attempt is available.'}</p></div><h3>Evidence history</h3>${attempts.length?attempts.slice().reverse().map(attemptRow).join(''):'<p>No synopsis attempts are recorded.</p>'}</div><aside aria-label="Academic access"><h3>Academic access</h3><p>Coordinator · Offering oversight</p><p>Private evidence opens only after a fresh access check.</p><p>Collective committee decisions are recorded separately by the designated recorder.</p></aside></div></section>`;
}
export function committeePanel(state,escape){
  if(state.committeeUnavailable)return '<p role="status">Committee appointments are awaiting installation.</p>';
  if(!state.prcMembers)return '';
  const offering=escape(state.courseId),members=state.prcMembers;
  const current=members.find(m=>m.term);
  const options=(state.courses?.faculty||[]).filter(f=>!members.some(m=>m.facultyId===f.id))
    .map(f=>`<option value="${escape(f.id)}">${escape(f.display_name)}</option>`).join('');
  return `<section class="panel"><h2>Synopsis committee</h2><p>Members read submitted evidence. The designated recorder enters the collective decision.</p>
    <ul class="committee-list">${members.map(m=>`<li><strong>${escape(m.name)}</strong>
      <span>${m.term?'Designated recorder':'Member'}</span><form data-form="committee-member" data-offering="${offering}" data-member="${escape(m.id)}" data-faculty="${escape(m.facultyId)}" data-term="${escape(current?.term||'')}">
      ${m.term?'':'<button class="secondary" name="operation" value="DESIGNATE">Designate recorder</button>'}
      <button class="quiet" name="operation" value="END">End membership</button></form></li>`).join('')||'<li>No members appointed.</li>'}</ul>
    ${options?`<form data-form="committee-appoint" data-offering="${offering}"><label>Departmental faculty<select name="facultyId" required><option value="">Choose faculty</option>${options}</select></label><button class="primary">Appoint member</button></form>`:''}</section>`;
}

export function recorderInbox(state,escape){
  if(state.committeeError)return `<section class="faculty-work-section"><h2>Synopsis committee</h2><p role="status">${escape(state.committeeError)}</p></section>`;
  const rows=state.committeeInbox||[];
  if(!rows.length&&!(state.committeePage>1))return '';
  return `<section class="faculty-work-section"><h2>Committee submissions</h2><div class="faculty-committee-register">${rows.map(r=>`<article class="faculty-decision-row"><div class="faculty-decision-summary"><div><h3>${escape(r.title)}</h3><p class="muted">Synopsis · Attempt ${escape(r.attempt)} · ${r.canRecord?'Designated recorder':'Committee evidence'}</p></div><span class="badge ${r.decision==='APPROVE'?'green':r.decision?'':'amber'}">${escape(({APPROVE:'Approved',REJECT:'Rejected',REQUEST_MODIFICATION:'Modification requested'})[r.decision]||'Awaiting collective decision')}</span>
    <div class="actions">${r.files.map(f=>`<button class="secondary" data-action="preview-document" data-id="${escape(f.id)}">Open PDF version ${escape(f.version)}</button>`).join('')}</div></div>
    ${r.comment?`<p class="faculty-record-feedback">${escape(r.comment)}</p>`:''}
    ${r.canRecord?`<details class="faculty-decision-detail"><summary>Record collective decision</summary><form data-form="committee-record" data-offering="${escape(r.offeringId)}" data-attempt="${escape(r.attemptId)}" data-version="${escape(r.caseVersion)}">
    <label>Collective decision<select name="outcome" required><option value="">Choose decision</option><option value="APPROVE">Approve</option><option value="REQUEST_MODIFICATION">Request modification</option><option value="REJECT">Reject and require fresh synopsis</option></select></label>
    <label>Feedback (optional)<textarea name="comment" maxlength="4000"></textarea></label><button class="primary">Record committee decision</button></form></details>`:''}</article>`).join('')||'<p>No further submissions.</p>'}</div>
    <nav class="actions" aria-label="Committee submission pages">${state.committeePage>1?'<button class="secondary" data-action="committee-prev">Previous submissions</button>':''}${rows.length===25?'<button class="secondary" data-action="committee-next">More submissions</button>':''}</nav></section>`;
}
export function guidePager(page,count,kind){
  if(page===1&&count<25)return '';
  return `<nav class="actions" aria-label="${kind==='faculty-panels'?'Presentation assignment pages':'Guide pages'}">${page>1?`<button class="secondary" data-action="${kind}-prev">Previous page</button>`:''}
    ${count===25?`<button class="secondary" data-action="${kind}-next">Next page</button>`:''}</nav>`;
}
export function guideApproaches(rows,escape){
  return rows?.length?`<section class="faculty-work-section guide-request-queue"><h2>Teams requesting guidance</h2><div class="faculty-guide-register">${rows.map(r=>`<article class="faculty-decision-row"><div class="faculty-decision-summary"><div><h3>${escape(r.title)}</h3><p class="muted">Requested Guide · Direct team request</p></div><span class="badge ${r.blocker?'amber':''}">${r.blocker?'Restricted':'Pending'}</span>
  <form data-form="guide-response" data-project="${escape(r.projectId)}" data-request="${escape(r.id)}" data-title="${escape(r.title)}"><div class="actions"><button class="primary" value="ACCEPT" ${r.blocker?'disabled':''}>Accept team</button><button class="secondary" value="DECLINE">Decline</button></div></form></div>
  ${r.blocker?`<p role="status" class="notice">${escape(r.blocker)}</p>`:`<div class="faculty-guide-capacity"><span>Other active teams: <strong>2 active teams</strong></span><span>After acceptance: <strong>3 active teams</strong></span></div>`}
  <details class="faculty-decision-detail"><summary>Eligibility and decision scope</summary><p>Active distinct teams across offerings. Acceptance requires current PRC approval and available capacity. No additional Coordinator approval follows an eligible direct acceptance.</p></details></article>`).join('')}</div></section>`:'';
}
export function guideChoices(project,escape){
  const page=project.prc?.guidePage||1;
  const history=project.prc?.guideHistory||[],historyPage=project.prc?.historyPage||1;
  const receipt=project.prc?.historyUnavailable?'<p role="status">Guide request history is unavailable in this environment.</p>':
    history.length||historyPage>1?`<section class="panel"><h3>Guide requests</h3><ul class="work-list">${history.map(r=>
    `<li><strong>${escape(r.name)}</strong><span>${escape(r.status)}</span><time>${escape(new Date(r.decidedAt||r.requestedAt).toLocaleString())}</time></li>`).join('')}</ul>${guidePager(historyPage,history.length,'guide-history')}</section>`:'';
  if(!project.prc?.guideChoices?.length)return receipt+(page>1?guidePager(page,0,'guide-options'):'');
  return receipt+`<form class="panel" data-form="guide-approach" data-project="${escape(project.id)}"><h3>Approach a Guide</h3>
    <label>Available for a third team<select name="facultyId" required><option value="">Choose a Guide</option>
    ${project.prc.guideChoices.map(f=>`<option value="${escape(f.id)}">${escape(f.name)}</option>`).join('')}</select></label>
    <button class="primary">Request guidance</button></form>${guidePager(page,project.prc.guideChoices.length,'guide-options')}`;
}
