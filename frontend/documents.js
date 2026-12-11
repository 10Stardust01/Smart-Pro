import {guideChoices,prcStatus,prcCurrentLabel,decisionLabel,prcDecisionRecorder,ordinarySynopsisFeedback,synopsisFeedback} from './prc.js';
import {projectLifecycle,studentProjectSummary} from './proposal.js';
import {configuredRequirementCards} from './document-requirements.js';
import {offeringManagement} from './offering-management.js';
import {guideForm} from './coordination.js';
import {natural,megabytes,documentState,windowState,canUpload as uploadAllowed} from './workflow.js';
// The record lead derives its next action from current server evidence. Historical
// decisions are never promoted to the new attempt or treated as authorization.
export function studentRecordLead(project,state,esc,displayDate,canUpload){
 const summary=studentProjectSummary(project),attempts=project.case?.attempts||[],latest=attempts.at(-1);
 const version=project.case?.versions?.find(v=>v.id===latest?.versionId);
 const decision=project.prc?.history?.find(h=>Number(h.attemptNo)===Number(latest?.number));
 const outcome=decisionLabel(decision?.decision);
 const waiting=latest?.state==='SUBMITTED'||project.case?.state==='AWAITING_REVIEW';
 const date=v=>v?esc(displayDate(v)):'Date unavailable';
 const title=project.overallFinalPublished?summary.title:waiting&&project.prc?.enabled?'Awaiting PRC decision on attempt '+(latest?.number??'—'):!waiting&&decision?.decision==='REQUEST_MODIFICATION'?'Revise your synopsis':!waiting&&decision?.decision==='REJECT'?'Submit a fresh synopsis':summary.title;
 const drafts=canUpload?(project.case?.versions||[]).filter(v=>!attempts.some(a=>a.versionId===v.id)):[];
 const action=canUpload?`<button class="primary" data-action="focus-synopsis">${drafts.length?'Review saved synopsis':'Prepare synopsis'} →</button>`:'';
 return `<div class="academic-record-layout"><div class="student-record-main"><section class="academic-signal"><span class="section-kicker">YOUR NEXT STEP</span><h2>${esc(title)}</h2><p>${esc(summary.detail)}</p>${action}</section>
 ${decision&&!waiting&&!project.overallFinalPublished?`<section class="student-current-decision"><h2>PRC decision on attempt ${esc(latest.number)} · ${esc(outcome)}</h2>${prcDecisionRecorder(decision,esc)}${decision.comment?`<blockquote>${esc(decision.comment)}</blockquote>`:''}<p class="muted">${date(decision.recordedAt)} · ${version?'Synopsis v'+esc(version.version)+' · ':''}${esc(outcome||'Decision recorded')}</p></section>`:''}
 ${canUpload?studentSubmissionActions(project,esc,displayDate):''}
 ${project.overallFinalPublished?studentOverallReceipt(project,state.workspace.actor?.id,esc,displayDate):''}
 <details class="academic-progression"><summary>Project progression</summary>${projectLifecycle(project,project,state.workspace.reviews.filter(r=>r.projectId===project.id),esc,natural)}</details></div>
 <aside class="student-record-facts" aria-label="Project record"><div class="record-facts-heading"><h2>Project record</h2>${!waiting&&project.prc?.enabled&&!project.overallFinalPublished?`<span class="badge ${project.prc?.approved?'green':'amber'}">${esc(prcCurrentLabel(project.prc))}</span>`:''}</div>
 <dl class="student-fact-grid"><div><dt>Current submission</dt><dd>${latest?`<strong>${version?'Synopsis v'+esc(version.version):'Submitted synopsis'}</strong><small>Attempt ${esc(latest.number)} · ${date(latest.submittedAt)}</small>`:'Not submitted'}</dd></div>
 ${project.requirement?.closesAt?`<div><dt>Submission deadline</dt><dd><strong>${date(project.requirement.closesAt)}</strong><small>${esc(project.overallFinalPublished?'Closed by publication':natural(windowState(project)))}</small></dd></div>`:''}
 <div><dt>Primary Guide</dt><dd>${esc(project.guide?.name||(project.prc?.enabled&&!project.prc.approved?'After PRC approval':'Not assigned'))}</dd></div>
 ${project.team?`<div><dt>Team</dt><dd>${esc(project.team)}</dd></div>`:''}</dl>
 ${version?`<div class="student-evidence-row"><span class="record-file-icon" aria-hidden="true">PDF</span><div><strong>Submitted synopsis</strong></div><button class="secondary" data-action="preview-document" data-id="${esc(version.id)}">Open PDF</button></div>`:''}
 ${state.workspace.department?.name?`<p class="record-department-note">${esc(state.workspace.department.name)}</p>`:''}</aside></div>`;
}

export function synopsisVersionReview(project,version,esc,displayDate){
 const latest=project.case?.attempts?.at(-1),prior=project.case?.versions?.find(v=>v.id===latest?.versionId);
 const rejected=project.prc?.latestDecision==='REJECT',modified=project.prc?.latestDecision==='REQUEST_MODIFICATION'||project.case?.state==='CHANGES_REQUESTED';
 const heading=rejected?'Check your fresh synopsis':modified?'Check your revised synopsis':'Check your synopsis';
 return `<section class="synopsis-version-review" aria-label="Review synopsis version ${esc(version.version)}"><span class="section-kicker">PROPOSED SUBMISSION · PREVIEW</span><h3>${heading}</h3><p>Submitting creates a new attempt for the same project. Earlier PDFs and decisions remain in history.</p>
 <dl class="synopsis-review-fields"><div><dt>Selected document</dt><dd>Synopsis v${esc(version.version)}</dd></div><div><dt>File type and size</dt><dd>PDF · ${megabytes(version.bytes)}</dd></div><div><dt>Current submitted evidence</dt><dd>${latest?`Attempt ${esc(latest.number)}${prior?' · Synopsis v'+esc(prior.version):''}`:'None yet'}</dd></div><div><dt>Uploaded</dt><dd>${esc(displayDate(version.createdAt))}</dd></div><div><dt>Academic decision</dt><dd>Pending after submission</dd></div></dl>
 <div class="actions"><button class="secondary" data-action="preview-document" data-id="${esc(version.id)}">Preview selected PDF</button><button class="primary" data-action="submit-document" data-project="${esc(project.id)}" data-id="${esc(version.id)}" data-version="${esc(project.case.version)}">Submit v${esc(version.version)} for review</button></div></section>`;
}

// Student's actionable draft versions and upload belong next to the decision, not
// after the historical documents. All versions remain available in the archive.
export function studentSubmissionActions(project,esc,displayDate){
 const attempts=project.case?.attempts||[];
 const drafts=(project.case?.versions||[]).filter(v=>!attempts.some(a=>a.versionId===v.id)).slice().sort((a,b)=>Number(b.version)-Number(a.version));
 const title=project.prc?.latestDecision==='REJECT'?'Upload fresh synopsis':project.case?'Upload revised synopsis':'Upload synopsis';
 return `<section class="student-submission-actions" aria-labelledby="synopsis-action-heading"><h2 id="synopsis-action-heading" tabindex="-1">${drafts.length?'Review saved synopsis':'Prepare synopsis'}</h2>
 ${drafts.map(v=>synopsisVersionReview(project,v,esc,displayDate)).join('')}
 <form id="synopsis-submission" data-form="upload-synopsis" data-project="${esc(project.id)}" class="synopsis-upload-form">
 <label for="pdf-${esc(project.id)}">${drafts.length?'Upload another version':title}</label>
 <input type="file" id="pdf-${esc(project.id)}" name="file" accept="application/pdf,.pdf" required>
 <button type="submit" class="secondary">Upload PDF</button>
 <p class="hint">PDF${project.requirement?.maxBytes?' · maximum '+megabytes(project.requirement.maxBytes):''}. Uploading saves a version; formal submission is a separate action.</p></form></section>`;
}

// Student result projection is deliberately keyed by the current actor, never by all values.
export function studentOverallReceipt(project,actorId,esc,displayDate){
 const versions=(project.overallResults||[]).slice().sort((a,b)=>Number(b.version)-Number(a.version));
 if(!versions.length)return '';
 const current=versions[0],previous=versions[1],mark=v=>v?.results?.[actorId];
 const currentMark=mark(current),oldMark=mark(previous);
 const changed=currentMark!=null&&oldMark!=null&&String(currentMark)!==String(oldMark);
 return `<section class="overall-result-receipt"><h2>Published overall result</h2><div class="academic-signal"><span class="section-kicker">CURRENT OVERALL RELEASE · v${esc(current.version)}</span><h3 class="overall-mark">${currentMark==null?'No mark in this release':esc(currentMark)}</h3><p>Published ${esc(displayDate(current.createdAt))}.${changed?' Your previous overall mark was '+esc(oldMark)+'.':''}</p></div><h3>Release history</h3><dl class="synopsis-review-fields">${versions.map((v,i)=>`<div><dt>Overall v${esc(v.version)} · ${i===0?'Current':'Earlier'}<br><small>${esc(displayDate(v.createdAt))}</small></dt><dd>${mark(v)==null?'No mark in this historical roster':esc(mark(v))}</dd></div>`).join('')}</dl><p class="hint">Stage results are available separately. This record contains only your own published overall marks.</p></section>`;
}

// An attempt retains its own decision and sealed PDF, even after resubmission.
export function studentAttemptHistory(project,esc,displayDate){
 const attempts=project.case?.attempts||[],versions=project.case?.versions||[];
 const history=project.prc?.history||[];
 return attempts.slice().reverse().map((attempt,index)=>{
   const pdf=versions.find(v=>v.id===attempt.versionId);
   const decision=history.find(h=>Number(h.attemptNo)===Number(attempt.number));
   const label=decisionLabel(decision?.decision);
   return `<article class="student-attempt-record" data-attempt="${esc(attempt.number)}"><div class="panel-title"><h3>Attempt ${esc(attempt.number)} · ${index===0?'Current':'Earlier'}</h3><span class="badge">${esc(natural(attempt.state))}</span></div><p class="muted">${esc(displayDate(attempt.submittedAt))}${pdf?' · Synopsis v'+esc(pdf.version):''}</p>
   ${pdf?`<div class="actions"><button class="secondary" data-action="preview-document" data-id="${esc(pdf.id)}">Preview synopsis v${esc(pdf.version)}</button></div>`:''}
   ${decision?`<div class="student-attempt-decision"><strong>PRC · ${esc(label)}</strong>${prcDecisionRecorder(decision,esc)}${decision.comment?`<blockquote>${esc(decision.comment)}</blockquote>`:''}<p class="muted">${esc(displayDate(decision.recordedAt))}</p></div>`:''}
   ${ordinarySynopsisFeedback(attempt,decision).map(f=>`<div class="student-attempt-feedback">${synopsisFeedback(f,esc)}</div>`).join('')}
   ${!decision&&!attempt.feedback?.length?`<p>${attempt.state==='SUBMITTED'?'Awaiting review.':'No feedback recorded for this attempt.'}</p>`:''}</article>`;
 }).join('')||'<p>Upload a PDF and submit a version for review.</p>';
}

// Shared authoritative workspace for student, faculty and academic oversight.
export function documentsUI({state,esc,displayDate,localDate,embedded=false}) {
  const w=state.documents;
  if (!w) return `<section class="panel" role="alert"><h1>Submissions could not be loaded</h1><p>${esc(state.documentError||'Try refreshing this workspace.')}</p></section>`;
  const options=(rows,label) => (rows||[]).map(r=>`<option value="${esc(r.id)}">${esc(label(r))}</option>`).join('');
  let governance='';
  if(w.operationalAdmin) {
    const o=w.options, from='', until='';
    governance=`<details class="panel offering-task"><summary>Create offering</summary><p class="muted">Enter the offering settings approved by the HOD. Existing submissions retain their original requirements.</p><form data-form="configure-instruction" class="form-grid">
    <div><label for="curriculumTypeId">Existing curriculum type</label><select name="curriculumTypeId" id="curriculumTypeId" required>${options(o.types,r=>r.label)}</select></div>
    <div><label for="cycleId">Academic cycle</label><select name="cycleId" id="cycleId" required>${options(o.cycles,r=>r.code.replace(/^DEMO-/,'Academic cycle '))}</select></div>
    <div><label for="offeringSemester">Eligible semester</label>${state.management?.semesters.length?`<select name="semester" id="offeringSemester" required><option value="">Choose the student semester</option>${state.management.semesters.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>`:'<input name="semester" id="offeringSemester" required maxlength="80"><p>Use the same semester recorded for eligible students in Academic setup.</p>'}</div>

    <div><label for="projectPolicyId">Approved project policy</label><select name="projectPolicyId" id="projectPolicyId" required>${options(o.projectPolicies,r=>r.label||r.project_type.toLowerCase()+' project policy')}</select></div>
    <div><label for="teamPolicyId">Approved team policy</label><select name="teamPolicyId" id="teamPolicyId" required>${options(o.teamPolicies,r=>(r.label||'Team formation policy')+' · '+r.size_mode.toLowerCase())}</select></div>
    <div><label for="visibleFrom">Offering and registration open</label><input type="datetime-local" name="visibleFrom" id="visibleFrom" value="${from}" required></div>
    <div><label for="visibleUntil">Offering and registration close</label><input type="datetime-local" name="visibleUntil" id="visibleUntil" value="${until}" required></div>
    <div data-synopsis-field><label for="submissionOpensAt">Synopsis submissions open</label><input type="datetime-local" name="submissionOpensAt" id="submissionOpensAt" value="${from}" required></div>
    <div data-synopsis-field><label for="submissionClosesAt">Synopsis submissions close</label><input type="datetime-local" name="submissionClosesAt" id="submissionClosesAt" value="${until}" required></div>
    <div data-synopsis-field><label for="maxBytes">Maximum PDF size</label><select name="maxBytes" id="maxBytes" required><option value="">Choose an approved limit</option><option value="524288">512 KB</option><option value="1048576">1 MB</option><option value="2097152">2 MB</option></select></div>
    <div class="wide"><label class="check"><input type="checkbox" name="requiresSynopsis"> Synopsis is required by the department</label><p>Configure additional document names and responsibilities in Academic setup.</p></div>
    <div data-synopsis-field><label><input type="checkbox" name="facultyApprovalEnabled"> Assigned faculty may formally approve synopsis</label></div><div><label><input type="checkbox" name="teamCreationEnabled"> Allow student team creation</label></div>
    <div class="wide"><label for="instructionReason">Instruction note (optional)</label><input name="reason" id="instructionReason" maxlength="500"></div><button type="submit" class="primary" ${[o.types,o.cycles,o.projectPolicies,o.teamPolicies].every(rows=>rows?.length)?'':'disabled'}>Save offering</button>${[o.types,o.cycles,o.projectPolicies,o.teamPolicies].every(rows=>rows?.length)?'':'<p class="notice wide">Complete the cycle, curriculum type, project policy and team rules in Academic setup first.</p>'}</form></details>`;
  }
  if(w.manager || w.operationalAdmin) governance+=`<details class="panel offering-task"><summary>Offering configuration history</summary>${w.instructions.length?w.instructions.map(i=>`<article class="project-card"><h3>${esc(i.offeringLabel)}</h3><p>${i.approval_source==='EXTERNAL_INSTRUCTION'?'External HOD instruction · recorded ':'Authorized '}${displayDate(i.approved_at)} · ${i.offering_id?'Configured':'Ready for Admin configuration'}</p><details><summary>Approved configuration</summary><dl class="profile-grid"><div><dt>Offering</dt><dd>${esc(i.offeringLabel)}</dd></div><div><dt>Academic cycle</dt><dd>${esc(i.cycleLabel)}</dd></div><div><dt>Semester / cohort</dt><dd>${esc(i.configuration.semester.replace(/SYNTHETIC-SEM-?(\d+)/g,'Semester $1'))}</dd></div><div><dt>Submission deadline</dt><dd>${displayDate(i.configuration.submissionClosesAt)}</dd></div></dl></details>${w.operationalAdmin&&!i.offering_id?`<button class="primary" data-action="configure-offering" data-id="${i.id}">Configure offering</button>`:''}</article>`).join(''):'<p>No instructions in your authorized scope.</p>'}</details>`;
  const visible=state.projectId?w.projects.filter(p=>p.id===state.projectId):w.projects;
  const projects=visible.map(p=>{
    const c=p.case, pending=c?.attempts.at(-1), synopsis=p.requirements?.find(r=>r.key==='SYNOPSIS'), canUpload=uploadAllowed(p)&&(c?.state!=='CHANGES_REQUESTED'||synopsis?.allowRevisions!==false);
    const direct=state.role==='Faculty'&&state.guideFinalCorrections?.project?.projectId===p.id?state.guideFinalCorrections.project:null;
    const savedVersion=canUpload&&c?.versions.some(v=>!c.attempts.some(a=>a.versionId===v.id));
    const nextTask=state.role==='Student'?(savedVersion?'Submit the saved PDF version for faculty review.':canUpload?(c?.state==='CHANGES_REQUESTED'?'Read the feedback, then upload your revised synopsis.':'Upload a PDF synopsis.'):
      pending?.state==='SUBMITTED'?'Your synopsis is awaiting faculty review.':''):
      state.role==='Faculty'&&p.canReview&&pending?.state==='SUBMITTED'?'Review the submitted synopsis and record your decision.':'';
    const synopsisReviewForm=p.canReview&&pending?.state==='SUBMITTED'?`<form data-form="review-synopsis" data-project="${p.id}" data-attempt="${pending.id}" data-version="${c.version}"><label for="feedback-${p.id}">Faculty feedback</label><textarea name="comment" id="feedback-${p.id}" maxlength="4000" required></textarea><label for="decision-${p.id}">Review decision</label><select name="decision" id="decision-${p.id}"><option value="COMMENT">Record feedback</option>${p.prc?.committeeWorkflow||synopsis?.allowChanges===false?'':'<option value="REQUEST_CHANGES">Request changes</option>'}${!p.prc?.committeeWorkflow&&p.requirement.facultyApprovalEnabled?'<option value="APPROVE">Approve synopsis</option>':''}</select><div class="actions"><button class="primary" type="submit">Record feedback and decision</button></div></form>`:'';
    const currentVersion=c?.versions?.find(v=>v.id===pending?.versionId);
    const currentReviewRecord=state.role==='Faculty'&&pending?`<section class="faculty-current-evidence" aria-label="Current synopsis evidence"><div class="faculty-evidence-heading"><div><span class="section-kicker">CURRENT SYNOPSIS EVIDENCE</span><h2>Attempt ${esc(pending.number)}${currentVersion?' · Version '+esc(currentVersion.version):''}</h2><p class="muted">${esc(natural(pending.state))}${pending.submittedAt?' · '+esc(displayDate(pending.submittedAt)):''}</p></div>${currentVersion?`<button class="secondary" data-action="preview-document" data-id="${esc(currentVersion.id)}">Open submitted PDF</button>`:'<p>Submitted version unavailable.</p>'}</div>${synopsisReviewForm}</section>`:'';
    const titleTag=embedded&&['Student','Faculty','HOD'].includes(state.role)?'h1':'h2';
    return `<section class="panel ${state.role==='Student'?'student-academic-record':state.role==='Faculty'?'faculty-academic-record':''}" data-search-record="${esc(p.title)}" data-review-status="${c?.state||'DRAFT'}"><div class="panel-title"><div><div class="eyebrow">Project workspace</div><${titleTag}>${esc(p.title)}</${titleTag}></div><span class="badge">Synopsis: ${esc(natural(documentState(p)))}</span></div>
    ${state.role==='Student'?studentRecordLead(p,state,esc,displayDate,canUpload):currentReviewRecord}
    ${state.role==='Student'?guideChoices(p,esc):prcStatus(p.prc,esc)}${state.role!=='Student'&&nextTask?`<p class="notice"><strong>Next action</strong> · ${esc(nextTask)}</p>`:''}
    ${p.overallFinalPublished?'<div class="notice">Overall final result published. Ordinary document changes and revision requests are closed; earlier evidence remains accessible.</div>':''}${p.canReopenSynopsis?`<form data-form="reopen-synopsis" data-project="${p.id}" data-offering="${p.offeringId}" data-version="${p.case.version}"><label>Further revision feedback (optional)<textarea name="comment" maxlength="4000"></textarea></label><button class="secondary">Request further synopsis revision</button></form>`:''}
    ${['Faculty','Student'].includes(state.role)&&(state.role!=='Student'||state.workspace.reviews.some(r=>r.projectId===p.id))?`<section class="section-spacer"><${state.role==='Student'?'h2':'h3'}>Reviews and results</${state.role==='Student'?'h2':'h3'}>${state.workspace.reviews.filter(r=>r.projectId===p.id).map(r=>{
      const contribution=r.assessments?.find(a=>a.facultyId===state.workspace.actor.id);
      return `<div class="row"><span>${esc(r.label)} · ${esc(natural(contribution?.state||r.state))}${r.scheduledAt?' · '+displayDate(r.scheduledAt):''}</span><button class="secondary" data-action="open-review" data-review="${esc(r.id)}">${state.role==='Student'?'View stage result':'Open assigned assessment'}</button></div>`;
    }).join('')||'<p>No assessment is available in your current responsibility.</p>'}</section>`:''}
    ${p.description?(state.role==='Student'?`<details class="student-supporting-record"><summary>Project description</summary><p class="proposal-description">${esc(p.description)}</p></details>`:`<p class="proposal-description">${esc(p.description)}</p>`):''}
    ${p.requirement?(state.role==='Student'?`<details class="student-supporting-record"><summary>Submission requirements</summary><p class="muted">PDF · maximum ${megabytes(p.requirement.maxBytes)} · ${displayDate(p.requirement.opensAt)} to ${displayDate(p.requirement.closesAt)}</p><p class="hint">Submission window: ${p.overallFinalPublished?'Closed by overall publication':esc(natural(windowState(p)))}</p></details>`:`<p class="muted">PDF · maximum ${megabytes(p.requirement.maxBytes)} · ${displayDate(p.requirement.opensAt)} to ${displayDate(p.requirement.closesAt)}</p><p class="hint">Submission window: ${p.overallFinalPublished?'Closed by overall publication':esc(natural(windowState(p)))}</p>`):''}
    ${p.canReviseProposal?`<details><summary>Revise proposal details</summary><p>Details can be revised before the first document submission or evaluation.</p><form data-form="revise-proposal" data-project="${p.id}" data-revision="${p.proposalRevision}"><label>Project title<input name="title" value="${esc(p.title)}" required maxlength="500"></label><label>Project description<textarea name="description" maxlength="10000">${esc(p.description||'')}</textarea></label><button class="primary">Save draft revision</button></form></details>`:''}
    ${p.proposalHistory?.length?`<details><summary>Proposal revision history</summary>${p.proposalHistory.map(h=>`<article><p>${displayDate(h.created_at)}</p><p>${esc(h.before_state.title)} → ${esc(h.after_state.title)}</p><p>${esc(h.after_state.description)}</p></article>`).join('')}</details>`:''}
    ${state.role==='Faculty'&&p.overallFinalPublished&&state.guideCorrectionError?`<p role="alert">Published corrections could not be loaded: ${esc(state.guideCorrectionError)}</p>`:''}${direct?`<section class="section-spacer"><h3>Published overall-result correction</h3>
    <p>The assigned Guide proposes a specific corrected overall mark. The responsible Coordinator approves or declines it. Recorded review marks do not change.</p>
    <details><summary>Request correction</summary>
    <form data-form="guide-final-correction" data-offering="${esc(direct.offeringId)}" data-project="${esc(direct.projectId)}" data-version="${esc(direct.version)}">
    <label>Student and published mark<select name="studentId" required><option value="">Choose the student whose mark needs correction</option>${direct.marks.map(row=>`<option value="${esc(row.studentId)}">${esc(row.name)} · ${esc(row.marks)}</option>`).join("")}</select></label>
    <label>Proposed corrected overall mark<input type="number" name="marks" min="0" max="${esc(direct.maxMarks||"")}" step="${direct.decimalPlaces===0?"1":"0."+"0".repeat(Math.max(0,direct.decimalPlaces-1))+"1"}" required></label>
    <label>Reason for correction<textarea name="reason" maxlength="500" required></textarea></label>
    <button class="primary">Submit correction to Coordinator</button></form></details>
    <details><summary>Request publication of already-corrected stage evidence</summary>
    <p>This does not change stage scores. A request without revised, complete stage evidence is rejected.</p>
    <form data-form="guide-stage-evidence-correction" data-offering="${esc(direct.offeringId)}" data-project="${esc(direct.projectId)}" data-version="${esc(direct.version)}">
    <label>Reason for revised release<textarea name="reason" maxlength="500" required></textarea></label>
    <button class="secondary">Request updated overall result</button></form></details>
    ${(state.guideFinalCorrections.requests||[]).map(q=>`<p>${q.type==='STAGE_EVIDENCE_OVERALL_CORRECTION'?'Already-corrected stage evidence':'Direct overall mark'} · ${(q.changes||[]).length?q.changes.map(x=>`${esc(x.studentId||'Student')}: ${esc(x.from??'—')} → ${esc(x.to??'—')}`).join('; '):'Updated source evidence (overall marks unchanged)'} · ${q.applied?'Approved and published':q.approved===false?'Declined':'Awaiting Coordinator decision'} · ${esc(q.reason)}</p>`).join("")}
    <nav class="actions" aria-label="Your published correction request pages">
      <button class="secondary" data-action="guide-correction-page" data-page="${state.guideFinalCorrections.page-1}" ${state.guideFinalCorrections.page===1?'disabled':''}>Previous requests</button>
      <span role="status">${state.guideFinalCorrections.total} requests · page ${state.guideFinalCorrections.page}</span>
      <button class="secondary" data-action="guide-correction-page" data-page="${state.guideFinalCorrections.page+1}" ${state.guideFinalCorrections.page*state.guideFinalCorrections.pageSize>=state.guideFinalCorrections.total?'disabled':''}>Next requests</button>
    </nav>
    </section>`:""}
    ${state.role==='Student'?'':guideForm(p,state,esc)}${state.role!=='Student'&&p.overallResults?.length?`<section><h3>Overall final result history</h3>${p.overallResults.map(r=>`<p>Version ${r.version} · ${displayDate(r.createdAt)} · ${Object.values(r.results).filter(v=>v!==null).map(esc).join(', ')||'No mark in this historical roster'}</p>`).join('')}</section>`:''}
    ${w.manager?`<form data-form="assign-document-reviewer" data-project="${p.id}" class="section-spacer"><label for="faculty-${p.id}">Additional synopsis reviewer (optional)</label><select id="faculty-${p.id}" name="facultyId" required><option value="">Choose an additional authorized reviewer</option>${options(w.options.faculty,r=>r.display_name)}</select><p class="hint">Guide allocation records synopsis-review responsibility. Add another faculty reviewer only when authorized.</p><button class="secondary" type="submit">Assign additional reviewer</button></form>`:''}
    ${canUpload&&state.role!=='Student'?`<form id="synopsis-submission" data-form="upload-synopsis" data-project="${p.id}" class="section-spacer"><label for="pdf-${p.id}">${p.prc?.latestDecision==='REJECT'?'Upload fresh synopsis':c?'Upload revised synopsis':'Upload synopsis'}</label><input type="file" id="pdf-${p.id}" name="file" accept="application/pdf,.pdf" required><button type="submit" class="primary">Upload PDF</button><p class="hint">Uploading preserves a version. Submit that version separately for faculty review.</p></form>`:''}
    ${c?`${state.role==='Student'?'<details class="document-archive"><summary>All uploaded document versions</summary>':'<h3>Document versions</h3>'}${c.versions.slice().reverse().map(v=>`<article class="project-card"><strong>Synopsis version ${v.version}</strong><p class="muted">${displayDate(v.createdAt)} · ${esc(v.uploadedBy)} · ${megabytes(v.bytes)}</p><div class="actions"><button class="secondary" data-action="preview-document" data-id="${v.id}">Preview v${v.version}</button><button class="quiet" data-action="download-document" data-id="${v.id}">Download v${v.version}</button></div>${canUpload&&state.role!=='Student'&&!c.attempts.some(a=>a.versionId===v.id)?`<button class="primary" data-action="submit-document" data-project="${p.id}" data-id="${v.id}" data-version="${c.version}">Submit v${v.version} for review</button>`:''}</article>`).join('')}
    ${state.role==='Student'?'</details>':''}<${state.role==='Student'?'h2':'h3'}>Submission and feedback history</${state.role==='Student'?'h2':'h3'}>${state.role==='Student'?studentAttemptHistory(p,esc,displayDate):c.attempts.slice().reverse().map(a=>`<article class="project-card"><h3>Attempt ${a.number} · ${esc(natural(a.state))}</h3><p class="muted">${displayDate(a.submittedAt)}</p>${ordinarySynopsisFeedback(a,p.prc?.history?.find(h=>Number(h.attemptNo)===Number(a.number))).map(f=>`<div>${synopsisFeedback(f,esc)}</div>`).join('')|| (p.prc?.history?.some(h=>Number(h.attemptNo)===Number(a.number))?'<p>Collective decision shown in PRC decision history.</p>':'<p>Awaiting assigned faculty feedback.</p>')}</article>`).join('')||'<p>Upload a PDF and submit a version for review.</p>'}
    ${state.role==='Faculty'?'':synopsisReviewForm}`:''}${configuredRequirementCards(p,esc,displayDate)}</section>`;
  }).join('');
  return `${embedded?'':`<div class="heading"><div><div class="eyebrow">${w.operationalAdmin?'DEPARTMENT CONFIGURATION':'ACADEMIC DOCUMENTS'}</div><h1>${w.operationalAdmin?'Academic offerings':'Submissions & reviews'}</h1><p class="muted">${w.operationalAdmin?'Maintain approved offering schedules, team rules and submission requirements.':'Read submitted work, follow feedback and keep every revision in one place.'}</p></div></div>`}${w.operationalAdmin?offeringManagement(state,esc,displayDate):''}${embedded?'':governance}${state.workspace.access.student&&!w.manager&&visible.some(p=>documentState(p)==='NOT_CONFIGURED')?'<section class="panel"><p>Your department has not published submission instructions for some projects. Published instructions and next steps will appear here.</p></section>':''}${state.projectId&&!embedded?'<button class="secondary" data-action="all-documents">All projects</button>':''}${w.operationalAdmin?'':projects||'<section class="panel"><h2>No submissions yet</h2><p>Assigned projects and submitted documents will appear here.</p></section>'}`;
}
