import {studentHome,studentProjectList} from './student-home.js';
import {workspaceFetch,commandTicket,workspaceOperation,discardLegacyPendingKeys,resetWorkspaceScope,readStudentMetadata,makeStudentMetadata} from './workspace-request.js';
import {documentReviewComment,reviewSectionRow} from './document-requirements.js';
import {courseManagement,courseStageEditor,notificationPanel,assessmentSummary,stageCorrectionPanel} from './course-management.js';
import {reviewPlanning,reviewManagement} from './coordination.js';
import {policyPayload,stageEditor,criterionRow,instructionFields} from './setup-policy.js';
import {proposalForm,projectLifecycle,studentProjectSummary,proposalPageCopy} from './proposal.js';
import {setupUI,departmentOverview,departmentRecords,leadershipWorkspace,departmentImports} from './setup.js';
import {natural,offeringProjects,pdfUploadResult,workspaceOpenError} from './workflow.js';
import {documentsUI} from './documents.js';
import {guideApproaches,guidePager,recorderInbox} from './prc.js';
import {facultyReferencePanel,openFacultyReference} from './faculty-reference.js';
const $ = (q, root = document) => root.querySelector(q);
let previewURL, previewRequest, previewWarmup, previewTimer;
function cancelPreviewRequests(){
  previewRequest?.abort();previewRequest=null;
  previewWarmup?.abort();previewWarmup=null;
  clearTimeout(previewTimer);previewTimer=null;
}
function clearPreviewImage(box){
  if(previewURL)URL.revokeObjectURL(previewURL);
  previewURL=null;
  const image=$('img',box);image.removeAttribute('src');image.hidden=true;
}
const selectedOffering = () => state.offeringId || state.workspace?.department?.offeringId;
const documentsBase = () => `/api/v1/documents/departments/${state.workspace.department.id}`;
const documentCommand = (action,body) => api(documentsBase(),'POST',{action,...body});
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state = {alias:sessionStorage.getItem('smartpro.identity'),view:'overview',workspace:null,profile:null,offerings:[],memberships:[],projects:[],staff:null,academic:null,reviewId:null,result:null,resultError:'',panelError:'',loadFailed:false,commandInProgress:false,commandReceipt:'',error:'',busy:false,generation:0,navigationPending:false,forceFullRefresh:false,studentMetadata:null};
state.role=sessionStorage.getItem('smartpro.role.'+state.alias);
let controller = new AbortController();
let deferredHomeController=null;
let renderedShellScope=null;
let startupFailed=false,uiContext={identities:[]};
try {
  const response=await workspaceFetch('/api/v1/ui/context');
  if(!response.ok)throw new Error('Workspace discovery unavailable');
  const value=await response.json();
  if(!Array.isArray(value.identities))throw new Error('Invalid workspace discovery');
  uiContext=value;
} catch {startupFailed=true;}
discardLegacyPendingKeys(sessionStorage);
if(uiContext.reviewerAuth && !uiContext.identities.includes(state.alias)){
  state.alias=null;
  state.role=null;
  sessionStorage.removeItem('smartpro.identity');
}
function csrfToken(){
  return decodeURIComponent((document.cookie.match(/(?:^|;\s*)csrftoken=([^;]*)/)||[])[1]||'');
}
function reviewerHeaders(alias){
  return uiContext.reviewerAuth ? {'X-CSRFToken':csrfToken()} : {'X-Demo-User':alias};
}
const identities=uiContext.identities.map(alias=>[alias,uiContext.people?.[alias]||alias.replaceAll('-',' '),(uiContext.responsibilities?.[alias]?.join(' · ')||'Restricted access'),(uiContext.people?.[alias]||alias).split(' ').map(p=>p[0]).slice(0,2).join('')]);
const courseSections = new Set(['prc','overview','appointments','requirements','plan','evaluation','assignments','submissions','deadlines','results','history']);
const departmentRole=()=>['Admin','HOD'].includes(state.role);
const departmentViews=new Set(['overview','documents','setup','records','courses','audit','notifications','projects','department','evaluations','appointments','imports']);
function readCourseLocation(){
  const query=new URLSearchParams(location.search);
  state.courseId=null; state.courseSection='overview'; state.courseReviewId=null; state.courseProjectId=null;
  if(departmentRole()){
    state.departmentOfferingSearch=query.get('departmentOfferingSearch')?.slice(0,120)||'';
    state.departmentAvailability=['ACTIVE','PAUSED','ARCHIVED'].includes(query.get('departmentAvailability'))?query.get('departmentAvailability'):'ALL';
    const page=name=>/^[1-9][0-9]{0,7}$/.test(query.get(name)||'')?Number(query.get(name)):1;
    state.departmentOfferingPage=page('departmentOfferingPage');
    state.appointmentPage=page('appointmentPage');
    state.leadershipPage=page('leadershipPage');
    state.leadershipSearch=typeof history.state?.leadershipSearch==='string'?history.state.leadershipSearch.slice(0,120):'';
    const view=query.get('departmentView');
    state.view=departmentViews.has(view)?view:'overview';
    state.intakeKind=query.get('recordsKind')==='FACULTY'?'FACULTY':'STUDENT';
    state.intakeQuery=typeof history.state?.intakeSearch==='string'?history.state.intakeSearch.slice(0,120):'';
    state.departmentRecordId=query.get('record');
    state.recordScope=query.get('recordsScope')==='intake'?'intake':'directory';
    state.importHistoryRequested=query.get('importHistory')==='open'||state.recordScope==='intake';
    state.leadershipCandidatesRequested=query.get('leadershipCandidates')==='open';
    state.intakePage=/^[1-9][0-9]{0,7}$/.test(query.get('recordsPage')||'')?Number(query.get('recordsPage')):1;
    state.batchPage=/^[1-9][0-9]{0,7}$/.test(query.get('batchPage')||'')?Number(query.get('batchPage')):1;
    state.staffOfferingId=state.view==='documents'?query.get('offering'):null;
    if(state.view!=='courses')return;
  }else if(state.role!=='Coordinator'||!uiContext.courseManagement)return;
  if(state.role==='Coordinator'&&['audit','notifications'].includes(query.get('coordinatorView'))){
    state.view=query.get('coordinatorView');return;
  }
  state.view='courses';
  state.courseId=query.get('offering');
  const section=query.get('section');
  if(courseSections.has(section))state.courseSection=section;
  if(state.courseId){state.courseReviewId=query.get('assessment');state.courseProjectId=query.get('project');}
  state.queueQuery=query.get('q')?.slice(0,120)||'';
  state.queueStatus=['all','unassigned','in-progress','published'].includes(query.get('status'))?query.get('status'):'all';
  state.queuePage=/^[1-9][0-9]{0,7}$/.test(query.get('page')||'')?Number(query.get('page')):1;
  state.prcQuery=query.get('prcQ')?.slice(0,120)||'';
  state.prcFilter=['all','awaiting','modification','rejected','approved','outstanding'].includes(query.get('prcState'))?query.get('prcState'):'all';
  state.prcSort=query.get('prcSort')==='title'?'title':'recent';
  state.prcPage=/^[1-9][0-9]{0,7}$/.test(query.get('prcPage')||'')?Number(query.get('prcPage')):1;
   state.finalRevisionPageNumber=/^[1-9][0-9]{0,7}$/.test(query.get('correctionPage')||'')?Number(query.get('correctionPage')):1;
   state.finalRevisionAnchor=query.get('correctionAnchor')||null;
}
function writeCourseLocation(replace=false){
  const url=new URL(location.href);
  for(const key of ['offering','section','assessment','project','q','status','page','correctionPage','correctionAnchor','prcQ','prcState','prcSort','prcPage','coordinatorView'])url.searchParams.delete(key);
  if(state.role==='Coordinator'&&['audit','notifications'].includes(state.view))url.searchParams.set('coordinatorView',state.view);
  for(const key of ['departmentView','recordsKind','recordsSearch','recordsPage','batchPage','recordsScope','departmentOfferingSearch','departmentAvailability','departmentOfferingPage','appointmentPage','leadershipPage','record','importHistory','leadershipCandidates'])url.searchParams.delete(key);
  if(departmentRole()){
    if(state.view!=='overview')url.searchParams.set('departmentView',state.view);
    if(state.departmentOfferingSearch)url.searchParams.set('departmentOfferingSearch',state.departmentOfferingSearch);
    if(state.departmentAvailability&&state.departmentAvailability!=='ALL')url.searchParams.set('departmentAvailability',state.departmentAvailability);
    if(state.departmentOfferingPage>1)url.searchParams.set('departmentOfferingPage',state.departmentOfferingPage);
    if(state.appointmentPage>1)url.searchParams.set('appointmentPage',state.appointmentPage);
    if(state.leadershipPage>1)url.searchParams.set('leadershipPage',state.leadershipPage);
    if(state.view==='records'&&state.departmentRecordId)url.searchParams.set('record',state.departmentRecordId);
    if(state.recordScope==='intake')url.searchParams.set('recordsScope','intake');
    if(['records','imports'].includes(state.view)&&state.importHistoryRequested)url.searchParams.set('importHistory','open');
    if(['overview','appointments'].includes(state.view)&&state.leadershipCandidatesRequested)url.searchParams.set('leadershipCandidates','open');
    if(state.intakeKind==='FACULTY')url.searchParams.set('recordsKind','FACULTY');
    if(state.intakePage>1)url.searchParams.set('recordsPage',state.intakePage);
    if(state.batchPage>1)url.searchParams.set('batchPage',state.batchPage);
    if(state.view==='documents'&&state.staffOfferingId)url.searchParams.set('offering',state.staffOfferingId);
  }
  if((state.role==='Coordinator'||departmentRole())&&state.view==='courses'&&state.courseId){
    url.searchParams.set('offering',state.courseId);
    url.searchParams.set('section',state.courseSection||'overview');
    if(state.courseReviewId)url.searchParams.set('assessment',state.courseReviewId);
    if(state.courseProjectId)url.searchParams.set('project',state.courseProjectId);
    if(state.queueQuery)url.searchParams.set('q',state.queueQuery);
    if(state.queueStatus&&state.queueStatus!=='all')url.searchParams.set('status',state.queueStatus);
    if(state.queuePage>1)url.searchParams.set('page',state.queuePage);
    if(state.prcQuery)url.searchParams.set('prcQ',state.prcQuery);
    if(state.prcFilter&&state.prcFilter!=='all')url.searchParams.set('prcState',state.prcFilter);
    if(state.prcSort==='title')url.searchParams.set('prcSort','title');
    if(state.prcPage>1)url.searchParams.set('prcPage',state.prcPage);
    if(state.courseSection==='results'&&state.finalRevisionPageNumber>1)url.searchParams.set('correctionPage',state.finalRevisionPageNumber);
    if(state.courseSection==='results'&&state.finalRevisionAnchor)url.searchParams.set('correctionAnchor',state.finalRevisionAnchor);
  }
  const intakeSearch=departmentRole()?state.intakeQuery||'':'';
  const leadershipSearch=departmentRole()?state.leadershipSearch||'':'';
  if(url.href!==location.href||intakeSearch!==(history.state?.intakeSearch||'')||leadershipSearch!==(history.state?.leadershipSearch||'')){
    history[replace?'replaceState':'pushState']({intakeSearch,leadershipSearch},'',url);
  }
}
const personalRole=()=>['Student','Faculty'].includes(state.role);
function readWorkLocation(){
  if(!personalRole())return;
  const query=new URLSearchParams(location.search),view=query.get('work');
  const views=state.role==='Student'?['documents','results','teams','projects','history','enrollment','audit','notifications']:['documents','evaluations','results','audit','notifications'];
  state.view=views.includes(view)?view:'overview';
  if(state.role==='Student'){
    state.offeringId=query.get('studentOffering')||null;
    state.homeProjectId=query.get('homeProject')||null;
    state.homeProjectCursor=query.get('homeCursor')||null;
    state.homeOfferingCursor=query.get('homeOfferingCursor')||null;
  }
  state.projectId=query.get('workProject');
  state.reviewId=query.get('workReview');
  state.workQuery=query.get('workSearch')?.slice(0,120)||'';
  state.workPage=/^[1-9][0-9]{0,8}$/.test(query.get('workPage')||'')?Number(query.get('workPage')):1;
  state.workOffering=query.get('workOffering')||'';
   state.guideCorrectionPage=/^[1-9][0-9]{0,7}$/.test(query.get('guideCorrectionPage')||'')?Number(query.get('guideCorrectionPage')):1;
   state.guideCorrectionAnchor=query.get('guideCorrectionAnchor')||null;
}
function writeWorkLocation(replace=false){
  const url=new URL(location.href);
  for(const key of ['work','workProject','workReview','workSearch','workPage','workOffering','guideCorrectionPage','guideCorrectionAnchor'])url.searchParams.delete(key);
  if(state.role==='Student'&&state.offeringId)url.searchParams.set('studentOffering',state.offeringId);
  else url.searchParams.delete('studentOffering');
  for(const key of ['homeProject','homeCursor','homeOfferingCursor'])url.searchParams.delete(key);
  if(state.role==='Student'){
    if(state.homeProjectId)url.searchParams.set('homeProject',state.homeProjectId);
    if(state.view==='overview'&&state.homeOfferingCursor)url.searchParams.set('homeOfferingCursor',state.homeOfferingCursor);
    if(state.view==='overview'&&state.homeProjectCursor)url.searchParams.set('homeCursor',state.homeProjectCursor);
  }
  if(personalRole()&&state.view!=='overview')url.searchParams.set('work',state.view);
  if(personalRole()&&['documents','evaluations','results'].includes(state.view)){
    url.searchParams.set('work',state.view);
    if(state.projectId)url.searchParams.set('workProject',state.projectId);
    if(state.reviewId&&state.view!=='documents')url.searchParams.set('workReview',state.reviewId);
    if(state.workQuery)url.searchParams.set('workSearch',state.workQuery);
    if(state.workPage>1)url.searchParams.set('workPage',state.workPage);
     if(state.view==='documents'&&state.projectId&&state.guideCorrectionPage>1)url.searchParams.set('guideCorrectionPage',state.guideCorrectionPage);
     if(state.view==='documents'&&state.projectId&&state.guideCorrectionAnchor)url.searchParams.set('guideCorrectionAnchor',state.guideCorrectionAnchor);
    if(state.role==='Student'&&state.workOffering)url.searchParams.set('workOffering',state.workOffering);
  }
  if(url.href!==location.href)history[replace?'replaceState':'pushState'](null,'',url);
}

const brand = '<div class="brand"><span class="brand-mark">S</span><span>SMART-PRO<small>DEPARTMENT WORKSPACE</small></span></div>';
const badge = (text, color = '') => `<span class="badge ${color}">${esc(text)}</span>`;
const empty = (title, text) => `<div class="empty"><span class="pill-icon">◇</span><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;
const button = (label, action, extra = '', kind = 'primary') => `<button class="${kind}" data-action="${action}" ${extra}>${esc(label)}</button>`;
const option = (id, label, selected) => `<option value="${esc(id)}" ${String(id) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`;
const field = (label, name, value = '', type = 'text', more = '') => `<div><label for="${name}">${esc(label)}</label><input id="${name}" name="${name}" type="${type}" value="${esc(value)}" ${more}></div>`;
let reasonSequence = 0;
const reason = () => {
  const id = 'reason-'+(++reasonSequence);
  return `<div class="wide"><label for="${id}">Note (optional)</label><input id="${id}" name="reason" maxlength="500" placeholder="Additional context, if useful"></div>`;
};
const deptBase = () => `/api/v1/academic/departments/${state.workspace.department.id}`;
const staffBase = () => `/api/v1/staff/departments/${state.workspace.department.id}`;
const staffOffering = () => state.staff?.results.find(o=>o.id===state.staffOfferingId) || state.staff?.results[0];
const currentReview = () => state.workspace?.reviews.find(r => r.id === state.reviewId);
const displayDate = value => value ? new Date(value).toLocaleString(undefined, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '—';
const localDate = value => { const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0,16); };

async function api(path, method = 'GET', body, context = {alias:state.alias,role:state.role,signal:controller.signal}) {
  const headers = {Accept:'application/json',...reviewerHeaders(context.alias)};
  if(context.role)headers['X-Smartpro-Role']=context.role;
  const privateCommand=path.endsWith('/me/telegram')||path.endsWith('/intake')||path.includes('/records/')||path.endsWith('/appointment-candidates')||path.endsWith('/leadership')&&body?.action==='HISTORY';
  const write=method!=='GET';
  let ticket;
  if(write){
    if(!(body instanceof FormData))headers['Content-Type']='application/json';
    ticket=await commandTicket({storage:sessionStorage,alias:context.alias,role:context.role,method,path,body,
      explicitKey:context.key,privateCommand});
    headers['Idempotency-Key']=ticket.key;
  }
  const response = await workspaceFetch(path, {method,headers,signal:context.signal,body:body === undefined || body instanceof FormData ? body : JSON.stringify(body)});
  let value;
  try { value=await response.json(); }
  catch (cause) {
    if(cause.name==='AbortError')throw cause;
    const error=new Error(write?'The command response could not be confirmed. Check the saved record before resubmitting.':'The service could not complete this request. Please try again.');
    if(write)error.commandOutcome='unknown';
    error.status=response.status;
    throw error;
  }
  if(write&&response.status<500)ticket.settle();
  if (!response.ok) {
    const error = new Error(value.detail?.message || `Request rejected (${response.status})`);
    error.status = response.status;
    error.serverMessage = value.detail?.message;
    error.projectionUnavailable=value.projectionUnavailable===true;
    if(response.status===400)error.message='Check the required details, file and configured dates, then try again.';
    if(response.status===403)error.message='This action is not available for your current responsibility or assignment. Refresh to check your access.';
    if(response.status===409&&![
      'Appoint a replacement or pause the offering before removing its last coordinator',
      'Appoint a course coordinator before activation'
    ].includes(error.message))error.message='This item changed while you were working. Refresh it, review the latest details and try again. Saved work is preserved.';
    if(response.status>=500){error.message=write?'The command outcome could not be confirmed. Check the saved record before retrying the exact same action.':'This service is temporarily unavailable. Retry to load the latest records.';if(write)error.commandOutcome='unknown';}
    throw error;
  }
  return value;
}

async function load({reuseWorkspace=false}={}) {
  if(!state.alias)return;
  const generation = state.generation;
  const context = {alias:state.alias,role:state.role,signal:controller.signal};
  const get = path => api(path,'GET',undefined,context);
  const w = reuseWorkspace && state.workspace && !state.workspace.chooseRole && state.workspace.activeRole===state.role
    ? state.workspace : await get('/api/v1/workspace');
  if (generation !== state.generation) return;
  if(w.chooseRole){state.studentMetadata=null;state.workspace=w;return;}
  const previousRole=state.role;
  state.role=w.activeRole||state.role;
  context.role=state.role;
  if(!reuseWorkspace||state.role!=='Student'||!w.enrolled||!w.access.student||w.access.admin)state.studentMetadata=null;
  const metadataContext={alias:state.alias,role:state.role,generation,actorId:w.actor.id,departmentId:w.department?.id};
  const metadata=reuseWorkspace?readStudentMetadata(state.studentMetadata,metadataContext):null;
  if(!previousRole&&personalRole()&&['work','studentOffering'].some(key=>new URLSearchParams(location.search).has(key)))readWorkLocation();
  if(!previousRole&&(departmentRole()||state.role==='Coordinator'))readCourseLocation();
  const next = {prcOverview:null,committeeUnavailable:false,prcError:'',departmentRecord:null,appointmentCandidates:null,directoryListing:null,intakeListing:null,intakeTargets:null,courses:null,courseDetail:null,courseEvaluationQueue:null,courseEvaluationError:'',finalRevisionListing:null,guideCorrectionError:'',workListing:null,workOfferingError:'',courseDocumentListing:null,courseNotifications:null,guideFinalCorrections:null,reviewManagement:null,requirementManagement:null,assignmentManagement:null,configurationManagement:null,management:null,proposalConfig:null,proposalError:'',documentError:'',documents:null,setup:null,workspace:w,profile:null,offerings:[],memberships:[],projects:[],staff:null,academic:null,result:null,resultError:'',panelHistory:null,panelError:'',loadFailed:false,error:''};
  next.homeProjection=null;
  next.homeOverview=null;
  next.studentHomeSelection=null;
  next.facultyProjection=null;
  Object.assign(next,{directoryError:'',intakeError:'',intakeTargetError:'',facultyPanelError:'',guideRequestsError:''});
  // Home owns a bounded current-status projection. Older schemas retain the
  // existing path; a failed authorized read is not mistaken for missing data.
  if(state.role==='Student'&&state.view==='overview'&&w.enrolled&&w.access.student&&!w.access.admin&&uiContext.courseManagement){
    try{
      const preferred=state.offeringId||w.department?.offeringId;
      const params=new URLSearchParams({overview:'1'});
      if(state.homeOfferingCursor)params.set('offeringCursor',state.homeOfferingCursor);
      if(preferred)params.set('preferredOffering',preferred);
      if(state.homeProjectId)params.set('preferredProject',state.homeProjectId);
      if(state.homeProjectCursor)params.set('projectCursor',state.homeProjectCursor);
      const home=await get('/api/v1/me/student-home'+(params.size?'?'+params:''));
      if(generation!==state.generation)return;
      if(Array.isArray(home.cards)){
        Object.assign(next,{profile:home.profile,offerings:home.cards.map(c=>c.offering),homeOverview:home,
          studentMetadata:null,homeProjection:{notificationsStarted:false}});
        Object.assign(state,next);return;
      }
      const summary=home.summary;
      Object.assign(next,{profile:home.profile,offerings:home.offerings,offeringId:home.offeringId,
        memberships:home.memberships,projects:home.projects,documents:summary?{projects:[summary]}:null,
        reviewId:w.reviews.find(r=>r.id===state.reviewId)?.id||w.reviews[0]?.id||null,
        studentMetadata:makeStudentMetadata(metadataContext,home.profile,home.offerings),
        homeProjection:{notificationsStarted:false}});
      next.offerings=[...next.offerings].sort((a,b)=>a.id===next.offeringId?-1:b.id===next.offeringId?1:0);
      if(Object.hasOwn(home,'selectedProjectId')){
        next.studentHomeSelection={offeringSelection:home.offeringSelection,projectSelection:home.projectSelection,
          projectPage:home.projectPage,offeringPage:home.offeringPage};
        next.homeProjectId=home.selectedProjectId;
        if(home.offeringSelection==='unavailable')next.homeProjectCursor=null;
      }
      Object.assign(state,next);
      if(next.studentHomeSelection)writeWorkLocation(true);
      return;
    }catch(error){
      if(error.status!==503||!error.projectionUnavailable)throw error;
    }
  }
  // Resolve the role first, then load independent panels together.
  const staffCourse=['Coordinator','HOD'].includes(state.role)&&state.view==='courses';
  const workBrowser=personalRole()||state.role==='HOD'&&state.view==='documents';
  const assessmentEvidence=w.reviews.find(r=>r.id===state.reviewId)?.projectId;
  const courseDocuments=['assignments','submissions'].includes(state.courseSection);
  const coursePage=staffCourse&&state.courseId&&['assignments','submissions','plan','results','deadlines'].includes(state.courseSection);
  const selectedEvidence=state.role==='Student'&&state.view==='results'?null:staffCourse?(state.courseReviewId?w.reviews.find(r=>r.id===state.courseReviewId)?.projectId:
    (['evaluation','prc'].includes(state.courseSection)||courseDocuments)?state.courseProjectId:null):workBrowser?
    (state.view==='documents'?state.projectId:['evaluations','results'].includes(state.view)?assessmentEvidence:null):null;
  const loadProjects=async()=>{
    if(state.role==='Student'&&state.view==='results')return;
    if(state.role==='Student'&&state.view==='documents'){
      // Project evidence and the authorized listing have their own scope.
      // Offering options are an optional filter, not a prerequisite for reading.
      if(w.enrolled&&!state.projectId){
        try{next.offerings=metadata?metadata.offerings:(await get('/api/v1/me/curriculum-offerings')).results;}
        catch(error){if(error.name==='AbortError')throw error;next.workOfferingError=error.message;}
      }
      return;
    }
    if (w.access.student && w.enrolled && !w.access.admin) {
      // Reuse only short-lived, in-memory details for navigation, never after a write.
      // Memberships and projects always come from authorized server requests.
      const [profile,offerings,memberships] = await Promise.all([
        metadata ? Promise.resolve(metadata.profile) : get('/api/v1/me/profile'),
        metadata ? Promise.resolve({results:metadata.offerings}) : get('/api/v1/me/curriculum-offerings'),
        get('/api/v1/me/memberships')
      ]);
      if(!metadata)next.studentMetadata=makeStudentMetadata(metadataContext,profile,offerings.results);
      next.profile = profile;
      next.offerings = offerings.results;
      next.offeringId = offerings.results.some(o=>o.id===state.offeringId)?state.offeringId:(offerings.results.find(o=>o.id===w.department?.offeringId)?.id||offerings.results[0]?.id);
      next.offerings=[...next.offerings].sort((a,b)=>a.id===next.offeringId?-1:b.id===next.offeringId?1:0);
      next.memberships = memberships.results.filter(m => m.offeringId === next.offeringId);
      if(next.offeringId&&state.view==='projects'){try{next.proposalConfig=await get(`/api/v1/curriculum-offerings/${next.offeringId}/proposal`);}catch(error){next.proposalError=error.message;}}
      next.projects=state.view==='history'?(await get('/api/v1/me/projects')).results:next.offeringId?(await get('/api/v1/me/projects?offeringId='+next.offeringId)).results:[];
    } else if(w.access.admin||w.access.faculty) {
      next.projects=w.assignedProjects;
    }
  };
  const loadDocuments=async()=>{
    if(state.role==='Student'&&state.view==='overview')return;
    if (w.department&&(selectedEvidence||workBrowser&&state.view==='documents'||coursePage||state.role==='Admin'&&state.view==='documents')) {
      const base=`/api/v1/documents/departments/${w.department.id}`;
      try {
        if(selectedEvidence)next.documents=await get(`${base}?project=${encodeURIComponent(selectedEvidence)}`);
        else if(state.role==='Admin')next.documents=await get(`${base}?configuration=1`);
        else {
          const filters=new URLSearchParams({listing:'1',q:staffCourse?state.queueQuery||'':state.workQuery||'',page:staffCourse?state.queuePage||1:state.workPage||1});
          if(staffCourse)filters.set('offering',state.courseId);
          else if(state.role==='Student'&&state.workOffering)filters.set('offering',state.workOffering);
          const listing=await get(`${base}?${filters}`);
          if(staffCourse){next.courseDocumentListing=listing;next.queuePage=listing.page;}
          else{next.workListing=listing;next.workPage=listing.page;}
        }
      }catch(error){if(error.name==='AbortError')throw error;next.documents=null;next.documentError=error.message;}
    }
  };
  const loadSetup=async()=>{
    if(!departmentRole()||['audit','notifications'].includes(state.view))return;
    const base=`/api/v1/staff/departments/${w.department.id}`;
    if(['overview','appointments'].includes(state.view)){
      // The paginated leadership read includes current leadership, so avoid
      // reconstructing all setup options and then fetching leadership again.
      try{
        next.setup={leadership:await api(base+'/leadership','POST',{
          action:'HISTORY',page:state.leadershipPage||1,q:state.leadershipSearch||''
        },context)};
        return;
      }catch(error){
        if(error.status!==503)throw error;
      }
    }
    if(state.role==='Admin'&&['records','imports'].includes(state.view)){
      if(state.view==='records'&&state.departmentRecordId){
        next.departmentRecord=await get(base+'/records/'+encodeURIComponent(state.departmentRecordId));
        return;
      }
      try{next.setup=await get(base+'/setup?scope=records');}
      catch(error){if(error.status!==403)throw error;return;}
      if(!next.setup?.intake)return;
      const filters={kind:state.intakeKind||'STUDENT',q:state.intakeQuery||'',page:state.intakePage||1};
      const intakeMode=state.view==='records'&&state.recordScope==='intake';
      const read=async(fn,field,errorField)=>{
        try{next[field]=await fn();}
        catch(error){if(error.name==='AbortError'||error.status===401||error.status===403)throw error;next[errorField]=error.message;}
      };
      const list=()=>api(base+'/intake','POST',{action:'LIST',...filters,q:intakeMode?filters.q:'',page:intakeMode?filters.page:1,batchPage:state.batchPage||1},context);
      const directory=()=>api(base+'/intake','POST',{action:'DIRECTORY',...filters},context);
      if(state.view==='imports'){
        if(state.importHistoryRequested)await read(list,'intakeListing','intakeError');
      }else if(!intakeMode){
        await Promise.all([read(directory,'directoryListing','directoryError'),
          state.importHistoryRequested&&read(list,'intakeListing','intakeError')]);
      }else{
        await read(list,'intakeListing','intakeError');
        if(next.intakeListing?.records.length)await read(()=>api(base+'/intake','POST',{
          action:'DIRECTORY',kind:filters.kind,q:state.targetQuery||'',page:state.targetPage||1
        },context),'intakeTargets','intakeTargetError');
      }
      return;
    }
    if((w.access.operations||w.access.admin)&&state.role!=='Coordinator'){
      try{next.setup=await get(base+'/setup?intake=metadata');}
      catch(error){if(error.status!==403)throw error;next.setup=null;}
    }
  };
  const loadCandidates=async()=>{
    if(departmentRole()&&(['overview','appointments'].includes(state.view)&&state.leadershipCandidatesRequested||state.role==='Admin'&&state.view==='courses'&&state.courseId&&state.courseSection==='appointments')){
      try{
        next.appointmentCandidates=await appointmentCandidates(w.department.id,context);
      }catch(error){if(error.status!==503)throw error;}
    }
  };
  const loadCourses=async()=>{
    if(['audit','notifications','records','imports','department','projects','appointments'].includes(state.view))return;
    if(uiContext.courseManagement){
      if(['HOD','Admin','Coordinator'].includes(state.role)){
        const catalog=`/api/v1/courses/departments/${w.department.id}`;
        if(departmentRole()){
          const filters=new URLSearchParams({page:state.departmentOfferingPage||1,q:state.departmentOfferingSearch||'',
            availability:state.departmentAvailability||'ALL',appointmentPage:state.appointmentPage||1});
          const selected=state.view==='courses'?state.courseId:state.view==='documents'?state.staffOfferingId:null;
          if(selected)filters.set('selected',selected);
          try{next.courses=await get(`${catalog}?${filters}`);}
          catch(error){if(error.status!==503)throw error;}
        }
        if(!next.courses)next.courses=await get(catalog);
        if(w.access.operations)next.management=next.courses.page?next.courses:
          await get(`/api/v1/staff/departments/${w.department.id}/offering-management`);
        const offeringId=state.courseId;
        if(!offeringId||!next.courses.offerings.some(o=>o.id===offeringId))return;
        const base=`/api/v1/courses/offerings/${offeringId}`;
        const detail=get(base+'/details').then(value=>{next.courseDetail=value;});
         const revisions=async()=>{if(state.courseSection==='results'){const value=await get(base+'/final-revisions?'+new URLSearchParams({page:state.finalRevisionPageNumber||1,...(state.finalRevisionAnchor?{anchor:state.finalRevisionAnchor}:{})}));next.finalRevisionListing=value;next.finalRevisionAnchor=value.anchor;}};
        const queue=async()=>{
          if(state.role!=='Coordinator'||!(state.courseSection==='evaluation'||state.courseReviewId))return;
          const focus=state.courseReviewId&&w.reviews.find(r=>r.id===state.courseReviewId)?.projectId;
          const filters=new URLSearchParams(focus?{q:focus}:{q:state.queueQuery||'',status:state.queueStatus||'all',page:state.queuePage||1});
          try {
            next.courseEvaluationQueue=await get(`${base}/evaluation-queue?${filters}`);
            if(!focus)next.queuePage=next.courseEvaluationQueue.page;
          }
          catch(error){if(error.name==='AbortError')throw error;next.courseEvaluationError=error.message;}
        };
        await Promise.all([detail,queue()]);
         // Course authority reads may acquire coordinator-row locks. Do not
         // run the separate paginated read concurrently with offering details.
         await revisions();
        if(state.role==='Coordinator'&&state.courseSection==='prc'){
          try{
            const filters=new URLSearchParams({page:state.prcPage||1,q:state.prcQuery||'',state:state.prcFilter||'all',sort:state.prcSort||'recent'});
            next.prcOverview=await get('/api/v1/prc/offerings/'+offeringId+'?'+filters);
            try{next.prcMembers=await get('/api/v1/prc/offerings/'+offeringId+'/committee');}
            catch(error){if(error.status!==503)throw error;next.committeeUnavailable=true;}
          }
          catch(error){if(error.name==='AbortError')throw error;next.prcError=error.message;}
        }
      }
    }
    if(w.access.operations&&!next.management)next.management=await get(`/api/v1/staff/departments/${w.department.id}/offering-management`);
  };
  const staffUrl=`/api/v1/staff/departments/${w.department?.id}`;
  const loadConfiguration=async()=>{
    await Promise.all([
      state.view==='setup'&&w.access.admin&&state.role!=='Coordinator'&&get(staffUrl+'/assignment-management').then(value=>{next.assignmentManagement=value;}),
      state.view==='setup'&&w.access.operations&&get(staffUrl+'/configuration-management').then(value=>{next.configurationManagement=value;}),
      state.view==='setup'&&w.access.operations&&get(staffUrl+'/document-requirements').then(value=>{next.requirementManagement=value;}),
      w.access.admin&&state.role!=='Coordinator'&&['setup','department','projects'].includes(state.view)&&
        get(`/api/v1/academic/departments/${w.department.id}/policies`).then(value=>{next.academic=value;})
    ]);
  };
  const projects=loadProjects();
  next.facultyPanels=[];
  next.committeeInbox=null;
  next.guideRequests=null;
  next.committeeError='';
  if(!next.prcOverview)next.prcMembers=null;
  if(state.role==='Faculty'&&state.view==='overview'){
    next.facultyProjection={started:false,pending:new Set(['presentation','guide','committee'])};
  }
  if(state.view==='overview'&&uiContext.courseManagement&&state.role!=='Student')
    next.homeProjection={notificationsStarted:false};
  await Promise.all([
    projects,loadDocuments(),loadSetup(),loadCandidates(),loadCourses(),loadConfiguration(),
    uiContext.courseManagement&&(state.view==='notifications'||state.view==='overview'&&!next.homeProjection)&&get(state.view==='notifications'?'/api/v1/me/course-notifications?page=1':'/api/v1/me/course-notifications').then(value=>{next.courseNotifications=value;}),
    uiContext.courseManagement&&state.role==='Faculty'&&state.view==='documents'&&state.projectId&&get('/api/v1/me/published-corrections?'+new URLSearchParams({projectId:state.projectId,page:state.guideCorrectionPage||1,...(state.guideCorrectionAnchor?{anchor:state.guideCorrectionAnchor}:{})})).then(value=>{next.guideFinalCorrections=value;next.guideCorrectionAnchor=value.anchor;}).catch(error=>{if(error.name==='AbortError')throw error;next.guideCorrectionError=error.message;})
  ]);
  let homeProjectId;
  if(state.role==='Student'&&state.view==='overview'&&next.projects.length){
    homeProjectId=next.projects[0].id;
    try{next.documents=await get(`/api/v1/documents/departments/${w.department.id}?project=${encodeURIComponent(homeProjectId)}`);}
    catch(error){if(error.name==='AbortError')throw error;next.documents=null;next.documentError=error.message;}
  }
  const evidenceProjectId=selectedEvidence||homeProjectId;
  if(evidenceProjectId&&next.documents){
    try{
      const prc=await get('/api/v1/prc/projects/'+evidenceProjectId);
      if(state.role==='Student'&&state.view==='documents'){
        prc.historyPage=state.guideHistoryProject===evidenceProjectId?state.guideHistoryPage:1;
        try{prc.guideHistory=await get('/api/v1/prc/projects/'+evidenceProjectId+'/guide?view=history&page='+prc.historyPage);}
        catch(error){if(error.status!==503)throw error;prc.historyUnavailable=true;}
      }
      if(prc.approved&&state.role==='Student'&&state.view==='documents'){
        try{prc.guidePage=state.guidePageProject===evidenceProjectId?state.guideOptionsPage:1;prc.guideChoices=await get('/api/v1/prc/projects/'+evidenceProjectId+'/guide?page='+prc.guidePage);}
        catch(error){if(error.status!==503)throw error;}
      }
      next.documents={...next.documents,projects:next.documents.projects.map(p=>p.id===evidenceProjectId?{...p,prc}:p)};
    }catch(error){if(error.name==='AbortError')throw error;if(error.status!==503&&error.status!==403)throw error;}
  }
  if(generation!==state.generation)return;
  if((w.access.faculty||w.access.admin)&&next.documents) next.projects=[...new Map([...next.projects,...next.documents.projects].map(p=>[p.id,p])).values()];
  if(next.documents && next.offeringId && w.access.student && !w.access.admin && !selectedEvidence && state.view!=='history' && !state.openFromHistory) next.documents={...next.documents,projects:offeringProjects(next.documents.projects,next.offeringId)};
  const scopedAssessment=state.role==='Coordinator'&&state.view==='courses'&&state.courseReviewId;
  const requestedReview=scopedAssessment||state.reviewId;
  const matchedReview=w.reviews.find(r=>r.id===requestedReview&&(!scopedAssessment||
    (next.courseDetail&&next.documents?.projects.some(p=>p.id===r.projectId&&p.offeringId===state.courseId))));
  next.reviewId=matchedReview?.id||(scopedAssessment?null:w.reviews[0]?.id)||null;
  if ((scopedAssessment||state.view==='evaluations'||state.view==='results') && next.reviewId) {
    next.panelHistory=null;
    next.panelPage=state.panelReview===next.reviewId?state.panelPage||1:1;
    if(uiContext.courseManagement&&['Coordinator','Student','Faculty'].includes(state.role)){
      try{next.panelHistory=await get('/api/v1/reviews/'+next.reviewId+'/presentation-panel?page='+next.panelPage);}
      catch(error){if(error.name==='AbortError')throw error;if(error.status!==403)next.panelError=error.message;}
    }
    try{next.result=await get(`/api/v1/academic/departments/${w.department.id}/reviews/${next.reviewId}/results`);}
    catch(error){if(error.name==='AbortError')throw error;next.resultError=error.message;}
    if(w.access.admin)next.reviewManagement=await get(`/api/v1/academic/departments/${w.department.id}/reviews/${next.reviewId}/management`);
  }
  if (generation === state.generation) {
    Object.assign(state,next);
    if(!state.courseReviewId&&(next.courseEvaluationQueue||next.courseDocumentListing))writeCourseLocation(true);
  }
}

// Secondary reads belong to the exact rendered route. A new operation or
// identity transition aborts them, and only their own panel may be replaced.
function cancelDeferredHome(){
  deferredHomeController?.abort();
  deferredHomeController=null;
  const token=state.facultyProjection;
  if(token?.pending.size){
    for(const key of token.pending)state[facultyPanelSpec[key].error]='Refresh to load this panel.';
    token.pending.clear();
    token.started=true;
  }
  if(state.homeProjection){
    if(state.homeProjection.notificationsPending||!state.homeProjection.notificationsStarted)
      state.homeProjection.notificationsError='Deadlines and alerts were not loaded. Retry to check the latest records.';
    state.homeProjection.notificationsPending=false;
    state.homeProjection.notificationsStarted=true;
  }
}
const facultyPanelSpec={
  presentation:{data:'facultyPanels',error:'facultyPanelError',page:'facultyPanelPage',path:'/api/v1/me/presentation-panels',title:'Presentation assignments'},
  guide:{data:'guideRequests',error:'guideRequestsError',page:'guideInboxPage',path:'/api/v1/prc/guide-requests',title:'Guide requests'},
  committee:{data:'committeeInbox',error:'committeeError',page:'committeePage',path:'/api/v1/prc/inbox',title:'Synopsis committee'}
};
function paintFacultyPanel(key){
  const target=$('[data-faculty-panel="'+key+'"]');
  if(target){
    target.innerHTML=facultyPanelContent(key);
    target.setAttribute('aria-busy',String(state.facultyProjection?.pending.has(key)===true));
  }
}
function deferredScope(context,generation){
  const actor=state.workspace?.actor.id,department=state.workspace?.department?.id;
  const offering=selectedOffering(),project=state.projectId;
  return ()=>!context.signal.aborted&&generation===state.generation&&
    state.alias===context.alias&&state.role===context.role&&state.view==='overview'&&
    state.workspace?.actor.id===actor&&state.workspace?.department?.id===department&&
    selectedOffering()===offering&&state.projectId===project&&!state.navigationPending&&!state.busy;
}
async function loadFacultyPanel(key,token,context,current){
  const spec=facultyPanelSpec[key];
  if(!spec||!current()||state.facultyProjection!==token)return;
  const page=state[spec.page]||1;
  const owns=()=>current()&&state.facultyProjection===token&&(state[spec.page]||1)===page;
  try{
    const rows=await api(spec.path+'?page='+page,'GET',undefined,context);
    if(!owns())return;
    state[spec.data]=rows;
    state[spec.error]='';
  }catch(error){
    if(error.name==='AbortError'||!owns())return;
    state[spec.error]=error.message;
  }
  if(!owns())return;
  token.pending.delete(key);
  paintFacultyPanel(key);
}
async function refreshFacultyPanel(key,pageDelta=0){
  const token=state.facultyProjection,spec=facultyPanelSpec[key];
  if(!spec||!token?.started||token.pending.has(key)||(!pageDelta&&!state[spec.error])||
    state.role!=='Faculty'||state.view!=='overview'||state.busy||state.navigationPending||state.loadFailed)return;
  if(pageDelta){
    const page=Math.max(1,(state[spec.page]||1)+pageDelta);
    if(page===(state[spec.page]||1))return;
    state[spec.page]=page;
  }
  // A rejected command may cancel the old deferred reads without replacing
  // the authorized route. A new retry gets a fresh route-owned signal.
  if(!deferredHomeController||deferredHomeController.signal.aborted)deferredHomeController=new AbortController();
  const context={alias:state.alias,role:state.role,signal:deferredHomeController.signal};
  const current=deferredScope(context,state.generation);
  token.pending.add(key);
  paintFacultyPanel(key);
  await loadFacultyPanel(key,token,context,current);
}
function homeNotificationContent(){
  const token=state.homeProjection;
  if(token?.notificationsPending)return '<p role="status">Loading deadlines and alerts…</p>';
  if(token?.notificationsError)return `<section class="panel"><h2>Deadlines and alerts</h2><p role="status">${esc(token.notificationsError)}</p><button class="secondary" data-action="retry-home-notifications">Retry</button></section>`;
  return state.courseNotifications?.tasks?.length||state.courseNotifications?.alerts?.length?notificationPanel(state,esc,displayDate):'';
}
function paintHomeNotifications(){
  const target=$('#home-notifications');
  if(target){
    target.innerHTML=homeNotificationContent();
    target.setAttribute('aria-busy',String(Boolean(state.homeProjection?.notificationsPending)));
  }
}
async function loadHomeNotifications(token,context,current){
  if(!current()||state.homeProjection!==token||token.notificationsPending)return;
  token.notificationsStarted=true;
  token.notificationsPending=true;
  token.notificationsError='';
  paintHomeNotifications();
  try{
    const value=await api('/api/v1/me/course-notifications','GET',undefined,context);
    if(!current()||state.homeProjection!==token)return;
    state.courseNotifications=value;
  }catch(error){
    if(error.name==='AbortError'||!current()||state.homeProjection!==token)return;
    token.notificationsError=error.message;
  }
  if(!current()||state.homeProjection!==token)return;
  token.notificationsPending=false;
  paintHomeNotifications();
}
async function retryHomeNotifications(){
  const token=state.homeProjection;
  if(!token?.notificationsError||token.notificationsPending||state.view!=='overview'||state.busy||state.navigationPending||state.loadFailed)return;
  if(!deferredHomeController||deferredHomeController.signal.aborted)deferredHomeController=new AbortController();
  const context={alias:state.alias,role:state.role,signal:deferredHomeController.signal};
  await loadHomeNotifications(token,context,deferredScope(context,state.generation));
}
function startDeferredHome(){
  if(state.loadFailed||state.view!=='overview'||state.busy)return;
  const token=state.facultyProjection,notifications=state.homeProjection;
  if((!token||token.started)&&(!notifications||notifications.notificationsStarted))return;
  deferredHomeController=new AbortController();
  const context={alias:state.alias,role:state.role,signal:deferredHomeController.signal};
  const generation=state.generation;
  const current=deferredScope(context,generation);
  if(token&&!token.started&&context.role==='Faculty'){
    token.started=true;
    for(const key of Object.keys(facultyPanelSpec))void loadFacultyPanel(key,token,context,current);
  }
  if(notifications&&!notifications.notificationsStarted)void loadHomeNotifications(notifications,context,current);
}

function appointmentCandidates(departmentId,context){
  return api(`/api/v1/staff/departments/${departmentId}/appointment-candidates`,'POST',
    {q:state.candidateQuery||'',page:state.candidatePage||1},context);
}

let toastTimer;
function clearToast() {
  clearTimeout(toastTimer);
  $('#toast').textContent='';
}
function toast(text) {
  clearToast();
  $('#toast').textContent=text;
  toastTimer=setTimeout(clearToast,5000);
}

function login() {
  const available=identities.length>0;
  const title=available?(uiContext.reviewerAuth?'Your workspace':'Choose your workspace'):uiContext.reviewerAuth?'Session ended':'Access unavailable';
  $('#app').innerHTML = `<div class="entry-shell"><header class="entry-mast"><div class="brand entry-brand"><span class="record-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>SmartPro</span></div><span>Academic project management</span></header><main class="entry-main" id="main" tabindex="-1"><section class="entry-content"><h1>${title}</h1><p class="muted">${available?(uiContext.reviewerAuth?'Continue to your assigned academic responsibilities.':'Select your assigned workspace.'):uiContext.reviewerAuth?'Your session is no longer available.':'Contact your department administrator for access.'}</p>${state.error?`<div class="error" role="alert">${esc(state.error)}</div>`:''}${identities.map(([alias,name,description,initials])=>`<button class="person-option" data-action="login" data-alias="${esc(alias)}"><span class="avatar">${esc(initials)}</span><span><strong>${esc(academicText(name))}</strong><small>${esc(description)}</small></span><span aria-hidden="true">→</span></button>`).join('')}${!available&&uiContext.reviewerAuth?'<a class="entry-signin" href="/reviewer/login">Return to sign-in <span aria-hidden="true">→</span></a>':''}</section></main></div>`;
}

function navigation() {
  const access = state.workspace.access;
  const documents=['documents','▣',personalRole()?'Project work':'Submissions & reviews'];
  if(access.operations&&!access.admin)return [['overview','▦','Department Operations'],['documents','▣','Offerings'],['records','◇','Department records'],['imports','▣','Imports'],['setup','⚙','Academic setup']];
  if(state.role==='Coordinator'&&uiContext.courseManagement)return [['courses','▦','Course Management'],...(state.view==='evaluations'?[['evaluations','▤','Assessment detail']]:[]),['audit','◷','Activity & history']];
  if(state.role==='HOD'&&access.admin)return [['overview','▦','Department Governance'],['appointments','◇','Appointments'],['setup','⚙','Policy & configuration'],['projects','◇','Projects & assignments'],['department','⚙','Department settings'],['evaluations','▤','Evaluations & results'],['audit','◷','Activity & audit']];
  if (access.admin) return [['overview','▦','Overview'],['projects','◇','Projects & assignments'],['department','⚙','Department settings'],['evaluations','▤','Evaluations & results'],['audit','◷','Activity & audit']];
  if (access.student) return [['overview','▦','Home'],['documents','◇','My projects'],['teams','♧','Team'],['results','▤','Results'],['audit','◷','Activity'],['enrollment','▣','Enrollment']];
  if (access.faculty) return [['overview','▦','My responsibilities'],['documents','◇','Assigned projects'],['evaluations','▤','Assigned evaluations'],['audit','◷','My audit trail']];
  return [['overview','▦','Access status']];
}

// Top-level destinations are real links. Ordinary clicks keep the existing
// authorized navigation/abort path; modified clicks and copied URLs use normal browser behavior.
function navigationHref(view){
  const url=new URL(location.pathname,location.origin);
  if(personalRole()){
    if(view!=='overview')url.searchParams.set('work',view);
    if(state.role==='Student'){
      if(state.offeringId)url.searchParams.set('studentOffering',state.offeringId);
      if(state.homeProjectId)url.searchParams.set('homeProject',state.homeProjectId);
    }
  }else if(departmentRole()){
    if(view!=='overview')url.searchParams.set('departmentView',view);
    if(view==='courses'&&state.courseId){
      url.searchParams.set('offering',state.courseId);
      url.searchParams.set('section',state.courseSection||'overview');
    }
  }else if(state.role==='Coordinator'){
    if(view==='audit'||view==='notifications')url.searchParams.set('coordinatorView',view);
    else if(state.courseId){
      url.searchParams.set('offering',state.courseId);
      url.searchParams.set('section',state.courseSection||'overview');
      if(view==='evaluations'&&state.courseReviewId)url.searchParams.set('assessment',state.courseReviewId);
    }
  }
  return url.pathname+url.search;
}

function render() {
  if(startupFailed){$('#app').innerHTML='<main id="main" class="boot"><h1>Workspace unavailable</h1><p role="alert">Could not load your sign-in context.</p><button class="primary" data-action="startup-retry">Retry loading SmartPro</button></main>';return;}
  if(state.alias&&state.busy&&!state.workspace){$('#app').innerHTML='<main id="main" class="boot" aria-busy="true"><p role="status">Opening your workspace…</p></main>';return;}
  if (!state.alias || !state.workspace) return login();
  if(state.workspace.chooseRole)return roleChooser();
  const w = state.workspace, nav = navigation();
  if(uiContext.courseManagement)nav.push(['notifications','◷','Deadlines & alerts']);
  if(uiContext.courseManagement&&['HOD','Admin'].includes(state.role))nav.push(['courses','▦','Course Management']);
  if((w.access.operations||w.access.admin)&&state.role!=='Coordinator'&&!nav.some(n=>n[0]==='setup')) nav.push(['setup','⚙','Academic setup']);
  if ((personalRole()||state.role==='HOD'||state.documents||state.documentError) && !(state.role==='Coordinator'&&uiContext.courseManagement) && !nav.some(n=>n[0]==='documents')) nav.push(['documents','▣',personalRole()?'Project work':'Submissions & reviews']);
  const internalStudentView=state.role==='Student'&&['projects','history'].includes(state.view);
  if (!nav.some(n => n[0] === state.view)&&!internalStudentView) state.view = 'overview';
  const activeView=internalStudentView?'documents':state.view;
  const currentLabel=internalStudentView?(state.view==='projects'?'Register a project':'Project history'):nav.find(n=>n[0]===state.view)[2];
  const role=({Student:'Student',Faculty:'Faculty member',Coordinator:'Course coordinator',HOD:'Head of department',Admin:'Department administrator'})[state.role]||'Department member';
  const sectionBody = state.navigationPending
    ? '<section class="panel navigation-loading" role="status" aria-live="polite"><span class="loading-indicator" aria-hidden="true"></span><strong>Loading your selected workspace…</strong></section>'
    : state.loadFailed ? `<section class="panel" aria-labelledby="workspace-unavailable-title"><h1 id="workspace-unavailable-title">This page could not be loaded</h1><p>We could not confirm the latest records. Retry before continuing with academic work.</p>${button('Retry loading page','refresh')}</section>` : content();
  const statusBody=`${state.commandReceipt?`<section class="panel command-receipt" role="status"><strong>Change confirmed</strong><p>${esc(state.commandReceipt)}</p></section>`:''}${state.error ? `<div class="error" role="alert">${esc(state.error)}</div>` : ''}`;
  const notificationBody=!state.navigationPending&&!state.loadFailed&&state.view==='overview'&&state.homeProjection
    ? `<div id="home-notifications" aria-live="polite" aria-busy="${Boolean(state.homeProjection.notificationsPending)}">${homeNotificationContent()}</div>`
    : !state.navigationPending&&!state.loadFailed&&state.view==='overview'&&uiContext.courseManagement&&(state.courseNotifications?.tasks?.length||state.courseNotifications?.alerts?.length)?notificationPanel(state,esc,displayDate):'';
  const mainBody=`<div id="workspace-status">${statusBody}</div><div id="workspace-route">${sectionBody}</div><div id="workspace-secondary">${notificationBody}</div>`;
  // Keep the navigation/account chrome only for the identical authorized
  // identity and navigation structure. Never retain content across scope.
  const scope=JSON.stringify([state.alias,state.role,w.actor.id,w.actor.name,w.department?.id,w.department?.name,w.roleChoices,nav,uiContext.demo,uiContext.reviewerAuth]);
  const existing=$('#app > .shell'),main=existing&&$('#main',existing);
  if(existing&&main&&renderedShellScope===scope){
    for(const link of existing.querySelectorAll('aside.sidebar nav [data-go]')){
      const active=link.dataset.go===activeView;
      link.classList.toggle('active',active);
      link.href=navigationHref(link.dataset.go);
      if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
    }
    $('.workspace-menu summary span',existing).textContent=currentLabel;
    main.className='main '+(state.busy?'loading':'');
    main.setAttribute('aria-busy',String(state.busy));
    // Keep the three rendering boundaries mounted. Route loads
    // replace only route content; asynchronous resources paint their own panels.
    $('#workspace-status',main).innerHTML=statusBody;
    $('#workspace-route',main).innerHTML=sectionBody;
    $('#workspace-secondary',main).innerHTML=notificationBody;
    main.querySelector(':scope > .request-status')?.remove();
  }else{
    $('#app').innerHTML = `<div class="shell record-shell"><aside class="sidebar"><header class="topbar"><div class="record-mast-identity"><div class="brand record-brand"><span class="record-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>SmartPro</span></div><span class="record-department">${esc(academicText(w.department?.name || 'Department workspace'))}</span></div><div class="account"><span class="record-person" data-active-role="${esc(state.role||'')}"><strong>${esc(academicText(w.actor.name))}</strong><small>${role}</small></span>${w.roleChoices?.length>1?`<label class="role-switch">Working as<select id="activeRole">${w.roleChoices.map(r=>option(r,r,state.role)).join('')}</select></label>`:''}<button class="quiet" data-action="logout">Sign out</button></div></header><details class="workspace-menu" open><summary>Workspace menu <span>${esc(currentLabel)}</span></summary><nav class="nav" aria-label="Main navigation">${nav.map(([id,icon,label]) => `<a class="${activeView===id?'active':''}" href="${esc(navigationHref(id))}" data-go="${id}" ${activeView===id?'aria-current="page"':''}>${esc(label)}</a>`).join('')}</nav></details></aside><div class="main-wrap"><main id="main" tabindex="-1" class="main ${state.busy?'loading':''}" aria-busy="${state.busy}">${mainBody}</main></div></div>`;
    renderedShellScope=scope;
  }
}

function heading(eyebrow,title,subtitle) {
 return `<header class="heading"><div class="heading-copy"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1>${subtitle?`<p>${esc(subtitle)}</p>`:''}</div><div class="heading-tools">${badge(academicText(state.workspace.department?.code||'Department'))} ${button('Refresh','refresh','','secondary')}</div></header>`;
}
function stats(items) {
 return `<div class="dashboard-metrics">${items.map(([label,value,detail])=>`<div class="metric"><span class="metric-label">${esc(label)}</span><strong class="metric-value">${esc(value)}</strong>${detail?`<small>${esc(detail)}</small>`:''}</div>`).join('')}</div>`;
}
function projectCards(projects=state.projects) {
  return projects.length ? projects.map(p => {
    const reviews = state.workspace.reviews.filter(r => r.projectId === p.id);
    const submission=state.documents?.projects.find(d=>d.id===p.id);

    return `<article class="project-card" data-search-record="${esc(p.title)}" data-review-status="${submission?.case?.state||'DRAFT'}"><div class="project-top"><div><div class="eyebrow">Project proposal</div><h3>${esc(p.title)}</h3></div></div>${projectLifecycle(p,submission,reviews,esc,natural)}<div class="actions">${button('Open project','open-project',`data-project="${p.id}" aria-label="Open project: ${esc(p.title)}"`,'secondary')}${reviews.length?button('View evaluation','open-review',`data-review="${reviews[0].id}"`,'quiet'):''}</div></article>`;
  }).join('') : (state.role==='Student'?empty('Your next project starts here','Create or join a team, then submit a proposal for the selected offering.'):empty('No projects yet',state.role==='Faculty'?'Projects will appear when you are assigned as a guide, reviewer or evaluator.':'Student proposals will appear here after submission.'));
}

function activity(limit = 5) {
  return state.workspace.audit.length ? `<div class="timeline">${state.workspace.audit.slice(0,limit).map(a => `<div class="timeline-item"><small>${displayDate(a.occurred_at)}</small><p>${esc(a.action.replaceAll('_',' ').toLowerCase())}</p></div>`).join('')}</div>` : empty('A fresh start','Your authorized activity will appear here as you work.');
}

function overview(){
 const w=state.workspace;
 if(departmentRole())return departmentOverview(state,esc,heading);
 if(!w.access.student&&!w.access.faculty)return heading('ACCESS','Workspace unavailable','Contact your department administrator.')+`<section class="panel">${empty('No academic access','Your account has no current academic assignment.')}</section>`;
 if(w.access.student)return studentHome(state,{esc,heading,selectedOffering,studentOfferingContext,displayDate,academicText});
 const reviews=(w.reviews||[]).flatMap(r=>{
   const assessment=r.assessments?.find(a=>a.facultyId===w.actor.id);
   return assessment?[{review:r,assessment}]:[];
 });
 const assignments=w.assignedProjects||[];
 const rows=reviews.map(({review:r,assessment:a})=>`<tr><th scope="row"><button class="record-link" data-action="open-review" data-review="${esc(r.id)}">${esc(r.projectTitle)}</button><small>${esc(r.label)}${r.round?' · Round '+esc(r.round):''}</small></th><td data-label="Responsibility">Evaluator</td><td data-label="Current work"><span class="badge ${a.state==='FINALIZED'?'green':'amber'}">${esc(a.state==='FINALIZED'?'Finalized':a.state==='DRAFT'?'Draft contribution':natural(a.state||'Assigned'))}</span></td><td data-label="Action"><button class="secondary" data-action="open-review" data-review="${esc(r.id)}">Open assessment</button></td></tr>`).join('')+
 assignments.map(p=>`<tr><th scope="row"><button class="record-link" data-action="open-project" data-project="${esc(p.id)}">${esc(p.title)}</button></th><td data-label="Responsibility">Assigned project</td><td data-label="Current work">Open project evidence</td><td data-label="Action"><button class="secondary" data-action="open-project" data-project="${esc(p.id)}">Open project</button></td></tr>`).join('');
 return heading('FACULTY WORKSPACE','Assigned work','Open your authorized academic responsibilities.')+
  `<nav class="responsibilities faculty-register-nav" aria-label="Faculty responsibilities"><button class="secondary" data-go="documents">Assigned projects</button><button class="secondary" data-go="evaluations">Assessments</button></nav><div class="faculty-register">
  <section class="faculty-work-section" aria-labelledby="faculty-assigned-heading"><h2 id="faculty-assigned-heading">Projects and assessments</h2>${rows?`<div class="table-wrap faculty-table-wrap" role="region" aria-label="Assigned academic work"><table class="faculty-register-table"><caption>Current workspace assignments</caption><thead><tr><th scope="col">Project</th><th scope="col">Responsibility</th><th scope="col">Current work</th><th scope="col">Action</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<p class="register-empty">No project or assessment assignments in this workspace.</p>'}</section>
  ${Object.keys(facultyPanelSpec).map(key=>`<div data-faculty-panel="${key}" aria-busy="${Boolean(state.facultyProjection?.pending.has(key))}">${facultyPanelContent(key)}</div>`).join('')}</div>
  <section class="faculty-work-section faculty-activity"><div class="panel-title"><h2>Recent activity</h2><button class="quiet" data-go="audit">View history</button></div>${activity(4)}</section>`;
}
function facultyPanelContent(key){
 const spec=facultyPanelSpec[key],w=state.workspace;
 if(state.facultyProjection?.pending.has(key))
  return `<section class="faculty-work-section faculty-panel-state"><div class="panel-title"><h2>${spec.title}</h2><span class="faculty-panel-loading" role="status">Loading…</span></div></section>`;
 if(state[spec.error])
  return `<section class="faculty-work-section faculty-panel-state"><div class="panel-title"><h2>${spec.title}</h2><button class="secondary" data-action="retry-faculty-panel" data-panel="${key}">Retry</button></div><p role="status">${esc(state[spec.error])}</p></section>`;
 if(key==='guide')return guideApproaches(state.guideRequests,esc)+guidePager(state.guideInboxPage||1,state.guideRequests?.length||0,'guide-inbox');
 if(key==='committee')return recorderInbox(state,esc);
 return (state.facultyPanels?.length||state.facultyPanelPage>1)?`<section class="faculty-work-section"><h2>Presentation assignments</h2>
  <div class="table-wrap faculty-table-wrap" role="region" aria-label="Presentation assignments"><table class="faculty-register-table"><caption>Your scheduled panel seats</caption><thead><tr><th scope="col">Project</th><th scope="col">Responsibility</th><th scope="col">Schedule</th><th scope="col">Action</th></tr></thead><tbody>
  ${state.facultyPanels.map(p=>`<tr><th scope="row">${esc(p.title)}</th><td data-label="Responsibility">${p.chair?'Chair':'Panel member'}</td><td data-label="Schedule">${esc(p.venue)}<small>${esc(displayDate(p.startsAt))}</small></td><td data-label="Action">${w.reviews.some(r=>r.id===p.reviewId&&r.assessments?.some(a=>a.facultyId===w.actor.id))?`<button class="secondary" data-action="open-review" data-review="${esc(p.reviewId)}">Open assigned rubric</button>`:'Schedule only'}</td></tr>`).join('')}
  </tbody></table></div>${guidePager(state.facultyPanelPage||1,state.facultyPanels.length,'faculty-panels')}</section>`:'';
}

document.addEventListener('toggle',event=>{
  const panel=event.target;
  if(panel instanceof HTMLDetailsElement&&panel.classList.contains('workspace-menu')&&matchMedia('(max-width: 760px)').matches)state.mobileMenuOpen=panel.open;
  if(panel instanceof HTMLDetailsElement && panel.open && panel.hasAttribute('data-faculty-reference')){
    openFacultyReference(panel,path=>api(path),esc);
  }
},true);

document.addEventListener('change',event=>{
  if(event.target.matches('[data-form="review-synopsis"][data-requirement] [name="decision"]')){
    event.target.form.querySelector('[data-correction-extent]').hidden=event.target.value!=='REQUEST_CHANGES';
  }
});

function enrollmentSummary() {
  const p = state.profile, w = state.workspace;
  return p ? `${badge('Enrollment verified','green')}<dl class="profile-grid"><div><dt>USN</dt><dd>${esc(p.usn)}</dd></div><div><dt>Section</dt><dd>${esc(p.section)}</dd></div><div><dt>Semester</dt><dd>${esc(academicText(p.semester))}</dd></div><div><dt>Department</dt><dd>${esc(academicText(p.department.code))}</dd></div></dl>` : !state.workspace.admission ? `<p>Your department eligibility record has not been configured. Contact your department administrator.</p>` : `${badge('Confirmation pending','amber')}<p class="notice">Your department eligibility record is ready. Confirm enrollment to access the offerings in your home department.</p>${button('Confirm my enrollment','enroll')}`;
}

function enrollment() {
  const w = state.workspace;
  return heading('STUDENT RECORD','My department enrollment','View your department and enrollment details.')+`<div class="${w.enrolled?'enrollment-record':'grid'}"><section class="panel"><h2>${esc(academicText(w.actor.name))}</h2><p class="muted">${esc(academicText(w.department?.name))}</p>${enrollmentSummary()}${w.admission && !w.enrolled ? `<dl class="profile-grid"><div><dt>Approved USN</dt><dd>${esc(w.admission.usn)}</dd></div><div><dt>Semester</dt><dd>${esc(academicText(w.admission.semester))}</dd></div></dl>` : ''}</section>${!w.enrolled?'<aside class="panel"><h2>Confirm enrollment</h2><p>Check your department, USN and semester before confirming. Contact your department if any details are incorrect.</p></aside>':''}</div>`;
}

function studentOfferingContext(){
 if(!state.offerings.length)return '';
 return `<section class="panel offering-context"><label for="offeringChoice">Academic offering<select id="offeringChoice">${state.offerings.map(o=>option(o.id,displayOffering(o),selectedOffering())).join('')}</select></label><p class="hint">Team membership and project status below are for this offering.</p></section>`;
}

function teamView() {
  if (!state.workspace.enrolled) return enrollment();
  if(!state.offerings.length)return heading('TEAM','Your team','Team membership is specific to an eligible offering.')+`<section class="panel">${empty('No eligible offering','Your department has not published an eligible offering. Check your enrollment or return when one is available.')}<button class="secondary" data-go="enrollment">View enrollment</button></section>`;
  const membership = state.memberships[0];
  return heading('TEAM','Your team','Create, join or manage your team for an eligible offering.')+studentOfferingContext()+`<div class="grid"><div><section class="panel"><h2>Current membership</h2>${membership ? `<div class="row"><div><h3>${esc(membership.teamName)}</h3><p class="muted">Joined ${displayDate(membership.joinedAt)}</p></div>${badge('Active','green')}</div><div class="notice">Leaving or changing teams does not remove your earlier submissions, evaluations or results.</div><details class="section-spacer"><summary>Change membership</summary>${button('Leave current team','leave',`data-id="${membership.id}"`,'danger')}</details>` : empty('You’re ready to join a team','Choose an eligible team below or create a new one.')}</section><section class="panel"><div class="panel-title"><h2>${membership?'Teams in this offering':'Find a team'}</h2>${badge('Your offering')}</div><div id="team-list"><p class="muted">Loading eligible teams…</p></div></section></div><aside><section class="panel"><h2>${membership?'Next step':'Create a team'}</h2><p class="muted">${membership?'Continue with your project or check its review status.':'Use a name your teammates will recognize.'}</p>${membership ? '<button class="primary" data-go="documents">View my projects</button>' : state.offerings.length ? `<form data-form="create-team" class="section-spacer"><label for="teamName">Team name</label><input id="teamName" name="name" maxlength="120" required placeholder="e.g. Aster Robotics"><div class="actions"><button class="primary" type="submit">Create team →</button></div></form>` : empty('Offering unavailable','The department has not published an eligible offering.')}</section></aside></div>`;
}

async function loadTeams() {
  const target = $('#team-list'); if (!target) return;
  try {
    const teams = (await api(`/api/v1/curriculum-offerings/${selectedOffering()}/teams`)).results;
    if (!target.isConnected) return;
    const membership = state.memberships[0];
    target.innerHTML = teams.length ? teams.map(t => `<div class="row"><div class="row-start"><span class="pill-icon">♧</span><div><h3>${esc(t.name)}</h3><p class="muted">${esc(t.memberCount)} current member${t.memberCount===1?'':'s'}</p></div></div>${membership?.teamId === t.id ? badge('Your team','green') : button(membership ? 'Transfer here' : 'Join team',membership ? 'transfer' : 'join',`data-id="${t.id}" aria-label="${membership?'Transfer to':'Join'} team: ${esc(t.name)}"`,'secondary')}</div>`).join('') : empty('Be the first team','Create a team to begin this offering’s project journey.');
  } catch (e) { if (target.isConnected) target.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

function projectsView() {
  const w = state.workspace;
  if (w.access.student && !w.enrolled) return enrollment();
  if(w.access.student){const copy=proposalPageCopy(state,selectedOffering);return heading('PROJECT REGISTRATION',copy.title,copy.description)+proposalForm(state,esc,selectedOffering,displayOffering);}
  let form;
  if (w.access.admin) {
    const policies = state.academic?.policies || [];
    form = `<section class="panel"><h2>Assign a project review</h2>${state.projects.length ? `<form data-form="assign" class="form-grid section-spacer"><div class="wide"><label for="projectId">Project</label><select id="projectId" name="projectId">${state.projects.map(p => option(p.id,p.title)).join('')}</select></div><div class="wide"><label for="policyId">Academic policy</label><select id="policyId" name="policyId" required>${policies.map(p => option(p.id,`Department assessment policy · approved ${displayDate(p.approved_at)}`)).join('')}</select></div><fieldset class="wide faculty-options"><legend>Faculty evaluators</legend>${w.faculty.map(f => `<label class="check"><input type="checkbox" name="facultyIds" value="${f.id}" >${esc(f.name)}</label>`).join('')}<p class="hint">Choose enough eligible evaluators to satisfy the selected policy’s quorum.</p></fieldset>${reason()}<div class="actions wide"><button class="primary" type="submit">Assign review →</button></div></form>` : empty('No projects to assign','A student can register a project first.')}</section>`;
  } else {
    form = proposalForm(state,esc,selectedOffering,displayOffering);
  }
  return heading(w.access.admin ? 'DEPARTMENT OVERSIGHT' : 'BUILD WITH PURPOSE',w.access.admin ? 'Projects & assignments' : 'My projects','Follow proposals, assignments and academic progress in one place.')+`<div class="grid"><section class="panel"><div class="panel-title"><h2>${w.access.admin ? 'Department projects' : 'Your project proposals'}</h2>${badge(state.projects.length+' projects','green')}</div>${projectCards()}</section><aside>${form}</aside></div>`;
}

function departmentView() {
 const academic=state.academic?.policies[0];
 return heading('DEPARTMENT GOVERNANCE','Evaluation policy','Set approved evaluation rules. Admin maintains offering schedules and operational configuration.')+(state.role==='HOD'?`<section class="panel"><div class="panel-title"><h2>Academic policy</h2>${badge('Version '+(academic?.version_no || '—'),'green')}</div><p class="muted">New versions apply when explicitly bound to a review.</p><form data-form="academic-policy" class="form-grid section-spacer">${field('Evaluator quorum','quorum',academic?.evaluator_quorum ?? '','number','min="1" required')}<div><label for="aggregation">Aggregation strategy</label><select id="aggregation" name="aggregation" required><option value="">Choose the approved calculation</option>${['MEAN','MIN','MAX','WEIGHTED_MEAN'].map(v => option(v,({MEAN:'Average',MIN:'Lowest',MAX:'Highest',WEIGHTED_MEAN:'Weighted average'})[v],academic?.aggregation)).join('')}</select></div><fieldset class="wide faculty-options"><legend>Evaluator weights · weighted mean only</legend>${state.workspace.faculty.map(f => field(f.name,'weight-'+f.id,academic?.evaluator_weights?.[f.id] ?? '','number','min="0.01" step="0.01"')).join('')}<p class="hint">Leave unassigned evaluators blank. Each selected evaluator needs a positive weight.</p></fieldset>${reason()}<div class="actions wide"><button class="primary" type="submit">Create academic version</button></div></form></section>`:'<section class="panel"><h2>Approved evaluation rules</h2><p>Your appointed responsibilities determine which reviews you may coordinate. Policy decisions remain with the HOD.</p></section>');
}

function queueStage(reviewId){
  return state.courseEvaluationQueue?.projects.flatMap(p=>p.stages).find(s=>s.reviewId===reviewId);
}
function canMarkHere(reviewId,assessmentId){
  return state.role==='Coordinator'&&state.view==='courses'&&state.courseReviewId===reviewId&&
    state.workspace.roleChoices?.includes('Faculty')&&assessmentId&&queueStage(reviewId)?.ownAssessmentId===assessmentId;
}
function evaluatorContext(){
  return {alias:state.alias,role:state.role==='Coordinator'?'Faculty':state.role,signal:controller.signal};
}
function evaluationView(student = false, scoped = false) {
  const reviews = state.workspace.reviews, r = currentReview();
  const facultyRecord=!student&&!scoped&&state.role==='Faculty';
  const header = facultyRecord&&r?heading('ASSIGNED ASSESSMENT',r.projectTitle,`${r.label}${r.round?' · Round '+r.round:''}`):scoped && r ? heading('ASSESSMENT',r.label,`${r.projectTitle} · Round ${r.round||1}`) : heading(student ? 'YOUR ACADEMIC RECORD' : 'RUBRIC-BASED & AUDITED',student ? 'My results' : 'Evaluations & publication',student ? 'Only your own released totals are shown. Prior result versions remain preserved.' : 'Save draft marks, finalize the assessment, and publish through the pinned policy.');
  if (!r) return header+`<section class="panel">${student?empty('No assessment results yet','Your results will appear here after your project is assessed and marks are published. Continue with your project in the meantime.')+'<div class="actions"><button class="primary" data-go="documents">My projects</button></div>':empty('No assigned review yet','Reviews will appear when an authorized academic coordinator assigns them.')}</section>`;
  const selector = scoped ? '' : `<label for="reviewSelect">Project review</label><select id="reviewSelect" class="review-select">${reviews.map(v => option(v.id,`${v.projectTitle} · ${v.label}${v.round?' · Round '+v.round:''}`,state.reviewId)).join('')}</select>`;
  const assessment = r.assessments?.find(a => a.facultyId === state.workspace.actor.id);
  const reviewProject=state.documents?.projects.find(p=>p.id===r.projectId);
  const courseFinal=uiContext.courseManagement&&reviewProject?.overallFinalPublished;
  const stage=scoped?queueStage(r.id):null;
  const exceptional=Boolean(courseFinal && (reviewProject?.exceptionalStageCorrectionsAllowed || stage?.exceptionalAllowed)); // Only the already pinned stage-mark policy permits this.
  const markHere=assessment&&canMarkHere(r.id,assessment.id);
  let editor = '';
  if (assessment && (state.role==='Faculty'||markHere) && !student) {
    const inputs = r.criteria.flatMap(c => (c.scope === 'TEAM' ? [null] : r.roster).map(member => {
      const studentId = member?.id || null, saved = assessment.scores.find(s => s.criterionId === c.id && s.studentId === studentId);
      return `<div class="rubric-row"><div><strong>${esc(c.label)}</strong><small>${c.scope === 'TEAM' ? 'Team contribution' : esc(member.name)} · maximum ${esc(c.maximum)}</small></div><input aria-label="${esc(c.label+' '+(member?.name || 'team'))}" name="mark" type="number" min="0" max="${esc(c.maximum)}" step="0.01" required value="${esc(saved?.marks ?? '')}" data-criterion="${c.id}" data-student="${studentId || ''}"></div>`;
    })).join('');
    const finalized = assessment.state === 'FINALIZED';
    const savedMarks = finalized ? r.criteria.flatMap(c => (c.scope === 'TEAM' ? [null] : r.roster).map(member => {
      const score = assessment.scores.find(s => s.criterionId === c.id && s.studentId === (member?.id || null));
      return `<div class="row"><span>${esc(c.label)} · ${esc(member?.name || 'Team')}</span><strong>${esc(score?.marks ?? '—')} / ${esc(c.maximum)}</strong></div>`;
    })).join('') : '';
    editor = `<section class="panel assessment-contribution"><div class="panel-title"><div><h2>${finalized ? 'Your finalized evaluation' : 'Your draft evaluation'}</h2><p class="muted">${esc(r.projectTitle)} · ${esc(assessment.facultyName)}</p></div>${badge(assessment.state,finalized ? 'green' : 'amber')}</div>${savedMarks}${finalized&&courseFinal&&!exceptional?'<p class="notice">Overall results are published. Recorded stage marks are unchanged; the assigned Project Guide can request a direct overall correction in Project work.</p>':`${finalized?`<details class="secondary-task"><summary>${exceptional?'Propose exceptional stage evidence':'Request correction'}</summary>${exceptional?'<p class="notice">The published overall result stays in force. The proposed stage evidence needs separate authorization before it can support an exceptional overall revision.</p>':''}`:''}<form data-form="marks" class="assessment-mark-form">${inputs}<div class="section-spacer">${reason()}</div><div class="actions"><button class="primary" type="submit">${finalized ? (uiContext.courseManagement?(exceptional?'Submit exceptional proposal':'Submit revised scores'):r.state === 'PUBLISHED' ? 'Publish correction' : 'Save finalized revision') : 'Save draft marks'}</button>${!finalized ? button('Finalize assessment','finalize',`type="button" data-id="${assessment.id}" data-version="${assessment.version}" ${assessment.scores.length < r.criteria.reduce((n,c) => n+(c.scope === 'TEAM' ? 1 : r.roster.length),0) ? 'disabled' : ''}`,'secondary') : ''}</div><p class="hint">${finalized ? (exceptional?'The responsible offering Coordinator must authorize this stage-mark correction under the pinned framework. Overall publication remains unchanged until the Guide requests release of corrected evidence.':uiContext.courseManagement?'Submit revised scores for these criteria. Your course coordinator must authorize an ordinary correction. If you are the effective coordinator for this offering with correction responsibility, the service can apply your own correction immediately before overall publication. Previous marks stay in history.':'Only the original evaluator may revise this historical contribution. Earlier versions remain preserved.') : 'Save all marks before finalizing. Finalization locks the assessment; later corrections require specific authorization.'}</p></form>${finalized?'</details>':''}`}</section>`;
  } else if (state.workspace.access.admin && !student) {
    editor = `<section class="panel"><div class="panel-title"><h2>Evaluation oversight</h2>${badge(r.state,r.state === 'PUBLISHED' ? 'green' : 'amber')}</div>${r.assessments.map(a => `<div class="row"><div><h3>${esc(a.facultyName)}</h3><p class="muted">Assigned faculty evaluator</p></div>${badge(a.state,a.state === 'FINALIZED' ? 'green' : 'amber')}</div>`).join('')}<div class="notice">Publication requires the pinned policy’s quorum and complete finalized source marks. A roster correction does not award marks automatically.</div>${scoped?'':`<form data-form="publish">${reason()}<div class="actions"><button class="primary" type="submit">Publish stage results</button></div></form>`}</section>`;
  }
  const publishForm=`<form data-form="publish">${reason()}<div class="actions"><button class="primary" type="submit">Publish stage results</button></div></form>`;
  if(scoped){
    const blocker=stage?.blocker||(stage?'':'Publication readiness is unavailable for this assessment.');
    editor+=`<section class="panel"><h2>Stage publication</h2><p>${esc(blocker||'Finalized sources meet the pinned publication checks. The service will recheck at publication.')}</p>${blocker&&state.courseSection==='evaluation'?'':blocker&&stage?'':publishForm}</section>`;
  }
  if(uiContext.courseManagement&&(state.role==='Faculty'||markHere))editor+=`<section class="panel"><h2>Your correction requests</h2>${(markHere?(state.courseDetail?.corrections||[]).filter(c=>c.requester_id===state.workspace.actor.id):state.courseNotifications?.corrections||[]).filter(c=>c.review_id===r.id).map(c=>`<article class="project-card"><p>${c.applied?'Applied and preserved in result history':c.approved===true?'Authorized specific change':c.approved===false?'Declined':'Awaiting appointed coordinator'}</p>${(!courseFinal&&!c.exceptional_result_id||exceptional&&c.exceptional_result_id)&&c.approved&&!c.applied?`<button class="secondary" data-action="apply-course-correction" data-exceptional="${c.exceptional_result_id?'yes':'no'}" data-id="${c.id}" data-offering="${c.offering_id}">Apply authorized correction</button>`:''}</article>`).join('')||'<p>No correction has been requested.</p>'}</section>`;
  if(state.panelError)editor+=`<section class="panel"><h2>Presentation schedule</h2><p class="error" role="alert">${esc(state.panelError)}</p>${button('Retry loading schedule','refresh','','secondary')}</section>`;
  if(state.panelHistory){
    const rows=state.panelHistory,page=state.panelPage||1;
    const manage=scoped ? state.courses?.offerings.find(o=>o.id===state.courseId)?.responsibilities : null;
    const configure=page===1&&manage?.includes('PLAN')&&manage.includes('EVALUATORS')&&!courseFinal&&!['FINALIZED','RELEASED','CANCELLED'].includes(r.state)&&!r.assessments?.some(a=>a.state==='FINALIZED');
    const faculty=state.courses?.faculty||[];
    if(rows.length||configure||page>1)editor+=`<section class="work-section"><h2>Presentation panel</h2>
    ${rows.map(row=>`<article class="work-row"><div><h3>${esc(row.venue)} · ${displayDate(row.startsAt)}</h3><p>Chair · ${esc(row.chair)}</p><p>Panel · ${row.members.map(esc).join(', ')}</p><small>Schedule version ${esc(row.version)}</small></div></article>`).join('')}
    ${page>1?'<button class="secondary" data-action="panel-prev">Newer schedules</button>':''}${rows.length===25?'<button class="secondary" data-action="panel-next">Older schedules</button>':''}
    ${configure?`<details><summary>${rows.length?'Revise presentation schedule':'Schedule a presentation'}</summary><form data-form="presentation-panel" data-version="${esc(rows[0]?.version||0)}">
    <label>Presentation venue<input name="venue" required maxlength="200"></label><label>Presentation date and time<input name="startsAt" type="datetime-local" required></label>
    <label>Panel chair<select name="chairId" required><option value="">Choose faculty</option>${faculty.map(f=>option(f.id,f.display_name,'')).join('')}</select></label>
    <fieldset><legend>Additional panel members</legend>${faculty.map(f=>`<label class="check"><input type="checkbox" name="memberIds" value="${esc(f.id)}">${esc(f.display_name)}</label>`).join('')}</fieldset>
    <button class="primary">Save presentation schedule</button></form></details>`:''}</section>`;
  }
  if(scoped){
    editor+=`<details class="panel"><summary>Evaluation criteria</summary><ul>${r.criteria.map(c=>`<li>${esc(c.label)} · ${esc(c.scope==='TEAM'?'Team':'Individual')} · maximum ${esc(c.maximum)}</li>`).join('')}</ul></details>`;
    editor+=stageCorrectionPanel(state,stage,r,esc);
  }
  const releases = state.result?.results || [];
  const results = state.resultError ? `<section class="panel"><h2>Published result history</h2><p class="error" role="alert">${esc(state.resultError)}</p>${button('Retry loading results','refresh','','secondary')}</section>` : `<section class="panel"><div class="panel-title"><div><h2>Published result history</h2><p class="muted">Previous results are preserved. Newest versions appear last.</p></div>${badge(releases.length+' versions','green')}</div>${releases.length ? releases.map(v => `<article class="project-card"><div class="project-top"><h3>Result version ${v.version}</h3>${badge('Published','green')}</div><p class="muted">Published ${displayDate(v.createdAt)}</p><div class="result-list">${Object.entries(v.results).map(([id,value]) => `<div class="result-item"><span>${student ? 'Your total' : esc(r.roster.find(m => m.id === id)?.name || 'Historical roster member')}</span><span class="result-number">${esc(value)}</span></div>`).join('')}</div><p class="hint">${v.supersedesId ? 'Supersedes the previous result while preserving it.' : 'First published result.'}</p></article>`).join('') : empty('No result published yet','Finalized evaluations must satisfy the configured policy before publication.')}</section>`;
  const hasTeam=r.criteria?.some(c=>c.scope==='TEAM'),hasIndividual=r.criteria?.some(c=>c.scope==='STUDENT');
  const mode=hasTeam&&hasIndividual?'Combined marking':hasIndividual?'Individual marking':hasTeam?'Team marking':'';
  const evidenceLink=personalRole()?button('← Project evidence','open-project',`data-project="${esc(r.projectId)}"`,'secondary'):'';
  if(mode&&state.role==='Faculty')editor=`<p class="hint">Evaluation criteria · ${mode}</p>`+editor;
  if(facultyRecord){
    const record=`<section class="assessment-record-context" aria-labelledby="assessment-context-title"><h2 id="assessment-context-title">Assessment record</h2><dl class="record-facts"><div><dt>Responsibility</dt><dd>${assessment?'Assigned evaluator':'Read-only assessment'}</dd></div><div><dt>Stage</dt><dd>${esc(r.label)}</dd></div>${mode?`<div><dt>Marking mode</dt><dd>${esc(mode)}</dd></div>`:''}<div><dt>Roster</dt><dd>${esc(r.roster?.length??0)} recorded members</dd></div>${assessment?`<div><dt>Contribution version</dt><dd>${esc(assessment.version??'Unavailable')}</dd></div><div><dt>Status</dt><dd>${esc(natural(assessment.state))}</dd></div>`:''}</dl><h3>Project evidence</h3><p class="muted">Open the project record above to see submissions and review history.</p></section>`;
    return header+selector+reviewPlanning(r,state,esc,localDate)+`<div class="assessment-evidence-access">${evidenceLink}</div><div class="faculty-assessment-layout"><div>${editor||'<p>No editable contribution is available in this responsibility.</p>'}</div><aside>${record}${results}</aside></div>`;
  }
  return evidenceLink+header+selector+reviewPlanning(r,state,esc,localDate)+`<div class="grid"><div>${editor || ''}${state.workspace.access.admin?reviewManagement(r,state,esc,displayDate):''}${student ? results : ''}</div><aside>${student ? '<section class="panel"><h2>A preserved academic history</h2><p class="muted">Corrections append new result versions. Your original totals, frozen rosters and evaluator attribution remain recorded.</p></section>' : results}</aside></div>`;
}

function auditView(){return heading('ACTIVITY','Your academic activity','Changes retain their actor, date and history.')+`<section class="panel"><h2>Recent activity</h2>${state.workspace.audit.map(a=>`<article class="project-card"><h3>${esc(natural(a.action))}</h3><p>${displayDate(a.occurred_at)}</p><p>${esc(a.metadata?.reason||a.metadata?.input?.reason||a.metadata?.request?.reason||'Recorded in the academic audit history.')}</p></article>`).join('')||empty('No activity in this workspace yet','Completed actions will appear here.')}</section>`;}

function referencePanel(){
 // Keep research reference available in specific administrative and assignment contexts.
 if(state.role==='Admin'&&state.view==='records')return facultyReferencePanel(state,uiContext,esc);
 if(state.role==='HOD'&&state.view==='department')return facultyReferencePanel(state,uiContext,esc);
 if(state.view==='courses'&&state.role==='Coordinator'&&['appointments','assignments'].includes(state.courseSection)&&state.courses?.offerings.some(o=>o.id===state.courseId))return facultyReferencePanel(state,uiContext,esc,state.courseId);
 return '';
}
function courseAssessment(){
  const course=state.courses?.offerings.find(o=>o.id===state.courseId);
  if(!course)return courseManagement(state,esc,displayDate,localDate);
  const review=currentReview();
  const section=courseReturnLabel(state.courseSection);
  return `<nav class="assessment-path" aria-label="Assessment breadcrumb"><button class="quiet" data-action="close-course">Course Management</button><span>${esc(course.label)} · ${esc(academicText(course.semester_key))} · ${esc(academicText(course.cycle_label))}</span>${review?`<span>${esc(review.projectTitle)} · ${esc(review.label)}</span>`:''}</nav>
    <button class="secondary" data-action="return-to-course">← Back to ${esc(section)}</button> <button class="quiet" data-action="course-section" data-section="deadlines">Offering deadlines</button> ${review?`<button class="quiet" data-action="assessment-evidence" data-project="${esc(review.projectId)}">Project evidence</button>`:''}`+
    (review?`<p class="hint">${assessmentSummary(review,esc,displayDate)}</p>`+evaluationView(false,true):heading('COURSE MANAGEMENT','Assessment unavailable','This assessment is outside your current offering scope or is no longer available.'));
}
function courseReturnLabel(section){
  return ({plan:'Reviews & marking',evaluation:'Project evaluation',results:'Results',overview:'Offering overview',assignments:'People and assignments',submissions:'Submissions'})[section]||'offering';
}

function personalDocuments(){
  const back=button(state.role==='Student'?'← My projects':'← Assigned project work','all-documents','','secondary');
  if(state.projectId){
    const project=state.documents?.projects.find(p=>p.id===state.projectId);
    const offering=state.offerings.find(o=>o.id===project?.offeringId);
    return `<nav class="assessment-path project-context-bar" aria-label="Project context">${back}${offering?`<span>${esc(displayOffering(offering))}</span>`:''}${state.role==='Student'?'<button class="quiet" data-go="history">Project history</button>':''}</nav>`+
      documentsUI({state,esc,displayDate,localDate,embedded:true});
  }
  if(state.role==='Student')return studentProjectList(state,{esc,heading,displayOffering});
  const result=state.workListing;
  const offeringFilter=state.role==='Student'?`<label>Academic offering<select name="offering"><option value="">All eligible offerings</option>${state.offerings.map(o=>option(o.id,displayOffering(o),state.workOffering)).join('')}</select></label>`:'';
  const search=`<form class="form-grid" data-form="work-search"><label>Search projects or teams<input name="q" type="search" maxlength="120" value="${esc(state.workQuery||'')}"></label>${offeringFilter}<button class="primary">Search</button></form>`;
  const header=heading('PROJECT WORK',state.role==='HOD'?'Department project evidence':state.role==='Faculty'?'Assigned project work':'My projects',
    state.role==='Faculty'?'Open a project to review submitted evidence or work on an assigned assessment.':'Open a project to submit work, read feedback or review published results.');
  const studentTools=state.role==='Student'?'<div class="actions page-actions"><button class="primary" data-go="projects">Register a project</button><button class="secondary" data-go="history">Project history</button></div><p class="hint">Choose an offering to filter your projects.</p>':'';
  if(state.role==='Faculty'&&result){
    const first=(result.page-1)*result.pageSize;
    return header+`<section class="faculty-work-section faculty-project-register">${search}
    ${result.projects.length?`<div class="table-wrap faculty-table-wrap" role="region" aria-label="Assigned projects"><table class="faculty-register-table"><caption>Authorized project records</caption><thead><tr><th scope="col">Project</th><th scope="col">Guide</th><th scope="col">Submission</th><th scope="col">Action</th></tr></thead><tbody>${result.projects.map(p=>`<tr><th scope="row">${esc(p.title)}<small>${esc(p.team||'')}</small></th><td data-label="Guide">${esc(p.guide||'Unassigned')}</td><td data-label="Submission"><span class="badge">${esc(natural(p.submissionStatus||'NO_SUBMISSION'))}</span></td><td data-label="Action">${button('Open project','open-project',`data-project="${esc(p.id)}" aria-label="Open project: ${esc(p.title)}"`,'secondary')}</td></tr>`).join('')}</tbody></table></div>`:'<p class="register-empty">No matching assigned projects.</p>'}
    <nav class="project-work-pagination" aria-label="Project work pages"><p role="status">${result.total?`Showing ${first+1}–${first+result.projects.length} of ${result.total} projects`:'No matching projects'}</p><div class="actions"><button class="secondary" data-action="work-page" data-page="${result.page-1}" ${result.page===1?'disabled':''}>Previous page</button><button class="secondary" data-action="work-page" data-page="${result.page+1}" ${first+result.projects.length>=result.total?'disabled':''}>Next page</button></div></nav></section>`;
  }
  if(!result)return header+studentTools+search+`<p role="status">${esc(state.documentError||'Project work could not be loaded.')}</p>`;
  const first=(result.page-1)*result.pageSize;
  return header+studentTools+search+`<nav class="actions" aria-label="Project work pages">
    <button class="secondary" data-action="work-page" data-page="${result.page-1}" ${result.page===1?'disabled':''}>Previous page</button>
    <p role="status">${result.total?`Showing ${first+1}–${first+result.projects.length} of ${result.total} projects`:'No matching projects'}</p>
    <button class="secondary" data-action="work-page" data-page="${result.page+1}" ${first+result.projects.length>=result.total?'disabled':''}>Next page</button></nav>`+
    result.projects.map(p=>`<article class="panel project-list-row"><div><h2>${esc(p.title)}</h2><p>${esc(p.team)} · Guide: ${esc(p.guide||'Unassigned')} · ${esc(natural(p.submissionStatus||'NO_SUBMISSION'))}</p></div>
      ${button('Open project','open-project',`data-project="${esc(p.id)}" aria-label="Open project: ${esc(p.title)}"`,'secondary')}</article>`).join('')+(result.projects.length?'':empty('No matching projects','Try another offering or search. You can register a project when you have an eligible team.'));
}

async function loadDeadlinePage(page,q,filter){
  const panel=$('#deadline-notification-panel');
  if(!panel||state.view!=='notifications'||state.busy||panel.getAttribute('aria-busy')==='true')return;
  const generation=state.generation,context={alias:state.alias,role:state.role,signal:controller.signal};
  const current=()=>generation===state.generation&&state.view==='notifications'&&$('#deadline-notification-panel')===panel;
  panel.setAttribute('aria-busy','true');
  const controls=[...panel.querySelectorAll('button,input,select')].filter(el=>!el.disabled);
  controls.forEach(el=>el.disabled=true);
  try{
    const query=new URLSearchParams({page:String(page),q,filter});
    const data=await api('/api/v1/me/course-notifications?'+query,'GET',undefined,context);
    if(!current())return;
    state.courseNotifications=data;
    panel.outerHTML=notificationPanel(state,esc,displayDate);
    $('#deadline-notification-panel h2')?.focus({preventScroll:true});
  }catch(error){
    if(current()&&error.name!=='AbortError')panel.querySelector('.deadline-error').textContent='Could not load deadlines. The previous page is still shown. Try again.';
  }finally{
    if(current()){panel.removeAttribute('aria-busy');controls.forEach(el=>el.disabled=false);}
  }
}

// This optional panel is loaded only after an explicit action on Deadlines & alerts.
// Link URLs and confirmation codes live only in the mounted route, not session storage.
function telegramPreferences(){
  if(!['Student','Faculty','Coordinator','HOD'].includes(state.role))return '';
  return '<section class="panel" id="telegram-preferences"><h2>Telegram reminders</h2><p>Optional private reminders for your configured academic deadlines. In-app alerts are unchanged.</p><button class="secondary" data-action="telegram-load">Manage Telegram reminders</button><p role="status"></p></section>';
}
function paintTelegramPreferences(panel,value,message=''){
  let controls='';
  if(value.linked){
    controls='<p>Telegram is linked to your account.</p><button class="secondary" data-action="telegram-unlink">Disconnect Telegram</button>';
  }else if(value.available===false){
    controls='<p>Telegram reminders are not currently available. Your in-app alerts still work.</p><button class="secondary" data-action="telegram-load">Check availability</button>';
  }else{
    let link='';
    if(value.url){
      try{
        const url=new URL(value.url);
        if(url.origin==='https://t.me'&&/^\/[A-Za-z][A-Za-z0-9_]{4,31}$/.test(url.pathname)&&
            /^[A-Za-z0-9_-]{43}$/.test(url.searchParams.get('start')||'')&&!url.hash)
          link='<p><a class="secondary" target="_blank" rel="noopener noreferrer" href="'+esc(url.href)+'">Open private Telegram bot</a></p>';
      }catch{/* Ignore invalid link data. */}
    }
    const pending=value.pending||value.started;
    controls='<p>'+ (pending?'Open the bot using your link, then enter the confirmation code it gives you within ten minutes.':'Link a private chat to receive deadline reminders. No marks or documents are sent.')+'</p>'+link+
      (pending?'<form data-form="telegram-confirm"><label for="telegram-code">Confirmation code</label><input id="telegram-code" name="code" required maxlength="22" minlength="22" pattern="[A-Za-z0-9_-]{22}" autocomplete="off" spellcheck="false"><button class="primary" type="submit">Confirm and opt in</button></form>':'')+
      '<button class="secondary" data-action="telegram-start">'+(pending?'Create a new link':'Start linking')+'</button>';
  }
  panel.innerHTML='<h2>Telegram reminders</h2><p>Optional private reminders for your configured academic deadlines. In-app alerts are unchanged.</p>'+controls+'<p role="status">'+esc(message)+'</p>';
}
async function telegramPreferenceAction(action,code){
  const panel=$('#telegram-preferences');
  if(!panel||state.view!=='notifications'||state.busy||state.commandInProgress||panel.getAttribute('aria-busy')==='true')return;
  const generation=state.generation,context={alias:state.alias,role:state.role,signal:controller.signal};
  const current=()=>generation===state.generation&&state.view==='notifications'&&$('#telegram-preferences')===panel;
  const url='/api/v1/me/telegram';
  panel.setAttribute('aria-busy','true');
  const fields=[...panel.querySelectorAll('button,input')];
  fields.forEach(el=>el.disabled=true);
  try{
    let value,message='';
    if(action==='telegram-load')value=await api(url,'GET',undefined,context);
    else if(action==='telegram-start')value=await api(url,'POST',{action:'START'},context);
    else if(action==='telegram-confirm'){
      const result=await api(url,'POST',{action:'CONFIRM',code},context);
      if(result.linked){value=result;message='Telegram reminders linked.';}
      else{value=await api(url,'GET',undefined,context);message='Code not confirmed. Check the code or create a new link.';}
    }else if(action==='telegram-unlink'){
      value=await api(url,'DELETE',undefined,context);message='Telegram disconnected.';
      value={...await api(url,'GET',undefined,context),...value};
    }else return;
    if(current()){
      paintTelegramPreferences(panel,value,message);
      (panel.querySelector('input')||panel.querySelector('button'))?.focus();
    }
  }catch(error){
    if(current()&&error.name!=='AbortError')panel.querySelector('[role=status]').textContent='Telegram request could not be confirmed. Check availability or refresh this page before retrying.';
  }finally{
    if(current()){
      panel.removeAttribute('aria-busy');
      fields.forEach(el=>el.disabled=false);
    }
  }
}

function content() { if(state.role==='Coordinator'&&state.view==='courses'&&state.courseReviewId)return courseAssessment(); return ({notifications:()=>telegramPreferences()+notificationPanel(state,esc,displayDate),courses:()=>courseManagement(state,esc,displayDate,localDate),setup:()=>setupUI(state,esc),appointments:()=>leadershipWorkspace(state,esc,heading),records:()=>departmentRecords(state,esc),imports:()=>departmentImports(state,esc),documents:()=>personalRole()||state.role==='HOD'?personalDocuments():documentsUI({state,esc,displayDate,localDate}),overview, enrollment,teams:teamView,projects:projectsView,history:()=>heading('ACADEMIC RECORDS','Project history','Your authorized project records across offerings, including paused and archived offerings.')+`<section class="panel">${projectCards()}</section>`,department:departmentView,evaluations:() => evaluationView(),results:() => evaluationView(true),audit:auditView}[state.view] || overview)()+referencePanel(); }
function instructionAuthority(values){return {source:'EXTERNAL_INSTRUCTION',hodMandateId:values.hodMandateId,reference:values.instructionReference||'',confirmed:values.instructionConfirmed==='on'};}
async function recordConfiguration(kind,configuration,values){return api(staffBase()+'/setup','POST',{action:'RECORD',kind,configuration,reason:values.reason||'',authority:{source:'EXTERNAL_INSTRUCTION',hodMandateId:values.hodMandateId,reference:values.instructionReference||'',confirmed:values.instructionConfirmed==='on'}});}
function updateSynopsisControls(form){if(!form)return;const required=form.elements.requiresSynopsis?.checked;form.querySelectorAll('[data-synopsis-field]').forEach(block=>{block.hidden=!required;block.querySelectorAll('input,select').forEach(control=>{control.disabled=!required;if(control.type!=='checkbox')control.required=required;});});}
function keepActiveNavigationVisible() {
  document.querySelectorAll('.nav, .course-tabs').forEach(nav=>{
    const active=$('[aria-current=page]',nav);
    if(!active||nav.scrollWidth<=nav.clientWidth)return;
    const rail=nav.getBoundingClientRect(), item=active.getBoundingClientRect();
    if(item.left<rail.left||item.right>rail.right)nav.scrollLeft+=item.left-rail.left-8;
  });
}
function configureCoordinatorFilters(){
  const narrow=matchMedia('(max-width:760px)').matches;
  document.querySelectorAll('.coordinator-filters').forEach(panel=>{
    const mode=narrow?'mobile':'desktop';
    if(panel.dataset.viewport!==mode){panel.open=!narrow;panel.dataset.viewport=mode;}
  });
}
window.addEventListener('resize',()=>{configureCoordinatorFilters();keepActiveNavigationVisible();const menu=$('.workspace-menu');if(menu)menu.open=matchMedia('(max-width:760px)').matches?Boolean(state.mobileMenuOpen):true;});
document.addEventListener('keydown',event=>{
  const menu=$('.workspace-menu');
  if(event.key==='Escape'&&menu?.open&&matchMedia('(max-width:760px)').matches&&menu.contains(document.activeElement)){
    menu.open=false;state.mobileMenuOpen=false;menu.querySelector('summary')?.focus();
  }
});

function afterRender() {
  configureCoordinatorFilters();
  keepActiveNavigationVisible();
  document.querySelectorAll('[data-progress]').forEach(el=>{el.style.width=el.dataset.progress+'%';});
  if(!state.navigationPending&&!state.loadFailed&&state.view==='teams'&&state.workspace?.enrolled&&state.offerings.length)loadTeams();
}
function fillReviewSchemes() {
 const form=document.querySelector('form[data-form="assign"]');if(!form)return;
 let box=form.querySelector('[data-scheme-choice]');if(!box){box=document.createElement('div');box.dataset.schemeChoice='yes';box.className='wide';form.querySelector('fieldset').before(box);}
 const choices=(state.setup?.reviewChoices||[]).filter(c=>c.projectId===form.elements.projectId.value);
 box.innerHTML=`<label for="reviewScheme">Applicable approved review stage and rubric</label><select name="reviewScheme" id="reviewScheme" required>${choices.map(c=>`<option value="${c.schemeVersionId}:${c.schemeModeId}">${esc(c.label)} · ${esc(({TEAM:'Team marks',INDIVIDUAL:'Individual marks',COMBINED:'Team and individual marks'})[c.mode]||c.mode)}</option>`).join('')}</select>${choices.length?'':'<p>No active approved review rubric is available for this project.</p>'}`;
 form.querySelector('[type=submit]').disabled=!choices.length;
}
function show() {
  render(); afterRender();
  const menu=$('.workspace-menu');if(menu&&matchMedia('(max-width: 760px)').matches)menu.open=Boolean(state.mobileMenuOpen);
  if(state.intakeDraft) $('form[data-form=intake-file]')?.closest('details')?.setAttribute('open','');
  if(state.role==='Admin')document.querySelectorAll('form[data-form^=setup-],form[data-form^=policy-],form[data-form=configure-instruction]').forEach(form=>(form.querySelector('button.primary')||form.querySelector('button.secondary')).before(document.createRange().createContextualFragment(instructionFields(state,esc))));
  if(state.role==='Coordinator'){const form=document.querySelector('form[data-form=academic-policy]');if(form){const note=document.createElement('p');note.className='notice';note.textContent='Academic assessment rules are authorized by the HOD. This workspace coordinates assigned reviews.';form.replaceWith(note);}}
  if((state.view==='projects'||state.view==='documents'&&!personalRole())&&document.querySelector('[data-search-record]')){
   const filter=document.createElement('section');filter.className='panel record-filter';filter.innerHTML='<label for="projectSearch">Find a project<input type="search" id="projectSearch" placeholder="Search project titles"></label><label for="reviewFilter">Synopsis review<select id="reviewFilter"><option value="">All review states</option><option value="DRAFT">Not submitted</option><option value="SUBMITTED">Awaiting review</option><option value="CHANGES_REQUESTED">Changes requested</option><option value="APPROVED">Approved</option></select></label><p id="searchEmpty" hidden>No projects match these filters.</p>';$('#main .heading')?.after(filter);
  }
  if(state.role==='Admin'&&state.editOfferingId){
   const offering=state.management?.offerings.find(o=>o.id===state.editOfferingId),form=document.querySelector('form[data-form=configure-instruction]');
   if(offering?.configuration&&form){for(const [key,value] of Object.entries(offering.configuration)){const control=form.elements.namedItem(key);if(!control)continue;if(control.type==='checkbox')control.checked=value;else control.value=control.type==='datetime-local'?localDate(value):value;}form.elements.requiresSynopsis.checked=offering.configuration.requiresSynopsis!==false;form.querySelector('button.primary').textContent='Save offering changes';const task=form.closest('details');task.open=true;task.querySelector('summary').textContent='Edit '+offering.label;form.insertAdjacentHTML('beforeend','<button type="button" class="quiet" data-action="cancel-offering-edit">Cancel editing</button>');}
  }
  if(state.role==='Admin'&&state.reviseSetupId){
   const request=state.setup?.requests.find(r=>r.id===state.reviseSetupId),forms={PROJECT_POLICY:'policy-project',TEAM_POLICY:'policy-team',REVIEW_BLUEPRINT:'policy-reviews'},form=request&&document.querySelector(`form[data-form="${forms[request.kind]}"]`);
   if(form){const cfg=request.configuration;for(const [key,value] of Object.entries(cfg)){const control=form.elements.namedItem(key);if(!control)continue;if(control.type==='checkbox')control.checked=value;else control.value=value??'';}
    if(cfg.stages){form.querySelector('.stages-editor').innerHTML=cfg.stages.map(()=>stageEditor()).join('');[...form.querySelectorAll('.stage-editor')].forEach((stage,index)=>{const data=cfg.stages[index];stage.querySelector('[name=stageCode]').value=data.code;stage.querySelector('[name=stageLabel]').value=data.label;stage.querySelector('[name=stageMode]').value=data.mode;stage.querySelector('.criteria-editor').innerHTML=data.criteria.map(()=>criterionRow()).join('');[...stage.querySelectorAll('.criterion-editor')].forEach((criterion,i)=>{criterion.querySelector('[name=criterionLabel]').value=data.criteria[i].label;criterion.querySelector('[name=criterionScope]').value=data.criteria[i].scope;criterion.querySelector('[name=criterionMaximum]').value=data.criteria[i].maximum;});});}
    form.closest('details').open=true;form.querySelector('button.primary').textContent='Save revised approved configuration';form.scrollIntoView({block:'start'});
   }
  }
  updateSynopsisControls(document.querySelector('form[data-form=configure-instruction]'));
  fillReviewSchemes();
  if(state.view==='department'&&state.staff?.results.length){const section=document.createElement('section');section.className='panel';section.innerHTML=`<label for="staffOfferingChoice">Offering to configure</label><select id="staffOfferingChoice">${state.staff.results.map(o=>option(o.id,academicText(o.curriculumCode)+' · '+academicText(o.semester),staffOffering()?.id)).join('')}</select>`;$('#main .heading')?.after(section);}
  const classification=$('#projectType');
  if(classification) {
    const types=state.offerings.find(o=>o.id===selectedOffering())?.projectTypes||[];
    classification.innerHTML=types.map(t=>`<option value="${esc(t)}">${esc(t)} · configured offering policy</option>`).join('');
    classification.required=true;
    if(!types.length) { classification.innerHTML='<option value="">No open configured registration class</option>'; classification.closest('form').querySelector('[type=submit]').disabled=true; }
  }

}

// Only known single-command editors participate. Never carry a draft across
// a changed actor, role, academic revision, project, assessment or route.
const draftEditorTypes=new Set(['academic-policy','marks','review-synopsis']);
function editorScope(){
  const w=state.workspace;
  return JSON.stringify([state.alias,state.role,w?.actor.id,w?.department?.id,state.generation,
    location.href,state.view,selectedOffering(),state.projectId,state.reviewId,state.courseId,
    state.courseReviewId,state.courseProjectId,state.academic?.revision,w?.reviews,state.documents?.projects]);
}
function editorSignature(form){
  // Generated reason label IDs are presentation-only; all other attributes,
  // including expected versions, options and assignment IDs, must match.
  return form.outerHTML.replace(/\b(id|for)="reason-\d+"/g,'$1="reason-local"');
}
function editableControls(form){
  return [...form.elements].filter(el=>el.name&&!el.disabled&&
    (el instanceof HTMLTextAreaElement||el instanceof HTMLSelectElement&&!el.multiple||
      el instanceof HTMLInputElement&&!['hidden','file','password','submit','button','reset','image'].includes(el.type)));
}
function controlValue(el){return ['checkbox','radio'].includes(el.type)?el.checked:el.value;}
function captureRefreshDrafts(){
  if(state.loadFailed||!state.workspace)return null;
  const forms=[...document.querySelectorAll('#workspace-route form[data-form]')].filter(form=>draftEditorTypes.has(form.dataset.form));
  const drafts=[];
  for(const form of forms){
    const template=document.createElement('template');
    template.innerHTML=form.outerHTML;
    const controls=editableControls(form),defaults=editableControls(template.content.firstElementChild);
    if(controls.length!==defaults.length)continue;
    const values=controls.map(controlValue);
    if(!values.some((value,i)=>value!==controlValue(defaults[i])))continue;
    const focus=controls.indexOf(document.activeElement);
    drafts.push({signature:editorSignature(form),values,focus,
      selection:focus>=0?[controls[focus].selectionStart,controls[focus].selectionEnd]:null});
  }
  return drafts.length?{scope:editorScope(),drafts}:null;
}
function restoreRefreshDrafts(snapshot){
  if(!snapshot||state.loadFailed)return;
  const forms=[...document.querySelectorAll('#workspace-route form[data-form]')].filter(form=>draftEditorTypes.has(form.dataset.form));
  let restored=0;
  if(snapshot.scope===editorScope())for(const draft of snapshot.drafts){
    const matches=forms.filter(form=>editorSignature(form)===draft.signature);
    if(matches.length!==1)continue;
    const controls=editableControls(matches[0]);
    if(controls.length!==draft.values.length)continue;
    controls.forEach((el,i)=>{
      if(controlValue(el)===draft.values[i])return;
      if(['checkbox','radio'].includes(el.type))el.checked=draft.values[i];else el.value=draft.values[i];
      // Preserve existing editor-specific safeguards (e.g. unsaved marks).
      el.dispatchEvent(new Event('input',{bubbles:true}));
      if(el.name==='decision')el.dispatchEvent(new Event('change',{bubbles:true}));
    });
    if(draft.focus>=0&&controls[draft.focus]){
      const el=controls[draft.focus];el.focus({preventScroll:true});
      if(draft.selection?.[0]!=null&&typeof el.setSelectionRange==='function')el.setSelectionRange(...draft.selection);
    }
    restored++;
  }
  if(restored<snapshot.drafts.length){
    $('#workspace-status')?.insertAdjacentHTML('beforeend','<p class="notice" role="status">The academic editor changed during refresh. Some unsaved input could not be restored; review the latest records.</p>');
  }
}
function showRejectedEditor(){
  const main=$('#main'),status=$('#workspace-status');
  if(!main||!status)return false;
  main.classList.remove('loading');
  main.setAttribute('aria-busy','false');
  status.innerHTML=`<div class="error" role="alert">${esc(state.error)}</div>`;
  if(state.view==='overview'){
    if(state.facultyProjection)for(const key of Object.keys(facultyPanelSpec))if(state[facultyPanelSpec[key].error])paintFacultyPanel(key);
    if(state.homeProjection)paintHomeNotifications();
  }
  return true;
}
async function work(fn, message, refresh=load, command=false,rejectedEditor=null) {
  if (state.busy) return;
  const generation = state.generation, current=()=>generation===state.generation;
  const refreshDrafts=state.forceFullRefresh&&!command?captureRefreshDrafts():null;
  const rejectedScope=rejectedEditor&&draftEditorTypes.has(rejectedEditor.dataset.form)?editorScope():null;
  let preserveRejected=false,refreshSucceeded=false;
  cancelDeferredHome();
  state.busy=true;state.commandInProgress=command;state.error='';clearToast();
  if(command){state.commandReceipt='';state.studentMetadata=null;}
  if(state.navigationPending)show();
  else {
    const main=$('#main');
    main?.classList.add('loading');
    main?.setAttribute('aria-busy','true');
    $('#workspace-status')?.insertAdjacentHTML('afterbegin','<p class="request-status" role="status">Working on your request…</p>');
  }
  try {
    const outcome=await workspaceOperation({
      perform:fn,command,current,
      receipt:()=>typeof message==='function'?message():message,
      refresh:async()=>{
        if(!state.navigationPending||state.forceFullRefresh)state.studentMetadata=null;
        await refresh({reuseWorkspace:state.navigationPending&&!state.forceFullRefresh});
      }
    });
    if(!current())return;
    if(['saved-refresh-failed','load-failed','unknown','rejected'].includes(outcome.kind))state.studentMetadata=null;
    if(outcome.kind==='saved-refresh-failed'){
      state.commandReceipt=outcome.receipt;
      state.loadFailed=true;
      state.error='Your change was confirmed, but the latest records could not be loaded. Retry loading this page; do not submit the change again.';
    }else if(outcome.kind==='load-failed'){
      state.loadFailed=true;
      state.error=state.workspace?outcome.error.message:workspaceOpenError(outcome.error,uiContext.demo);
    }else if(outcome.kind==='unknown'||outcome.kind==='rejected'){
      state.error=outcome.error.message;
      preserveRejected=outcome.kind==='rejected'&&[400,422].includes(outcome.error.status)&&
        rejectedScope!==null&&rejectedEditor.isConnected&&rejectedScope===editorScope()&&!state.navigationPending;
    }else if(outcome.kind==='saved'||outcome.kind==='loaded'){
      refreshSucceeded=outcome.kind==='loaded';
      state.loadFailed=false;
      const receipt=outcome.receipt||state.commandReceipt;
      state.commandReceipt='';
      if(receipt)toast(receipt);
    }
  } finally {
    if(current()){
      state.commandInProgress=false;state.busy=false;state.navigationPending=false;state.forceFullRefresh=false;
      if(!preserveRejected||!showRejectedEditor()){
        show();
        if(refreshSucceeded)restoreRefreshDrafts(refreshDrafts);
      }
      startDeferredHome();
    }
  }
}

function confirmChange(message, label) {
  const dialog = $('#action-confirmation');
  if (dialog.open) return Promise.resolve(false);
  $('#confirmation-message').textContent = message;
  $('button[value=confirm]', dialog).textContent = label;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), {once:true});
    dialog.showModal();
  });
}

function focusHeading(selector) {
  const heading = $(selector);
  if (heading) {
    heading.tabIndex = -1;
    heading.focus();
  }
}

document.addEventListener('click', async event => {
  const nav = event.target.closest('[data-go]');
  if (nav) {
    if(nav instanceof HTMLAnchorElement){
      if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
      if(new URL(nav.href).origin!==location.origin)return;
      event.preventDefault();
    }
    // Read-only navigation can supersede an in-flight navigation, but not a write.
    if(nav.dataset.go===state.view&&!(state.view==='documents'&&state.projectId))return;
    if(state.busy&&!state.navigationPending)return;
    if(state.navigationPending){
      controller.abort();controller=new AbortController();state.generation++;state.busy=false;
    }
    state.mobileMenuOpen=false;
    if(!['records','imports'].includes(nav.dataset.go))state.importHistoryRequested=false;
    if(nav.dataset.go==='imports'){state.departmentRecordId=null;state.recordScope='directory';}
    if(!['overview','appointments'].includes(nav.dataset.go))state.leadershipCandidatesRequested=false;
    state.view=nav.dataset.go;state.openFromHistory=false;state.projectId=null;state.courseReviewId=null;
    if(state.role==='Coordinator'||departmentRole())writeCourseLocation();
    if(personalRole())writeWorkLocation();
    state.navigationPending=true;
    await work(async () => {},'');
    focusHeading('#main h1');
    return;
  }
  const target = event.target.closest('[data-action]'); if (!target) return;
  const action = target.dataset.action;
  if(action==='startup-retry'){location.reload();return;}
  if(state.commandInProgress)return;
  if(action==='reset-intake-draft'){
    if(state.role!=='Admin'||state.view!=='imports'||state.busy)return;
    if(state.intakeDraft&&!await confirmChange('Discard the current file mapping and preview? No records have been imported by this draft.','Choose another file'))return;
    state.intakeDraft=null;show();return;
  }
  if(action==='retry-faculty-panel'){await refreshFacultyPanel(target.dataset.panel);return;}
  if(action==='retry-home-notifications'){await retryHomeNotifications();return;}
  if(action==='deadline-page'){const n=state.courseNotifications||{};await loadDeadlinePage(Number(target.dataset.page),n.q||'',n.filter||'ALL');return;}
  if(['telegram-load','telegram-start','telegram-unlink'].includes(action)){await telegramPreferenceAction(action);return;}
  if(action==='load-import-history'||action==='load-leadership-candidates'){
    if(state.busy||state.loadFailed)return;
    if(action==='load-import-history'){
      if(state.role!=='Admin'||!['records','imports'].includes(state.view)||state.view==='records'&&state.departmentRecordId)return;
      state.importHistoryRequested=true;
    }else{
      if(!departmentRole()||!['overview','appointments'].includes(state.view))return;
      state.leadershipCandidatesRequested=true;
    }
    writeCourseLocation();
    const generation=state.generation;
    const context={alias:state.alias,role:state.role,signal:controller.signal};
    const dept=state.workspace.department.id;
    await work(async()=>{},'',async()=>{
      try{
        if(action==='load-import-history'){
          const intakeMode=state.view==='records'&&state.recordScope==='intake';
          const listing=await api('/api/v1/staff/departments/'+dept+'/intake','POST',{
            action:'LIST',kind:state.intakeKind||'STUDENT',q:intakeMode?state.intakeQuery||'':'',
            page:intakeMode?state.intakePage||1:1,batchPage:state.batchPage||1
          },context);
          if(generation===state.generation){state.intakeListing=listing;state.intakeError='';}
        }else{
          const listing=await appointmentCandidates(dept,context);
          if(generation===state.generation)state.appointmentCandidates=listing;
        }
      }catch(error){
        if(error.name==='AbortError'||error.status===401||error.status===403)throw error;
        if(generation===state.generation&&action==='load-import-history')state.intakeError=error.message;
      }
    });
    focusHeading(action==='load-import-history'?'#intake-history':'#leadership-candidates');
    return;
  }
  if(['home-offering-open','home-offerings-next','home-offerings-first'].includes(action)){
    if(state.role!=='Student'||state.view!=='overview'||!state.homeOverview||state.busy)return;
    if(action==='home-offering-open'){
      const offering=state.homeOverview.cards.find(c=>c.offering.id===target.dataset.offering);
      if(!offering||!['teams','projects','documents'].includes(target.dataset.destination))return;
      state.offeringId=offering.offering.id;state.homeProjectId=null;state.homeProjectCursor=null;
      state.projectId=null;state.proposalDraft=null;state.workPage=1;state.workQuery='';
      state.view=target.dataset.destination;state.workOffering=state.view==='documents'?state.offeringId:'';
    }else if(action==='home-offerings-next'){
      if(!state.homeOverview.nextCursor)return;
      state.homeOfferingCursor=state.homeOverview.nextCursor;
    }else state.homeOfferingCursor=null;
    writeWorkLocation();state.navigationPending=true;await work(async()=>{},'');
    focusHeading('#main h1');return;
  }
  if(['select-home-project','home-project-next','home-project-first'].includes(action)){
    if(state.role!=='Student'||state.view!=='overview'||!state.studentHomeSelection||state.busy)return;
    if(action==='select-home-project'){
      if(!state.projects.some(p=>p.id===target.dataset.project))return;
      state.homeProjectId=target.dataset.project;
    }else if(action==='home-project-next'){
      const cursor=state.studentHomeSelection.projectPage?.nextCursor;
      if(!cursor)return;
      state.homeProjectCursor=cursor;
    }else state.homeProjectCursor=null;
    writeWorkLocation();
    state.navigationPending=true;
    await work(async()=>{},'');
    focusHeading('#student-next-title');
    return;
  }
  if(state.role==='Faculty'&&state.view==='overview'&&state.facultyProjection){
    const match=/^(faculty-panels|guide-inbox|committee)-(prev|next)$/.exec(action);
    if(match){
      const key={'faculty-panels':'presentation','guide-inbox':'guide','committee':'committee'}[match[1]];
      await refreshFacultyPanel(key,match[2]==='next'?1:-1);
      return;
    }
  }
  if(action==='focus-synopsis'){const heading=$('#synopsis-action-heading');if(heading){heading.focus();heading.scrollIntoView({block:'start'});}return;}
  if(['open-department-record','close-department-record'].includes(action)&&!state.busy){
    state.departmentRecordId=target.dataset.id||null;
    writeCourseLocation();
    await work(async()=>{},'');
    focusHeading('#main h1');
    return;
  }
  if(action==='export-intake-issues'){
    const issues=state.intakeDraft?.preview?.issues;
    if(!issues?.length)return;
    const report=['Record,Issue',...issues.map(issue=>`${Number(issue.row)},"${issue.message.replaceAll('"','""')}"`)].join('\r\n');
    const url=URL.createObjectURL(new Blob([report],{type:'text/csv;charset=utf-8'}));
    const link=document.createElement('a');
    link.href=url;link.download='department-import-corrections.csv';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    return;
  }
  const actionGeneration=state.generation;
  if(action==='finalize'){
    const review=currentReview();
    if(!await confirmChange(review?`Finalize ${review.label} for ${review.projectTitle} (round ${review.round||1}, ${review.roster?.length??0} recorded roster members)? Your contribution is locked; later changes require a correction.`:'Later changes require a correction.','Finalize evaluation'))return;
  }
  if(action==='submit-document'&&state.role==='Student'&&!target.dataset.requirement){
    const project=state.documents?.projects.find(p=>p.id===target.dataset.project),version=project?.case?.versions.find(v=>v.id===target.dataset.id);
    if(!version||String(project.case.version)!==target.dataset.version)return;
    if(!await confirmChange('Submit synopsis version '+version.version+' for '+project.title+'? This creates a new attempt; previous evidence and decisions remain in history.','Submit synopsis'))return;
  }
  if(actionGeneration!==state.generation||state.commandInProgress||!target.isConnected)return;
  if(action==='add-course-stage'){target.closest('form').querySelector('.course-stages').insertAdjacentHTML('beforeend',courseStageEditor(state.courseDetail,esc));return;}
  if(action==='remove-course-stage'){target.closest('.course-stage').remove();return;}
  if(action==='edit-course-deadline'){state.editCourseDeadline=target.dataset.id;show();return;}
  if(action==='cancel-course-deadline'){state.editCourseDeadline=null;show();return;}
  if(action==='edit-requirement'){state.editRequirementId=target.dataset.id;state.view='setup';show();return;}
  if(action==='cancel-requirement-edit'){state.editRequirementId=null;show();return;}
  if(action==='revise-setup'){state.reviseSetupId=target.dataset.id;state.view='setup';show();return;}
  if(action==='offering-settings'){state.staffOfferingId=target.dataset.id;state.view='documents';writeCourseLocation();await work(async()=>{},'');focusHeading('#main h1');return;}
  if(action==='all-offering-settings'){state.staffOfferingId=null;writeCourseLocation();show();focusHeading('#main h1');return;}
  if(action==='edit-offering'){state.editOfferingId=target.dataset.id;show();$('.offering-task[open] summary')?.focus();return;}
  if(action==='cancel-offering-edit'){state.editOfferingId=null;show();return;}
  if(action==='add-review-section'){
    const container=target.closest('form').querySelector('[data-review-sections]');
    container.insertAdjacentHTML('beforeend',reviewSectionRow);
    container.lastElementChild.querySelector('input').focus();return;
  }
  if(action==='remove-review-section'){
    const form=target.closest('form');target.closest('[data-review-section]').remove();
    form.querySelector('[data-action="add-review-section"]').focus();return;
  }
  if(action==='add-stage'){target.closest('form').querySelector('.stages-editor').insertAdjacentHTML('beforeend',stageEditor());return;}
  if(action==='add-criterion'){target.closest('.stage-editor').querySelector('.criteria-editor').insertAdjacentHTML('beforeend',criterionRow());return;}
  if(action==='choose-role'){await switchRole(target.dataset.role);return;}
  if(action==='guide-history-prev'||action==='guide-history-next'){
    const page=state.guideHistoryProject===state.projectId?state.guideHistoryPage:1;
    state.guideHistoryProject=state.projectId;
    state.guideHistoryPage=Math.max(1,page+(action.endsWith('next')?1:-1));
    await work(async()=>{},'');return;
  }
  if(['guide-options-prev','guide-options-next','guide-inbox-prev','guide-inbox-next'].includes(action)){
    const options=action.startsWith('guide-options'),field=options?'guideOptionsPage':'guideInboxPage';
    const page=options&&state.guidePageProject!==state.projectId?1:(state[field]||1);
    if(options)state.guidePageProject=state.projectId;
    state[field]=Math.max(1,page+(action.endsWith('next')?1:-1));
    await work(async()=>{},'');return;
  }
  if(action==='faculty-panels-prev'||action==='faculty-panels-next'){
    state.facultyPanelPage=Math.max(1,(state.facultyPanelPage||1)+(action.endsWith('next')?1:-1));
    await work(async()=>{},'');return;
  }
  if(action==='panel-prev'||action==='panel-next'){
    state.panelReview=state.reviewId;state.panelPage=Math.max(1,(state.panelPage||1)+(action==='panel-next'?1:-1));
    await work(async()=>{},'');return;
  }
  if(action==='committee-prev'||action==='committee-next'){
    state.committeePage=Math.max(1,(state.committeePage||1)+(action==='committee-next'?1:-1));
    await work(async()=>{},'');return;
  }
  if(action==='edit-proposal'){state.proposalDraft=null;show();return;}
  if(action==='all-documents'&&!personalRole()&&state.role!=='HOD'){state.projectId=null;show();return;}
  if(action==='all-documents')state.projectId=null;
  if(action==='work-page')state.workPage=Number(target.dataset.page);
  if (action === 'close-document') { cancelPreviewRequests(); $('#document-preview')?.close(); return; }
  if (action==='preview-document') {
    const box=$('#document-preview');if(!box)return;
    const context={alias:state.alias,role:state.role,generation:state.generation};
    const id=target.dataset.id,page=Number(target.dataset.page||1);
    const headers={...reviewerHeaders(context.alias),...(context.role?{'X-Smartpro-Role':context.role}:{})};
    const url=n=>`/api/v1/document-versions/${id}/content?preview=1&page=${n}`;
    cancelPreviewRequests();
    const request=new AbortController();previewRequest=request;
    const current=()=>previewRequest===request&&box.open&&context.generation===state.generation;
    const status=$('#preview-status'),nav=$('#preview-pages'),download=$('[data-action=download-document]',box);
    clearPreviewImage(box);
    status.textContent='Loading PDF page…';status.hidden=false;
    nav.textContent='';download.disabled=true;delete download.dataset.id;
    box.setAttribute('aria-busy','true');
    if(!box.open){
      box.onclose=()=>{
        if(box.open)return;
        cancelPreviewRequests();clearPreviewImage(box);
        box.removeAttribute('aria-busy');nav.textContent='';status.textContent='';download.disabled=true;delete download.dataset.id;
        if(target.isConnected)target.focus();
      };
      box.showModal();
    }
    try{
      const response=await fetch(url(page),{headers,signal:request.signal,cache:'no-store'});
      if(!response.ok)throw new Error((await response.json()).detail?.message||'Document access denied');
      const pages=Number(response.headers.get('X-Document-Pages')),blob=await response.blob();
      if(!current())return;
      if(!Number.isSafeInteger(pages)||pages<page||blob.type!=='image/png')throw new Error('Invalid PDF preview response');
      const image=$('img',box);
      previewURL=URL.createObjectURL(blob);image.src=previewURL;
      await image.decode();
      if(!current())return;
      image.hidden=false;status.textContent='';status.hidden=true;
      download.dataset.id=id;download.disabled=false;
      nav.innerHTML=`<span role="status">Page ${page} of ${pages}</span>${page>1?`<button class="secondary" data-action="preview-document" data-id="${esc(id)}" data-page="${page-1}">Previous page</button>`:''}${page<pages?`<button class="secondary" data-action="preview-document" data-id="${esc(id)}" data-page="${page+1}">Next page</button>`:''}`;
      // One delayed, cancellable next-page warmup; do not retain private images client-side.
      // Every actual page request still authorizes and verifies the current PDF.
      if(page<pages&&!navigator.connection?.saveData){
        previewTimer=setTimeout(async()=>{
          if(!current()||document.visibilityState!=='visible')return;
          const warmup=new AbortController();previewWarmup=warmup;
          try{const next=await fetch(url(page+1),{headers,signal:warmup.signal,cache:'no-store',priority:'low'});if(next.ok)await next.blob();else await next.body?.cancel();}catch{}
          finally{if(previewWarmup===warmup)previewWarmup=null;}
        },500);
      }
    }catch(error){
      if(current()&&error.name!=='AbortError'){
        clearPreviewImage(box);status.textContent=error.message||'Preview unavailable';status.hidden=false;
        const retry=document.createElement('button');retry.className='secondary';retry.textContent='Retry preview';
        Object.assign(retry.dataset,{action:'preview-document',id,page:String(page)});nav.replaceChildren(retry);
      }
    }finally{if(current())box.removeAttribute('aria-busy');}
    return;
  }
  if(action==='download-document'){
    try{
      const context={alias:state.alias,role:state.role,generation:state.generation,signal:controller.signal};
      const response=await fetch(`/api/v1/document-versions/${target.dataset.id}/content?download=1`,{headers:{...reviewerHeaders(context.alias),...(context.role?{'X-Smartpro-Role':context.role}:{})},signal:context.signal});
      if(!response.ok)throw new Error((await response.json()).detail?.message||'Document access denied');
      const blob=await response.blob();if(context.generation!==state.generation)return;
      const url=URL.createObjectURL(blob),link=document.createElement('a');
      link.href=url;link.download=target.dataset.filename||'synopsis.pdf';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(error){if(error.name!=='AbortError'){state.error=error.message;show();}}
    return;
  }
  if(['end-assignment','revoke-operation','revoke-faculty-delegation'].includes(action)&&!target.dataset.confirmed){target.insertAdjacentHTML('afterend',`<button class="danger" data-action="${action}" data-id="${target.dataset.id}" data-confirmed="yes">Confirm and preserve history</button>`);target.disabled=true;return;}
  if(action==='revoke-coordinator'&&!target.dataset.confirmed){target.insertAdjacentHTML('afterend',`<button class="danger" data-action="revoke-coordinator" data-id="${target.dataset.id}" data-confirmed="yes">Confirm revocation and end delegated access</button>`);target.disabled=true;return;}
  if(action==='approve-setup'&&!target.dataset.confirmed){const article=target.closest('article');article.querySelector('details').open=true;target.insertAdjacentHTML('afterend',`<button class="primary" data-action="approve-setup" data-id="${target.dataset.id}" data-confirmed="yes">Confirm academic authorization</button>`);target.disabled=true;return;}
  if (action === 'logout' && uiContext.reviewerAuth) {
    const response=await fetch('/reviewer/logout',{method:'POST',headers:reviewerHeaders(state.alias)});
    if(!response.ok){state.error='Sign-out failed. Please try again.';show();return;}
    sessionStorage.removeItem('smartpro.identity');
    location.assign('/reviewer/login');
    return;
  }
  if (action === 'logout' || action === 'login') {
    resetIdentityScope(action==='login'?target.dataset.alias:null,null);
    writeCourseLocation(true);writeWorkLocation(true);
    clearToast();
    if (state.alias) {
      sessionStorage.setItem('smartpro.identity',state.alias);
      sessionStorage.removeItem('smartpro.role.'+state.alias);
      await work(async () => {},'');
    }
    else { sessionStorage.removeItem('smartpro.identity'); show(); }
    return;
  }
  if(state.busy)return;
  if(action==='return-to-course'){
    state.courseReviewId=null;
    // The assessment route carries a project ID for its own evidence. It is
    // not an instruction to open evidence when returning to the filtered queue.
    if(['evaluation','assignments','submissions','results'].includes(state.courseSection))state.courseProjectId=null;
  }
  if(action==='open-course'){state.prcQuery='';state.prcFilter='all';state.prcSort='recent';state.prcPage=1;state.finalRevisionPageNumber=1;state.finalRevisionAnchor=null;state.queueQuery='';state.queueStatus='all';state.queuePage=1;state.courseProjectId=null;state.courseReviewId=null;state.courseId=target.dataset.id;state.appointmentPage=1;state.editCourseAppointment=null;state.courseSection=target.dataset.section||'overview';state.view='courses';}
  if(action==='close-course'){state.courseProjectId=null;state.courseReviewId=null;state.courseId=null;state.editCourseAppointment=null;}
  if(action==='queue-page'){if(state.courseSection==='prc')state.prcPage=Number(target.dataset.page);else state.queuePage=Number(target.dataset.page);}
   if(action==='final-revision-page')state.finalRevisionPageNumber=Number(target.dataset.page);
   if(action==='guide-correction-page')state.guideCorrectionPage=Number(target.dataset.page);
  if(action==='course-section'){state.courseReviewId=null;state.courseProjectId=null;state.courseSection=target.dataset.section;}
  if(action==='assessment-evidence'){state.courseReviewId=null;state.courseSection='evaluation';state.courseProjectId=target.dataset.project;}
  if(action==='course-project-evidence')state.courseProjectId=state.courseProjectId===target.dataset.project?null:target.dataset.project;
  if(action==='edit-course-appointment'){state.editCourseAppointment=target.dataset.id;show();return;}
  if(action==='cancel-course-appointment'){state.editCourseAppointment=null;show();return;}
  if (action === 'open-project') {state.openFromHistory=['history','notifications'].includes(state.view);if(state.projectId!==target.dataset.project){state.guideCorrectionPage=1;state.guideCorrectionAnchor=null;}state.projectId=target.dataset.project;state.view='documents';}
  if (action === 'open-review') {
    state.reviewId = target.dataset.review;
    if(state.role==='Coordinator'&&state.view==='courses'&&state.courseId){state.courseReviewId=state.reviewId;state.courseProjectId=target.dataset.project||currentReview()?.projectId||null;}
    else state.view = state.workspace.access.student ? 'results' : 'evaluations';
  }
  if(personalRole()&&['open-project','open-review','all-documents','work-page','guide-correction-page'].includes(action))writeWorkLocation();
  if((state.role==='Coordinator'||departmentRole())&&['open-review','open-course','close-course','course-section','return-to-course','course-project-evidence','assessment-evidence','queue-page','final-revision-page'].includes(action))writeCourseLocation();
  const readOnlyActions=new Set(['refresh','open-review','open-course','close-course','course-section','return-to-course','course-project-evidence','assessment-evidence','queue-page','work-page','all-documents','open-project','guide-correction-page','final-revision-page']);
  if(readOnlyActions.has(action)){state.navigationPending=true;state.forceFullRefresh=action==='refresh';}
  await work(async () => {
    if(['end-assignment','revoke-operation'].includes(action))await api(staffBase()+'/assignment-management','POST',action==='end-assignment'?{action:'END_ASSIGNMENT',assignmentId:target.dataset.id}:{action:'REVOKE_OPERATION',grantId:target.dataset.id});
    if(action==='revoke-faculty-delegation')await api(deptBase()+'/delegations/revoke','POST',{expectedRevision:state.academic.revision,grantId:target.dataset.id});
    if(action==='revoke-coordinator')await api(deptBase()+'/coordinators/revoke','POST',{expectedRevision:state.academic.revision,mandateId:target.dataset.id,reason:''});
    if(['approve-setup','apply-setup'].includes(action)) await api(staffBase()+'/setup','POST',{action:action==='approve-setup'?'APPROVE':'APPLY',requestId:target.dataset.id});
    if (action === 'configure-offering') await documentCommand('CONFIGURE',{instructionId:target.dataset.id});
    if (action === 'submit-document') await documentCommand('SUBMIT',{projectId:target.dataset.project,documentVersionId:target.dataset.id,expectedCaseVersion:Number(target.dataset.version),...(target.dataset.requirement?{requirementKey:target.dataset.requirement}:{})});
    if (action === 'enroll') await api('/api/v1/demo/enrollment','POST',{});
    if (action === 'join') await api(`/api/v1/teams/${target.dataset.id}/memberships`,'POST',{});
    if (action === 'leave') await api(`/api/v1/memberships/${target.dataset.id}/end`,'POST',{});
    if (action === 'transfer') await api(`/api/v1/memberships/${state.memberships[0].id}/transfer`,'POST',{targetTeamId:target.dataset.id});
    const courseActions={
      'apply-course-requirement':()=>({action:'APPLY_REQUIREMENT',policyId:target.dataset.id,expectedPolicyId:target.dataset.current||null}),
      'complete-course-milestone':()=>({action:'COMPLETE_MILESTONE',deadlineId:target.dataset.id,projectId:target.dataset.project}),

    };
    if(courseActions[action])await api(`/api/v1/courses/offerings/${target.dataset.offering}/commands`,'POST',courseActions[action]());
    if(action==='apply-course-correction')await api(`/api/v1/courses/offerings/${target.dataset.offering}/commands`,'POST',{action:'APPLY_CORRECTION',requestId:target.dataset.id,exceptional:target.dataset.exceptional==='yes'},evaluatorContext());
    if (action === 'finalize'){
      if(state.role==='Coordinator'&&!canMarkHere(state.reviewId,target.dataset.id))throw new Error('This assessment is not assigned to you.');
      await api(deptBase()+`/assessments/${target.dataset.id}/finalize`,'POST',{expectedAssessmentVersion:Number(target.dataset.version),reason:''},evaluatorContext());
    }
  }, readOnlyActions.has(action)?'':action==='submit-document'?'Document submitted. The new attempt is recorded in project history.':'Change saved with audit history',load,!readOnlyActions.has(action));
  if(action==='course-project-evidence'&&state.courseSection==='prc'&&!state.courseProjectId){
    const prior=[...document.querySelectorAll('.prc-progress-table [data-action="course-project-evidence"]')].find(el=>el.dataset.project===target.dataset.project);
    if(prior){prior.focus();prior.scrollIntoView({block:'nearest'});}
    else focusHeading('#prc-queue-title');
  }else if (['open-review','open-course','close-course','course-section','return-to-course','course-project-evidence','assessment-evidence','queue-page','work-page','all-documents','open-project','guide-correction-page','final-revision-page'].includes(action)) focusHeading(action==='course-section'?(state.role==='Coordinator'?'#main .coordinator-course-heading h1':'#main .course-header + .panel h2, #main .course-header + .heading h1'):'#main h1, #main .panel h2');
});

document.addEventListener('change', async event => {
  if(event.target.name==='requiresSynopsis'){updateSynopsisControls(event.target.form);return;}
  if(state.commandInProgress){if(event.target.id==='activeRole')event.target.value=state.role;if(event.target.id==='offeringChoice')event.target.value=selectedOffering();if(event.target.id==='reviewSelect')event.target.value=state.reviewId;return;}
  if(event.target.id==='activeRole'){await switchRole(event.target.value);return;}
  if(event.target.id==='staffOfferingChoice'){state.staffOfferingId=event.target.value;show();return;}
  if(event.target.id==='projectId')fillReviewSchemes();
  if(event.target.id==='offeringChoice') {controller.abort();controller=new AbortController();state.generation++;state.busy=false;state.offeringId=event.target.value;state.homeProjectId=null;state.homeProjectCursor=null;state.workPage=1;state.proposalDraft=null;state.projectId=null;if(personalRole())writeWorkLocation();state.projects=[];state.memberships=[];state.documents=null;show();await work(async()=>{},'');}
  if (event.target.id === 'reviewSelect') { state.reviewId = event.target.value; if(personalRole())writeWorkLocation(); state.navigationPending=true; await work(async () => {},''); }
});
function filterProjects(){const term=($('#projectSearch')?.value||'').toLowerCase(),status=$('#reviewFilter')?.value||'';let count=0;document.querySelectorAll('[data-search-record]').forEach(record=>{record.hidden=!record.dataset.searchRecord.toLowerCase().includes(term)||(status&&record.dataset.reviewStatus!==status);if(!record.hidden)count++;});if($('#searchEmpty'))$('#searchEmpty').hidden=count>0;}
document.addEventListener('change',event=>{if(event.target.id==='courseFramework'){state.selectedCourseFramework=event.target.value;show();}if(event.target.id==='reviewFilter')filterProjects();});
document.addEventListener('input', event => { if(event.target.id==='projectSearch')filterProjects(); if (event.target.name === 'mark') { const finalize = $('[data-action="finalize"]'); if (finalize) { finalize.disabled = true; finalize.title = 'Save the edited marks before finalizing'; } } });
document.addEventListener('submit', async event => {
  const form = event.target.closest('[data-form]'); if (!form) return; event.preventDefault();
  if(form.dataset.form==='telegram-confirm'){await telegramPreferenceAction('telegram-confirm',form.elements.code.value);return;}
  if(form.dataset.form==='deadline-filter'){await loadDeadlinePage(1,form.elements.q.value,form.elements.filter.value);return;}
  if(state.busy)return;
  const formGeneration=state.generation;
  const values = Object.fromEntries(new FormData(form)), type = form.dataset.form;
  const leadershipAction=form.dataset.leadership;
  if(leadershipAction==='RESIGN_HOD'&&!await confirmChange('Your HOD term will end. A department Admin can appoint the successor.','End my HOD term'))return;
  if(leadershipAction==='END_ADMIN'||leadershipAction==='REPLACE_ADMIN'||leadershipAction==='APPOINT_ADMIN'){
    const selected=form.elements.namedItem('appointmentId')?.selectedOptions?.[0]?.textContent;
    const successor=form.elements.namedItem('userId')?.selectedOptions?.[0]?.textContent;
    if(leadershipAction==='END_ADMIN'&&!await confirmChange(`End the Admin appointment for ${selected||'the selected person'}? Department operations access ends; earlier records remain.`,'End Admin appointment'))return;
    if(leadershipAction==='REPLACE_ADMIN'&&!await confirmChange(`Replace ${selected||'the current Admin'} with ${successor||'the selected faculty member'}? The previous term ends and the successor term begins atomically.`,'Replace Admin'))return;
    if(leadershipAction==='APPOINT_ADMIN'&&!await confirmChange(`Appoint ${successor||'the selected faculty member'} as department Admin?`,'Appoint Admin'))return;
  }
  if(type==='guide-response'){
    const decision=event.submitter?.value;
    if(!['ACCEPT','DECLINE'].includes(decision))return;
    if(!await confirmChange((decision==='ACCEPT'?'Accept ':'Decline ')+(form.dataset.title||'this team')+'? '+(decision==='ACCEPT'?'The service rechecks eligibility and capacity before recording the assignment.':'The request history will be retained.'),decision==='ACCEPT'?'Accept team':'Decline request'))return;
  }
  if(type==='final-revision-authorization'){
    if(!['true','false'].includes(values.approved))return;
    const approve=values.approved==='true';
    if(!await confirmChange(approve?'Approve the exact correction request and publish its successor overall release? Earlier releases remain in history.':'Decline this correction? The current published result stays unchanged.',approve?'Approve and publish':'Decline correction'))return;
  }
  if(type==='course-final'){
    const title=form.dataset.title||state.courseEvaluationQueue?.projects.find(p=>p.id===form.dataset.project)?.title||state.courseDocumentListing?.projects.find(p=>p.id===form.dataset.project)?.title||state.documents?.projects.find(p=>p.id===form.dataset.project)?.title;
    if(!await confirmChange(title?`Publish the overall result for ${title}? Ordinary document revisions will close; earlier academic evidence stays on record.`:'Publishing the overall result closes ordinary document revisions for this project.','Publish overall result'))return;
  }
  if(type==='publish'){
    const review=currentReview();
    if(!await confirmChange(review?`Publish ${review.label} for ${review.projectTitle}? Students will be able to see these stage results. This is not overall publication.`:'Students will be able to see the results for this assessment stage.','Publish stage results'))return;
  }
  if(formGeneration!==state.generation||state.busy||!form.isConnected)return;
  if(type==='prepare-proposal'){const file=form.querySelector('input[type=file]')?.files[0];if(file&&file.size>state.proposalConfig.maxBytes){state.error='The PDF exceeds this offering’s file limit.';show();return;}state.proposalDraft={offeringId:selectedOffering(),teamId:state.memberships[0].teamId,title:values.title.trim(),description:values.description.trim(),file};show();return;}
  if(type==='department-offering-search'||type==='department-offering-page'||type==='leadership-history-search'||type==='appointment-candidate-search'){
    if(state.busy)return;
    const candidateOnly=type==='appointment-candidate-search'||form.dataset.list==='candidates';
    const previousCandidate={candidateQuery:state.candidateQuery,candidatePage:state.candidatePage};
    if(type==='appointment-candidate-search'){
      state.candidateQuery=values.q.trim();state.candidatePage=1;
    }else if(type==='leadership-history-search'){
      state.leadershipSearch=values.q.trim();state.leadershipPage=1;
    }else if(type==='department-offering-search'){
      state.departmentOfferingSearch=values.q.trim();
      state.departmentAvailability=values.availability;
      state.departmentOfferingPage=1;
    }else if(form.dataset.list==='candidates')state.candidatePage=Number(form.dataset.page);
    else if(form.dataset.list==='leadership')state.leadershipPage=Number(form.dataset.page);
    else if(form.dataset.list==='appointments'){
      state.appointmentPage=Number(form.dataset.page);
      state.editCourseAppointment=null;
    }else state.departmentOfferingPage=Number(form.dataset.page);
    writeCourseLocation();
    if(candidateOnly&&state.appointmentCandidates){
      const generation=state.generation;
      const context={alias:state.alias,role:state.role,signal:controller.signal};
      await work(async()=>{},'',async()=>{
        try {
          const listing=await appointmentCandidates(state.workspace.department.id,context);
          if(generation===state.generation)state.appointmentCandidates=listing;
        } catch(error) {
          if(generation===state.generation)Object.assign(state,previousCandidate);
          throw error;
        }
      });
      if(generation===state.generation)$('[data-form="appointment-candidate-search"] input')?.focus();
      return;
    }
    await work(async()=>{},'');
    focusHeading(type==='leadership-history-search'||form.dataset.list==='leadership'?'#leadership-history':form.dataset.list==='appointments'?'#appointment-history':'#department-offerings');
    return;
  }
  if(type==='department-record-search'||type==='department-record-page'||type==='intake-target-search'){
    if(state.busy)return;
    if(type==='intake-target-search'){
      state.targetQuery=values.q.trim();state.targetPage=1;
    }else if(type==='department-record-search'){
      state.targetQuery='';state.targetPage=1;
      state.recordScope=values.scope;state.intakeKind=values.kind;state.intakeQuery=values.q.trim();state.intakePage=1;
    }else if(form.dataset.list==='accounts')state.targetPage=Number(form.dataset.page);
    else if(form.dataset.list==='batches'){state.importHistoryRequested=true;state.batchPage=Number(form.dataset.page);}
    else state.intakePage=Number(form.dataset.page);
    writeCourseLocation();
    await work(async()=>{},'');
    focusHeading(type==='intake-target-search'||form.dataset.list==='accounts'?'#intake-link':form.dataset.list==='batches'?'#intake-history':'#intake-records');
    return;
  }
  if(type==='work-search'){
    state.workQuery=values.q.trim();state.workPage=1;
    state.workOffering=values.offering||'';
    writeWorkLocation();
    await work(async()=>{},'');
    focusHeading('#main h1');
    return;
  }
  if(type==='prc-filters'){
    state.prcQuery=values.q.trim();state.prcFilter=values.state;state.prcSort=values.sort;
    state.prcPage=1;state.courseProjectId=null;writeCourseLocation();state.navigationPending=true;
    await work(async()=>{},'');
    focusHeading('#prc-queue-title');
    return;
  }
  if(type==='queue-filters'){
    state.queueQuery=values.q.trim();
    state.queueStatus=values.status||'all';
    state.queuePage=1;
    state.courseProjectId=null;
    writeCourseLocation();
    await work(async()=>{},'');
    focusHeading('#queue-heading');
    return;
  }
  let outcome;
  await work(async () => {
    if(type==='guide-response'||type==='guide-approach'){
      const body=type==='guide-response'?{action:event.submitter.value,requestId:form.dataset.request}:{action:'REQUEST',facultyId:values.facultyId};
      outcome=type==='guide-response'?(body.action==='ACCEPT'?'Guide assignment confirmed.':'Guide request declined; history retained.'):'Guide request recorded.';
      try{await api('/api/v1/prc/projects/'+form.dataset.project+'/guide','POST',body);}
      catch(error){
        if(error.status!==409)throw error;
        await load();
        throw new Error('The Guide request or team capacity changed. Review the updated requests before trying again.');
      }
      return;
    }
    if(type.startsWith('committee-')){
      const {offering,member,faculty,term,attempt,version}=form.dataset;
      const body=type==='committee-appoint'?{action:'APPOINT',facultyId:values.facultyId}:
        type==='committee-member'?{action:event.submitter.value,memberId:member,facultyId:faculty,expectedTerm:term||null}:
        {action:'RECORD',attemptId:attempt,expectedVersion:Number(version),...values};
      await api('/api/v1/prc/offerings/'+offering+'/committee','POST',body);
      return;
    }
    if(type==='faculty-identity'){
      await api(staffBase()+'/records/'+state.departmentRecordId,'POST',{...values,action:form.dataset.operation});
      return;
    }
    if(type==='faculty-account'){
      const operation=form.dataset.operation,body={...values,action:operation};
      if(operation==='TERMINATE'&&values.confirmed!=='on')throw new Error('Confirm the Faculty access change');
      if(operation==='AMEND_TERM')body.validUntil=new Date(values.validUntil).toISOString();
      delete body.confirmed;
      await api(staffBase()+'/records/'+state.departmentRecordId,'POST',body);
      return;
    }
    if(type.startsWith('intake-')){
      const send=(body,key)=>api(staffBase()+'/intake','POST',body,{alias:state.alias,role:state.role,signal:controller.signal,key});
      const sendFile=(file,fields,key)=>{
        const body=new FormData();
        body.set('file',file);
        for(const [name,value] of Object.entries(fields))body.set(name,name==='mapping'?JSON.stringify(value):value);
        return send(body,key);
      };
      if(type==='intake-file'){
        const file=values.file;
        if(!file?.size)throw new Error('Choose a CSV or XLSX export.');
        if(values.source==='FORM_EXPORT'&&values.kind!=='STUDENT')throw new Error('Form exports are for student intake.');
        const sample=await sendFile(file,{action:'HEADERS'});
        state.intakeDraft={file,source:values.source,kind:values.kind,...sample};
      }else if(type==='intake-reconcile'){
        const row=state.intakeListing.records[Number(values.recordIndex)];
        await send({action:'RECONCILE',source:row.source,kind:row.kind,identityKey:row.identity_key,
          expectedBatchId:row.batch_id,userId:values.userId,confirmed:values.confirmed==='on',...(values.evidenceReference?{evidenceReference:values.evidenceReference}:{})});
        outcome='Verified account linked';
      }else{
        const draft=state.intakeDraft;
        const base={source:draft.source,kind:draft.kind};
        if(type==='intake-map'){
          const preview=await sendFile(draft.file,{action:'PREVIEW',...base,mapping:values});
          Object.assign(draft,{mapping:values,preview,key:crypto.randomUUID()});
        }else{
          const expected=draft.preview.revision?{expectedRevision:draft.preview.revision}:{};
          const imported=await sendFile(draft.file,{action:'APPLY',...base,...expected,mapping:draft.mapping,reference:values.reference,
            confirmed:values.confirmed==='on'},draft.key);
          if(imported.issues.length)draft.preview=imported;
          else { state.intakeOutcome={reference:values.reference,count:draft.preview.count,batchId:imported.batchId,counts:imported.counts}; state.intakeDraft=null; state.batchPage=1; state.importHistoryRequested=true; writeCourseLocation(true); outcome='Department records imported'; }
        }
      }
      return;
    }
    if(type==='leadership'){
      await api(staffBase()+'/leadership','POST',{action:leadershipAction,...values});
      if(leadershipAction==='RESIGN_HOD'){
        state.role=null;
        state.workspace=null;
        state.view='overview';
        sessionStorage.removeItem('smartpro.role.'+state.alias);
        sessionStorage.removeItem('smartpro.identity');
        state.alias=null;
        writeCourseLocation(true);
        outcome='Your HOD term ended. The department Admin can appoint a successor.';
      }
    }
    const coursePost=(offeringId,action,body)=>api(`/api/v1/courses/offerings/${offeringId}/commands`,'POST',{action,...body});
    if(type==='course-framework'){
      const stages=[...form.querySelectorAll('.course-stage')].map(row=>{const get=name=>row.querySelector(`[name=${name}]`).value,[schemeVersionId,schemeModeId]=get('stageRubric').split(':');return {key:get('stageKey'),name:get('stageName'),schemeVersionId,schemeModeId,policyId:get('stagePolicy'),weight:get('stageWeight'),required:get('stageRequired')==='true',opensAt:new Date(get('stageOpens')).toISOString(),deadline:new Date(get('stageDeadline')).toISOString()};});
      if(!stages.length)throw new Error('Add the approved assessment stage or stages first.');
      const cfg={stages,method:values.method,rounding:values.rounding,decimalPlaces:Number(values.decimalPlaces),scale:values.scale,allowFinalCorrections:values.allowFinalCorrections==='on',outsidePanelAuthorizer:values.outsidePanelAuthorizer==='true',maxExtensionDays:Number(values.maxExtensionDays),publicationRoles:new FormData(form).getAll('publicationRoles'),requirementPolicyIds:new FormData(form).getAll('requirementPolicyIds'),deadlineRules:{kinds:new FormData(form).getAll('deadlineKinds'),earliestAt:new Date(values.deadlineEarliest).toISOString(),latestAt:new Date(values.deadlineLatest).toISOString(),maxReminderHours:Number(values.maxReminderHours),completionRoles:new FormData(form).getAll('milestoneCompletionRoles')}};
      await coursePost(form.dataset.offering,'FRAMEWORK',{expectedVersion:Number(form.dataset.version),configuration:cfg,authority:state.role==='Admin'?instructionAuthority(values):null,reason:values.reason});
    }
    if(type==='course-plan')await coursePost(form.dataset.offering,'PLAN',{expectedVersion:Number(form.dataset.version),frameworkId:values.frameworkId,schedules:Object.fromEntries([...form.querySelectorAll('[data-stage]')].map(el=>[el.dataset.stage,new Date(el.value).toISOString()]))});
    if(type==='presentation-panel'){
      await api('/api/v1/reviews/'+state.reviewId+'/presentation-panel','POST',{offeringId:state.courseId,chairId:values.chairId,
        memberIds:new FormData(form).getAll('memberIds'),startsAt:new Date(values.startsAt).toISOString(),venue:values.venue,expectedVersion:Number(form.dataset.version)});
      outcome='Presentation schedule saved.';return;
    }
    if(type==='course-stage')await coursePost(form.dataset.offering,'CREATE_STAGE',{projectId:values.projectId,stageKey:values.stageKey,facultyIds:new FormData(form).getAll('facultyIds')});
    if(type==='course-final'){outcome='Overall result published. Its release is in project history.';await coursePost(form.dataset.offering,'PUBLISH_FINAL',{projectId:form.dataset.project,expectedVersion:0});}
    if(type==='guide-final-correction'){
      state.guideCorrectionPage=1;state.guideCorrectionAnchor=null;
      outcome='Correction request submitted to the responsible Coordinator. The published result is unchanged.';
      await coursePost(form.dataset.offering,'REQUEST_FINAL_REVISION',{projectId:form.dataset.project,expectedVersion:Number(form.dataset.version),studentId:values.studentId,marks:values.marks,reason:values.reason});
    }
    if(type==='guide-stage-evidence-correction'){
      state.guideCorrectionPage=1;state.guideCorrectionAnchor=null;
      outcome='Updated stage evidence submitted to the Coordinator. The published result remains unchanged until approval.';
      await coursePost(form.dataset.offering,'REQUEST_FINAL_REVISION',{projectId:form.dataset.project,expectedVersion:Number(form.dataset.version),mode:'STAGE_EVIDENCE',reason:values.reason});
    }
    if(type==='final-revision-authorization'){
      state.finalRevisionAnchor=null;
      const approved=values.approved==='true';
      await coursePost(form.dataset.offering,'AUTHORIZE_FINAL_REVISION',{requestId:form.dataset.id,approved});
      outcome=approved?'Correction approved. The revised overall result is published; its predecessor is retained.':'Correction declined. Published marks are unchanged.';
    }
    if(type==='course-correction-authorization')await coursePost(form.dataset.offering,'AUTHORIZE_CORRECTION',{requestId:form.dataset.id,approved:values.approved==='true',exceptional:form.dataset.exceptional==='yes'});
    if(type==='course-deadline'){
      const reminderHours=values.reminderHours.trim()?values.reminderHours.split(',').map(v=>Number(v.trim())):[];
      if(reminderHours.some(v=>!Number.isInteger(v)||v<0))throw new Error('Enter reminder timings as nonnegative whole hours.');
      await coursePost(form.dataset.offering,'DEADLINE',{deadlineKey:form.dataset.key||'deadline-'+crypto.randomUUID(),expectedVersion:Number(form.dataset.version),projectId:values.projectId||null,kind:values.kind,target:values.target,name:values.name,dueAt:new Date(values.dueAt).toISOString(),reminderHours,notifyRoles:new FormData(form).getAll('notifyRoles'),completionRole:values.kind==='MILESTONE'?values.completionRole:null,completionScope:values.kind==='MILESTONE'?values.completionScope:null,active:values.active==='true'});state.editCourseDeadline=null;
    }
    if(type==='reopen-synopsis')await coursePost(form.dataset.offering,'REOPEN_SYNOPSIS',{projectId:form.dataset.project,expectedCaseVersion:Number(form.dataset.version),comment:values.comment||''});
    if(type==='course-appointment'){await api(`/api/v1/courses/offerings/${form.dataset.offering}/coordinators`,'POST',{userId:values.userId,expectedVersion:Number(form.dataset.version),active:values.active==='true',validUntil:new Date(values.validUntil).toISOString(),responsibilities:new FormData(form).getAll('responsibilities'),reason:values.reason,authority:null});state.editCourseAppointment=null;}
    if(type==='guide')await api(staffBase()+`/projects/${form.dataset.project}/guide`,'POST',{facultyId:values.facultyId,expectedGuideId:form.dataset.current||null,reason:values.reason});
    if(type==='schedule')await api(deptBase()+`/reviews/${form.dataset.review}/schedule`,'POST',{scheduledAt:new Date(values.scheduledAt).toISOString(),expectedReviewVersion:Number(form.dataset.version),reason:values.reason});
    if(type==='appoint-coordinator')await api(deptBase()+'/coordinators','POST',{expectedRevision:state.academic.revision,userId:values.userId,validUntil:new Date(values.validUntil).toISOString(),reason:values.reason});
    if(type==='delegate-operation')await api(staffBase()+'/coordinator-operations','POST',{mandateId:values.mandateId,operation:values.operation,validUntil:new Date(values.validUntil).toISOString(),reason:values.reason});
    if(type.startsWith('policy-')){const payload=policyPayload(form,values);await recordConfiguration(payload.kind,payload.configuration,values);state.reviseSetupId=null;}
    if(type==='confirm-proposal')await submitProposal(state.proposalDraft);
    if(type.startsWith('setup-')) {const configuration={...values};delete configuration.reason;for(const key of ['hodMandateId','instructionReference','instructionConfirmed'])delete configuration[key];await recordConfiguration(type==='setup-cycle'?'CYCLE':type==='setup-type'?'TYPE':'DOCUMENT_NOT_REQUIRED',configuration,values);}
    if(type==='revise-evaluators')await api(deptBase()+`/reviews/${form.dataset.review}/management`,'POST',{expectedReviewRevision:Number(form.dataset.revision),facultyIds:new FormData(form).getAll('facultyIds')});
    if(type==='revise-roster')await api(deptBase()+`/reviews/${form.dataset.review}/roster`,'POST',{expectedReviewRevision:Number(form.dataset.revision),membershipIds:new FormData(form).getAll('membershipIds')});
    if(type==='revise-proposal')await api(`/api/v1/projects/${form.dataset.project}/proposal-details`,'POST',{expectedRevision:Number(form.dataset.revision),title:values.title,description:values.description});
    if(type==='configure-requirement'){await api(staffBase()+'/document-requirements','POST',{offeringId:values.offeringId,requirementKey:form.dataset.key||null,expectedPolicyId:form.dataset.id||null,name:values.name,opensAt:new Date(values.opensAt).toISOString(),closesAt:new Date(values.closesAt).toISOString(),maxBytes:Number(values.maxBytes),required:values.required==='on',allowApproval:values.allowApproval==='on',allowChanges:values.allowChanges==='on',allowRevisions:values.allowRevisions==='on',reviewerIds:new FormData(form).getAll('reviewerIds'),authority:instructionAuthority(values)});state.editRequirementId=null;}
    if(type==='delegate-faculty')await api(deptBase()+'/delegations','POST',{expectedRevision:state.academic.revision,roleAssignmentId:values.roleAssignmentId,permission:values.permission,projectId:values.projectId||null,validUntil:new Date(values.validUntil).toISOString()});
    if(type==='manage-cycle')await api(staffBase()+'/configuration-management','POST',{action:'CYCLE',cycleId:form.dataset.id,expectedRevision:Number(form.dataset.revision),code:values.code,startsOn:values.startsOn,endsOn:values.endsOn,authority:instructionAuthority(values)});
    if(type==='manage-availability')await api(staffBase()+'/offering-management','POST',{action:'AVAILABILITY',offeringId:form.dataset.id,expectedRevision:Number(form.dataset.revision),availability:values.availability,authority:instructionAuthority(values)});
    if(type==='configure-instruction') {
      const configuration={...values,requiresSynopsis:values.requiresSynopsis==='on',maxBytes:values.requiresSynopsis==='on'?Number(values.maxBytes):null,facultyApprovalEnabled:values.facultyApprovalEnabled==='on',teamCreationEnabled:values.teamCreationEnabled==='on'}; delete configuration.reason;
      for(const field of ['visibleFrom','visibleUntil'])configuration[field]=new Date(values[field]).toISOString();
      for(const field of ['submissionOpensAt','submissionClosesAt'])configuration[field]=configuration.requiresSynopsis?new Date(values[field]).toISOString():null;
      for(const key of ['hodMandateId','instructionReference','instructionConfirmed'])delete configuration[key];configuration.adminRoleId=state.setup.instructionSources.adminRoleId;if(state.editOfferingId){const current=state.management.offerings.find(o=>o.id===state.editOfferingId);await api(staffBase()+'/offering-management','POST',{action:'EDIT',offeringId:current.id,expectedRevision:current.management_revision,configuration,authority:instructionAuthority(values)});state.editOfferingId=null;}else await recordConfiguration('OFFERING',configuration,values);
    }
    if(type==='assign-document-reviewer') await documentCommand('ASSIGN_REVIEWER',{projectId:form.dataset.project,facultyId:values.facultyId});
    if(type==='review-synopsis'){outcome='Faculty decision saved. It appears in submission history.';await documentCommand('DECIDE',{projectId:form.dataset.project,attemptId:form.dataset.attempt,expectedCaseVersion:Number(form.dataset.version),decision:values.decision,comment:form.dataset.requirement?documentReviewComment(form,values):values.comment,...(form.dataset.requirement?{requirementKey:form.dataset.requirement}:{})});}
    if(type==='upload-synopsis') {
      const file=form.querySelector('input[type=file]').files[0],context={alias:state.alias,role:state.role,signal:controller.signal};
      const pending='smartpro.upload.'+context.alias+':'+form.dataset.project+':'+(form.dataset.requirement||'SYNOPSIS')+':'+file.name+':'+file.size+':'+file.lastModified;
      const key=sessionStorage.getItem(pending)||crypto.randomUUID();sessionStorage.setItem(pending,key);
      const body=new FormData();body.append('file',file);
      await pdfUploadResult(fetch(documentsBase()+`/projects/${form.dataset.project}/uploads${form.dataset.requirement?'?requirementKey='+encodeURIComponent(form.dataset.requirement):''}`,{method:'POST',headers:{...reviewerHeaders(context.alias),...(context.role?{'X-Smartpro-Role':context.role}:{}),'Idempotency-Key':key},body,signal:context.signal}),()=>sessionStorage.removeItem(pending));
      outcome='PDF version saved. Submit the saved version for faculty review.';
    }
    if (type === 'create-team') await api('/api/v1/teams','POST',{offeringId:selectedOffering(),name:values.name});

    if (type === 'assign') await api(deptBase()+'/reviews','POST',{projectId:values.projectId,schemeVersionId:values.reviewScheme.split(':')[0],schemeModeId:values.reviewScheme.split(':')[1],policyId:values.policyId,facultyIds:new FormData(form).getAll('facultyIds'),reason:values.reason});
    if (type === 'marks') {
      const r = currentReview(), a = r.assessments.find(x => x.facultyId === state.workspace.actor.id);
      const scores = [...form.querySelectorAll('[data-criterion]')].map(input => ({criterionId:input.dataset.criterion,studentId:input.dataset.student || null,marks:input.value}));
      if(state.role==='Coordinator'&&!canMarkHere(r.id,a.id))throw new Error('This assessment is not assigned to you.');
      if (a.state === 'DRAFT') await api(deptBase()+`/assessments/${a.id}/draft`,'POST',{expectedAssessmentVersion:a.version,scores,reason:values.reason},evaluatorContext());
      else if(uiContext.courseManagement){const project=state.documents.projects.find(p=>p.id===r.projectId),offeringId=project?.offeringId;if(!offeringId)throw new Error('Open the assigned project to check its offering.');const result=await api(`/api/v1/courses/offerings/${offeringId}/commands`,'POST',{action:'REQUEST_CORRECTION',reviewId:r.id,expectedReviewRevision:r.revision,assessmentId:a.id,scores,reason:values.reason,exceptional:Boolean(state.documents?.projects.find(p=>p.id===r.projectId)?.overallFinalPublished)},evaluatorContext());
        outcome=result.appliedImmediately?'Correction applied. The original scores remain in history.':'Correction submitted for coordinator authorization.';}
      else await api(deptBase()+`/reviews/${r.id}/evaluations`,'POST',{expectedReviewRevision:r.revision,assessmentId:a.id,scores,reason:values.reason});
    }
    if (type === 'publish'){outcome='Stage results published. The new release is in result history.';await api(deptBase()+`/reviews/${state.reviewId}/publish`,'POST',{expectedReviewRevision:currentReview().revision,reason:values.reason});}
    if (type === 'publication') await api(staffBase()+`/offerings/${staffOffering().id}/publication`,'POST',{expectedRevision:state.staff.revision,reason:values.reason,visibleFrom:new Date(values.visibleFrom).toISOString(),visibleUntil:new Date(values.visibleUntil).toISOString(),teamCreationEnabled:values.teamCreationEnabled === 'on'});
    if (type === 'team-policy') await api(staffBase()+`/offerings/${staffOffering().id}/team-policy`,'POST',{expectedRevision:state.staff.revision,reason:values.reason,allowJoin:values.allowJoin === 'on',allowLeave:values.allowLeave === 'on',allowTransfer:values.allowTransfer === 'on',minimumMembers:values.minimumMembers === '' ? null : Number(values.minimumMembers),maximumMembers:values.maximumMembers === '' ? null : Number(values.maximumMembers),sizeMode:values.sizeMode});
    if (type === 'registration-policy') await api(staffBase()+`/offerings/${staffOffering().id}/registration-policy`,'POST',{expectedRevision:state.staff.revision,reason:values.reason,projectType:staffOffering().registrationPolicies[0].projectType,policyVersionId:staffOffering().registrationPolicies[0].policyVersionId,opensAt:new Date(values.opensAt).toISOString(),closesAt:new Date(values.closesAt).toISOString()});
    if (type === 'academic-policy') await api(deptBase()+'/policies','POST',{expectedRevision:state.academic.revision,reason:values.reason,evaluatorQuorum:Number(values.quorum),aggregation:values.aggregation,evaluatorWeights:values.aggregation === 'WEIGHTED_MEAN' ? Object.fromEntries(Object.entries(values).filter(([k,v]) => k.startsWith('weight-') && v !== '').map(([k,v]) => [k.slice(7),v])) : {}});
  }, ()=>outcome||(type.startsWith('intake-')?'':type==='confirm-proposal'?'Your proposal has been submitted. Track its review in your project workspace.':'Saved successfully. Previous records are preserved.'),load,!['intake-file','intake-map'].includes(type),form);
});

function displayOffering(o){return `${academicText(o.label)} · ${academicText(o.semester)} · ${academicText(o.cycle?.code||'')}`;}
function academicText(value){return String(value||'').replace(/SYNTHETIC-SEM-?(\d+)/g,'Semester $1').replace(/DEMO-(\d{4})/g,'Academic cycle $1').replace(/^DEMO-/,'').replace(/^(?:Demo|Synthetic) (?=Student\b|Faculty\b|Coordinator\b|(?:Academic |Department )?Admin\b|HOD\b)/i,'');}
function roleChooser(){const w=state.workspace;$('#app').innerHTML=`<main id="main" class="role-choice entry-content">${brand}<h1>Choose your responsibility</h1><p>${esc(academicText(w.actor.name))} · Select your current role.</p>${w.roleChoices.map(role=>`<button class="person-option" data-action="choose-role" data-role="${role}"><strong>${role==='Admin'?'Department Admin':role}</strong><span>Open workspace →</span></button>`).join('')}<button class="quiet" data-action="logout">Sign out</button></main>`;}
function resetIdentityScope(alias,role,view='overview'){
  cancelDeferredHome();renderedShellScope=null;
  controller.abort();controller=new AbortController();
  cancelPreviewRequests();
  const preview=$('#document-preview'),confirmation=$('#action-confirmation');
  if(preview?.open)preview.close();
  if(confirmation?.open)confirmation.close('cancel');
  if(previewURL)URL.revokeObjectURL(previewURL);
  previewURL=null;
  preview?.querySelector('img')?.removeAttribute('src');
  if(preview){const download=$('[data-action=download-document]',preview);if(download)delete download.dataset.id;$('#preview-pages').textContent='';}
  resetWorkspaceScope(state,alias,role,view);
}
async function switchRole(role){
  if(state.commandInProgress)return;
  resetIdentityScope(state.alias,role,role==='Coordinator'&&uiContext.courseManagement?'courses':'overview');
  writeCourseLocation(true);writeWorkLocation(true);
  sessionStorage.setItem('smartpro.role.'+state.alias,role);
  state.navigationPending=true;
  await work(async()=>{},'');
}
async function submitProposal(draft){
 const context={alias:state.alias,role:state.role,signal:controller.signal},generation=state.generation,dept=state.workspace.department.id;
 const fingerprint=[draft.offeringId,draft.teamId,draft.title,draft.description];
 const hash=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
 const cacheKey='smartpro.proposal.'+context.alias+':'+await hash(new TextEncoder().encode(JSON.stringify(fingerprint)));
 const digest=draft.file?await hash(await draft.file.arrayBuffer()):null;
 const pending=JSON.parse(sessionStorage.getItem(cacheKey)||'null')||{key:crypto.randomUUID(),fileDigest:digest};
 if(pending.fileDigest!==digest)throw new Error('An unfinished submission uses a different file. Resume with that file, or open the saved project to continue its draft.');
 sessionStorage.setItem(cacheKey,JSON.stringify(pending));
 try{
  const project=await api('/api/v1/projects','POST',{offeringId:draft.offeringId,teamId:draft.teamId,title:draft.title,description:draft.description},{...context,key:pending.key});
  if(draft.file){
   const body=new FormData();body.append('file',draft.file);
   const result=await pdfUploadResult(fetch(`/api/v1/documents/departments/${dept}/projects/${project.id}/uploads`,{method:'POST',headers:{...reviewerHeaders(context.alias),'X-Smartpro-Role':context.role,'Idempotency-Key':pending.key+':file'},body,signal:context.signal}));
   const documents=await api(`/api/v1/documents/departments/${dept}?project=${project.id}`,'GET',undefined,context);
   const current=documents.projects.find(p=>p.id===project.id);
   if(!pending.caseVersion){pending.caseVersion=current.case.version;sessionStorage.setItem(cacheKey,JSON.stringify(pending));}
   await api(`/api/v1/documents/departments/${dept}`,'POST',{action:'SUBMIT',projectId:project.id,documentVersionId:result.documentVersionId,expectedCaseVersion:pending.caseVersion},{...context,key:pending.key+':submit'});
  }
  sessionStorage.removeItem(cacheKey);
  if(generation===state.generation){state.proposalDraft=null;state.projectId=project.id;state.view='documents';writeWorkLocation();}
 }catch(error){if(error.name!=='AbortError')error.message+=' Your proposal has not been confirmed as sent. Saved drafts remain in My projects and can be continued.';throw error;}
}

window.addEventListener('popstate',async()=>{
  if(state.commandInProgress){if(personalRole())writeWorkLocation(true);else writeCourseLocation(true);return;}
  if(!personalRole()&&!departmentRole()&&(state.role!=='Coordinator'||!uiContext.courseManagement))return;
  cancelPreviewRequests();
  if($('#document-preview')?.open)$('#document-preview').close();
  controller.abort();
  controller=new AbortController();
  state.generation++;
  state.busy=false;
  if(personalRole())readWorkLocation();else readCourseLocation();
  state.navigationPending=true;
  await work(async()=>{},'');
  focusHeading('#main h1');
});
if(personalRole())readWorkLocation();else readCourseLocation();
show();
if (!startupFailed&&state.alias) await work(async () => {},'');

export {esc};
