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
      `<article class="project-card"><h3>Submission ${escape(h.attemptNo)} · ${escape(h.decision)}</h3><p>${escape(h.comment)}</p></article>`).join('')}</details>`:''}${standalone?'</section>':''}`;
}

export function prcOffering(state,escape){
  if(state.prcError)return `<section class="panel"><h2>PRC progress</h2><p role="alert">${escape(state.prcError)}</p></section>`;
  const data=state.prcOverview;
  if(!data)return '<section class="panel"><h2>PRC progress</h2><p>Loading PRC progress…</p></section>';
  const pages=Math.max(1,Math.ceil(data.total/data.pageSize));
  return `<section class="panel"><h2>PRC activities</h2><p>Track synopsis progress for your assigned offering. ${(data.enabled||state.prcMembers)?'PRC approval precedes Guide allocation.':'The PRC entry gate is not active for this offering.'}</p>
    <div class="queue-list">${data.projects.map(p=>`<article class="work-row"><div><h3>${escape(p.title)}</h3>${p.status?.enabled?renderProgress(p.status,escape,false):''}</div><button class="secondary" data-action="course-project-evidence" data-project="${escape(p.id)}">Open project evidence</button></article>`).join('')||'<p>No projects in this offering.</p>'}</div>
    <nav aria-label="PRC project pages"><p>Page ${escape(data.page)} of ${escape(pages)} · ${escape(data.total)} projects</p>
      ${data.page>1?`<button class="secondary" data-action="queue-page" data-page="${data.page-1}">Previous page</button>`:''}
      ${data.page<pages?`<button class="secondary" data-action="queue-page" data-page="${data.page+1}">Next page</button>`:''}</nav></section>`;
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
  if(state.committeeError)return `<section class="panel"><h2>Synopsis committee</h2><p role="status">${escape(state.committeeError)}</p></section>`;
  const rows=state.committeeInbox;
  if(!rows?.length&&!(state.committeePage>1))return '';
  return `<section class="panel"><h2>Committee submissions</h2>${rows.map(r=>`<article class="work-section"><h3>${escape(r.title)}</h3>
    <p>Synopsis · Attempt ${escape(r.attempt)} · ${escape(({APPROVE:'Approved',REJECT:'Rejected',REQUEST_MODIFICATION:'Modification requested'})[r.decision]||'Awaiting collective decision')}</p>
    ${r.files.map(f=>`<button class="secondary" data-action="preview-document" data-id="${escape(f.id)}">Open PDF version ${escape(f.version)}</button>`).join('')}
    ${r.comment?`<p>${escape(r.comment)}</p>`:''}
    ${r.canRecord?`<form data-form="committee-record" data-offering="${escape(r.offeringId)}" data-attempt="${escape(r.attemptId)}" data-version="${escape(r.caseVersion)}">
    <label>Collective decision<select name="outcome" required><option value="">Choose decision</option><option value="APPROVE">Approve</option><option value="REQUEST_MODIFICATION">Request modification</option><option value="REJECT">Reject and require fresh synopsis</option></select></label>
    <label>Feedback (optional)<textarea name="comment" maxlength="4000"></textarea></label><button class="primary">Record committee decision</button></form>`:''}</article>`).join('')||'<p>No further submissions.</p>'}
    <nav class="actions" aria-label="Committee submission pages">${state.committeePage>1?'<button class="secondary" data-action="committee-prev">Previous submissions</button>':''}${rows.length===25?'<button class="secondary" data-action="committee-next">More submissions</button>':''}</nav></section>`;
}
export function guidePager(page,count,kind){
  if(page===1&&count<25)return '';
  return `<nav class="actions" aria-label="${kind==='faculty-panels'?'Presentation assignment pages':'Guide pages'}">${page>1?`<button class="secondary" data-action="${kind}-prev">Previous page</button>`:''}
    ${count===25?`<button class="secondary" data-action="${kind}-next">Next page</button>`:''}</nav>`;
}
export function guideApproaches(rows,escape){
  return rows?.length?`<section class="panel"><h2>Teams requesting guidance</h2>${rows.map(r=>`<form class="project-card" data-form="guide-response" data-project="${escape(r.projectId)}" data-request="${escape(r.id)}"><h3>${escape(r.title)}</h3>${r.blocker?`<p role="status">${escape(r.blocker)}</p>`:''}<div class="actions"><button class="primary" value="ACCEPT" ${r.blocker?'disabled':''}>Accept team</button><button class="secondary" value="DECLINE">Decline</button></div></form>`).join('')}</section>`:'';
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
