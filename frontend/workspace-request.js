// Retrying a read is safe; an unconfirmed write must retain its idempotency key.
export async function workspaceFetch(path, options = {}, fetcher = fetch) {
  const read = String(options.method || 'GET').toUpperCase() === 'GET';
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetcher(path, options);
    } catch (error) {
      if (error.name === 'AbortError' || options.signal?.aborted) throw error;
      if (read && error instanceof TypeError && attempt === 0) continue;
      if (!(error instanceof TypeError)) throw error;
      const failure=new Error(read
        ? 'Could not connect to the service. Retry to load the latest records.'
        : 'The request could not be confirmed. Check the saved record or retry the same action.');
      if(!read)failure.commandOutcome='unknown';
      throw failure;
    }
  }
}

// Old versions persisted serialized academic payloads as object keys. Remove
// those entries; old unconfirmed operations must be reconciled against history.
export function discardLegacyPendingKeys(storage){
  for(let i=storage.length-1;i>=0;i--){
    const name=storage.key(i);
    if(name?.startsWith('smartpro.pending.'))storage.removeItem(name);
  }
}

export async function commandTicket({storage,alias,role,method,path,body,explicitKey,privateCommand},crypt=globalThis.crypto){
  if(explicitKey||privateCommand||body instanceof FormData)return {key:explicitKey||crypt.randomUUID(),settle(){}};
  const bytes=new TextEncoder().encode(JSON.stringify([alias,role,method,path,body]));
  const digest=[...new Uint8Array(await crypt.subtle.digest('SHA-256',bytes))].map(b=>b.toString(16).padStart(2,'0')).join('');
  const name='smartpro.command.v2.'+digest;
  const key=storage.getItem(name)||crypt.randomUUID();
  storage.setItem(name,key);
  return {key,settle(){if(storage.getItem(name)===key)storage.removeItem(name);}};
}

// Confirming a command and refreshing the page are distinct operations.
export async function workspaceOperation({perform,refresh,current=()=>true,command=false,receipt=()=>''}){
  let acknowledged='';
  try {
    await perform();
    if(!current())return {kind:'superseded'};
    if(command)acknowledged=receipt()||'';
  } catch(error){
    if(!current())return {kind:'superseded'};
    return {kind:error.name==='AbortError'?'aborted':error.commandOutcome==='unknown'?'unknown':'rejected',error};
  }
  try {
    await refresh();
    if(!current())return {kind:'superseded'};
    return {kind:acknowledged?'saved':'loaded',receipt:acknowledged};
  } catch(error){
    if(!current())return {kind:'superseded'};
    return {kind:acknowledged?'saved-refresh-failed':error.name==='AbortError'?'aborted':'load-failed',receipt:acknowledged,error};
  }
}

// Route-independent, short-lived metadata for display only. Never authorize a
// command from this cache; server-side membership and project reads stay fresh.
export function makeStudentMetadata(context,profile,offerings,now=Date.now()){
  return {...context,profile,offerings:[...offerings],validUntil:now+8000};
}

export function readStudentMetadata(metadata,context,now=Date.now()){
  if(!metadata||context.role!=='Student'||!context.actorId||!context.departmentId||
     now>=metadata.validUntil||!metadata.profile||!Array.isArray(metadata.offerings))return null;
  for(const key of ['alias','role','generation','actorId','departmentId']){
    if(metadata[key]!==context[key])return null;
  }
  return metadata;
}

// One identity/role transition discards every previous scoped record and draft.
export function resetWorkspaceScope(state,alias,role,view='overview'){
 const generation=(state.generation||0)+1;
 for(const key of Object.keys(state))delete state[key];
 Object.assign(state,{alias,role,generation,view,workspace:null,profile:null,offerings:[],memberships:[],projects:[],staff:null,academic:null,reviewId:null,result:null,resultError:'',panelError:'',loadFailed:false,commandInProgress:false,commandReceipt:'',error:'',busy:false,navigationPending:false,forceFullRefresh:false,studentMetadata:null,
  courseSection:'overview',courseId:null,courseProjectId:null,courseReviewId:null,
  recordScope:'directory',departmentAvailability:'ALL',departmentOfferingPage:1,
  departmentOfferingSearch:'',appointmentPage:1,leadershipPage:1,leadershipSearch:'',
  intakeKind:'STUDENT',intakeQuery:'',intakePage:1,batchPage:1,candidateQuery:'',candidatePage:1,
  targetQuery:'',targetPage:1,workQuery:'',workPage:1,workOffering:'',queuePage:1,queueQuery:'',queueStatus:'all',
  committeePage:1,facultyPanelPage:1,guideInboxPage:1,guideCorrectionPage:1,finalRevisionPageNumber:1,
  projectId:null,offeringId:null,staffOfferingId:null,proposalDraft:null,mobileMenuOpen:false});
 return state;
}
