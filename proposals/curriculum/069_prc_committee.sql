-- Owner-run after 068. The committee's exact recording mandate is private.
BEGIN;
CREATE TABLE public.prc_memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 offering_id uuid NOT NULL REFERENCES public.curriculum_offerings,
 faculty_id uuid NOT NULL REFERENCES public.users,
 faculty_term_id uuid NOT NULL REFERENCES public.department_role_assignments,
 appointed_by uuid NOT NULL REFERENCES public.users,
 appointed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 ended_at timestamptz, ended_by uuid REFERENCES public.users,
 CHECK ((ended_at IS NULL)=(ended_by IS NULL))
);
CREATE UNIQUE INDEX prc_current_member ON public.prc_memberships(offering_id,faculty_id) WHERE ended_at IS NULL;
CREATE TABLE public.prc_recorder_terms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), offering_id uuid NOT NULL REFERENCES public.curriculum_offerings,
 member_id uuid NOT NULL REFERENCES public.prc_memberships, designated_by uuid NOT NULL REFERENCES public.users,
 designated_at timestamptz NOT NULL DEFAULT clock_timestamp(), ended_at timestamptz
);
CREATE UNIQUE INDEX prc_one_recorder ON public.prc_recorder_terms(offering_id) WHERE ended_at IS NULL;
CREATE TABLE public.prc_recording_evidence (
 attempt_id uuid PRIMARY KEY REFERENCES public.submission_attempts,
 term_id uuid NOT NULL REFERENCES public.prc_recorder_terms,
 recorder_id uuid NOT NULL REFERENCES public.users,
 outcome text NOT NULL CHECK(outcome IN ('APPROVE','REQUEST_MODIFICATION','REJECT'))
);
CREATE TRIGGER preserve_prc_recording BEFORE UPDATE OR DELETE ON public.prc_recording_evidence
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_forbid_mutation();
REVOKE ALL ON public.prc_memberships,public.prc_recorder_terms,public.prc_recording_evidence FROM PUBLIC,smartpro_runtime;

CREATE VIEW public.prc_effective_members AS
 SELECT m.* FROM public.prc_memberships m JOIN public.department_role_assignments r ON r.id=m.faculty_term_id
 JOIN public.users u ON u.id=m.faculty_id JOIN public.curriculum_offerings o ON o.id=m.offering_id
 WHERE m.ended_at IS NULL AND r.user_id=m.faculty_id AND r.department_id=o.department_id AND r.role_code='FACULTY'
 AND r.valid_from<=clock_timestamp() AND (r.valid_until IS NULL OR r.valid_until>clock_timestamp()) AND u.account_status='ACTIVE';
REVOKE ALL ON public.prc_effective_members FROM PUBLIC,smartpro_runtime;
-- Preserve existing document transitions and independently authorized reopening.
-- Only a protected evidence row can authorize a formal synopsis decision.
DO $$ DECLARE def text; marker text:='NEW.decided_at:=statement_timestamp();'; BEGIN
 def:=pg_get_functiondef('public.smartpro_decision_authority()'::regprocedure);
 IF strpos(def,marker)=0 THEN RAISE EXCEPTION 'Unsupported document decision guard'; END IF;
 EXECUTE replace(def,marker,marker||$decision$
  IF c.requirement_key='SYNOPSIS' AND NEW.decision IN ('APPROVE','REQUEST_CHANGES','REJECT') THEN
    IF NOT EXISTS(SELECT FROM public.prc_recording_evidence e WHERE e.attempt_id=a.id
      AND e.recorder_id=NEW.reviewer_user_id AND NEW.decision=CASE e.outcome WHEN 'APPROVE' THEN 'APPROVE' ELSE 'REQUEST_CHANGES' END)
    THEN RAISE EXCEPTION 'Designated PRC recording required' USING ERRCODE='42501'; END IF;
    NEW.faculty_assignment_id:=NULL;
    RETURN NEW;
  END IF;
$decision$);
END $$;

CREATE FUNCTION public.smartpro_prc_manage(actor uuid,oid uuid,op text,input jsonb,key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE dept uuid; uid uuid; faculty_term uuid; m public.prc_memberships; term public.prc_recorder_terms;
 c public.submission_cases; a public.submission_attempts; outcome text; note text;
 prior public.document_command_receipts; result jsonb; payload jsonb:=jsonb_build_object('offeringId',oid,'input',input);
BEGIN
 IF key IS NULL OR key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' THEN RAISE EXCEPTION 'Request key required' USING ERRCODE='22023'; END IF;
 SELECT department_id INTO STRICT dept FROM public.curriculum_offerings WHERE id=oid;
 IF op='RECORD' THEN
  IF input->>'role' IS DISTINCT FROM 'Faculty' THEN RAISE EXCEPTION 'Faculty role required' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.curriculum_offerings WHERE id=oid FOR SHARE;
  SELECT t.* INTO term FROM public.prc_recorder_terms t JOIN public.prc_effective_members m1 ON m1.id=t.member_id
   WHERE t.offering_id=oid AND m1.faculty_id=actor AND m1.ended_at IS NULL AND t.ended_at IS NULL;
  IF term.id IS NULL OR NOT public.smartpro_has_role(actor,dept,'FACULTY',clock_timestamp())
  THEN RAISE EXCEPTION 'Current designated recorder required' USING ERRCODE='42501'; END IF;
 ELSE
  IF op NOT IN ('APPOINT','DESIGNATE','END') OR input->>'role' IS DISTINCT FROM 'Coordinator'
  THEN RAISE EXCEPTION 'Offering coordinator required' USING ERRCODE='42501'; END IF;
  PERFORM public.smartpro_course_authority(actor,oid,'READ','Coordinator');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text||key,0));
 SELECT * INTO prior FROM public.document_command_receipts WHERE actor_id=actor AND request_key=key;
 IF FOUND THEN
  IF prior.action<>('PRC_'||op) OR prior.input<>payload THEN RAISE EXCEPTION 'Request key conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.output;
 END IF;
 IF op='RECORD' THEN
  SELECT a1.* INTO a FROM public.submission_attempts a1 JOIN public.projects p ON p.id=a1.project_id
   JOIN public.teams t ON t.id=p.team_id WHERE a1.id=(input->>'attemptId')::uuid AND t.curriculum_offering_id=oid FOR UPDATE OF p;
  SELECT * INTO c FROM public.submission_cases WHERE id=a.case_id FOR UPDATE;
  IF c.requirement_key IS DISTINCT FROM 'SYNOPSIS' OR c.state<>'AWAITING_REVIEW' OR a.attempt_state<>'SUBMITTED'
    OR a.sealed_at IS NULL OR c.row_version IS DISTINCT FROM (input->>'expectedVersion')::integer
    OR EXISTS(SELECT FROM public.submission_attempts WHERE case_id=c.id AND attempt_no>a.attempt_no)
    OR EXISTS(SELECT FROM public.course_final_results WHERE project_id=a.project_id)
  THEN RAISE EXCEPTION 'Refresh the latest pending synopsis' USING ERRCODE='23514'; END IF;
  outcome:=input->>'outcome'; note:=coalesce(input->>'comment','');
  IF outcome IS NULL OR outcome NOT IN ('APPROVE','REQUEST_MODIFICATION','REJECT') OR length(note)>4000 THEN
   RAISE EXCEPTION 'Invalid committee decision' USING ERRCODE='22023'; END IF;
  INSERT INTO public.prc_recording_evidence VALUES(a.id,term.id,actor,outcome);
  INSERT INTO public.approval_decisions(attempt_id,project_id,reviewer_user_id,decision,comment)
   VALUES(a.id,a.project_id,actor,CASE outcome WHEN 'APPROVE' THEN 'APPROVE' ELSE 'REQUEST_CHANGES' END,note);
  UPDATE public.submission_attempts SET attempt_state=CASE outcome WHEN 'APPROVE' THEN 'APPROVED' ELSE 'CHANGES_REQUESTED' END WHERE id=a.id;
  UPDATE public.submission_cases SET state=CASE outcome WHEN 'APPROVE' THEN 'APPROVED' ELSE 'CHANGES_REQUESTED' END,row_version=row_version+1 WHERE id=c.id;
  INSERT INTO public.prc_synopsis_decisions(project_id,attempt_id,recorded_by,decision,comment) VALUES(a.project_id,a.id,actor,outcome,note);
  result:=jsonb_build_object('attemptId',a.id,'outcome',outcome);
 ELSE
  uid:=(input->>'facultyId')::uuid;
  SELECT * INTO m FROM public.prc_memberships WHERE offering_id=oid AND faculty_id=uid AND ended_at IS NULL;
  IF op<>'END' AND NOT public.smartpro_has_role(uid,dept,'FACULTY',clock_timestamp()) THEN
   RAISE EXCEPTION 'Current departmental faculty required' USING ERRCODE='42501'; END IF;
  IF op='APPOINT' THEN
   IF m.id IS NOT NULL THEN RAISE EXCEPTION 'Already appointed' USING ERRCODE='23514'; END IF;
   SELECT id INTO STRICT faculty_term FROM public.department_role_assignments WHERE user_id=uid AND department_id=dept AND role_code='FACULTY'
    AND valid_from<=clock_timestamp() AND (valid_until IS NULL OR valid_until>clock_timestamp()) ORDER BY valid_from DESC,id LIMIT 1 FOR SHARE;
   INSERT INTO public.prc_memberships(offering_id,faculty_id,faculty_term_id,appointed_by) VALUES(oid,uid,faculty_term,actor) RETURNING * INTO m;
  ELSE
   IF m.id IS NULL OR m.id IS DISTINCT FROM (input->>'memberId')::uuid THEN RAISE EXCEPTION 'Refresh committee membership' USING ERRCODE='23514'; END IF;
   IF op='DESIGNATE' THEN
    SELECT * INTO term FROM public.prc_recorder_terms WHERE offering_id=oid AND ended_at IS NULL;
    IF term.id IS DISTINCT FROM (input->>'expectedTerm')::uuid THEN RAISE EXCEPTION 'Recorder changed' USING ERRCODE='23514'; END IF;
    UPDATE public.prc_recorder_terms SET ended_at=clock_timestamp() WHERE id=term.id;
    INSERT INTO public.prc_recorder_terms(offering_id,member_id,designated_by) VALUES(oid,m.id,actor);
   ELSE
    UPDATE public.prc_recorder_terms SET ended_at=clock_timestamp() WHERE member_id=m.id AND ended_at IS NULL;
    UPDATE public.prc_memberships SET ended_at=clock_timestamp(),ended_by=actor WHERE id=m.id;
   END IF;
  END IF;
  result:=jsonb_build_object('memberId',m.id,'action',op);
 END IF;
 INSERT INTO public.document_command_receipts VALUES(actor,key,'PRC_'||op,payload,result);
 INSERT INTO public.audit_events(actor_id,project_id,action,target_type,target_id,metadata)
 VALUES(actor,a.project_id,'PRC_'||op,'OFFERING',oid,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_prc_manage(uuid,uuid,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_prc_manage(uuid,uuid,text,jsonb,text) TO smartpro_runtime;
CREATE FUNCTION public.smartpro_prc_committee(actor uuid,oid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.smartpro_course_authority(actor,oid,'READ','Coordinator');
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'facultyId',m.faculty_id,'name',u.display_name,'term',t.id)
  ORDER BY u.display_name,m.id),'[]') FROM public.prc_memberships m JOIN public.users u ON u.id=m.faculty_id
  LEFT JOIN public.prc_recorder_terms t ON t.member_id=m.id AND t.ended_at IS NULL WHERE m.offering_id=oid AND m.ended_at IS NULL);
END $$;
CREATE FUNCTION public.smartpro_prc_inbox(actor uuid,page integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."submittedAt" DESC,q."attemptId"),'[]') FROM (
 SELECT p.title,o.id AS "offeringId", a.id AS "attemptId",a.attempt_no AS attempt,c.row_version AS "caseVersion",
  a.submitted_at AS "submittedAt",d.decision,d.comment, t.id IS NOT NULL AND a.attempt_state='SUBMITTED' AND c.state='AWAITING_REVIEW' AS "canRecord",
  (SELECT jsonb_agg(jsonb_build_object('id',v.id,'version',v.version_no) ORDER BY v.id)
   FROM public.submission_items i JOIN public.document_versions v ON v.id=i.document_version_id WHERE i.attempt_id=a.id) AS files
 FROM public.prc_effective_members m JOIN public.curriculum_offerings o ON o.id=m.offering_id
 JOIN public.teams tm ON tm.curriculum_offering_id=o.id JOIN public.projects p ON p.team_id=tm.id
 JOIN public.submission_cases c ON c.project_id=p.id AND c.requirement_key='SYNOPSIS'
 JOIN public.submission_attempts a ON a.case_id=c.id AND a.sealed_at IS NOT NULL
 LEFT JOIN public.prc_synopsis_decisions d ON d.attempt_id=a.id
 LEFT JOIN public.prc_recorder_terms t ON t.member_id=m.id AND t.ended_at IS NULL
 WHERE m.faculty_id=actor AND m.ended_at IS NULL AND public.smartpro_has_role(actor,o.department_id,'FACULTY',clock_timestamp())
 ORDER BY a.submitted_at DESC,a.id LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q;
$$;
ALTER FUNCTION public.smartpro_role_file(uuid,uuid,text) RENAME TO smartpro_role_file_before_prc;
REVOKE ALL ON FUNCTION public.smartpro_role_file_before_prc(uuid,uuid,text) FROM PUBLIC,smartpro_runtime;
CREATE FUNCTION public.smartpro_role_file(actor uuid,version_id uuid,role text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb; pid uuid;
BEGIN
 IF role='Faculty' THEN
  SELECT jsonb_build_object('key',f.storage_key,'sha256',btrim(f.sha256),'bytes',f.size_bytes,'version',v.version_no),p.id INTO result,pid
  FROM public.document_versions v JOIN public.file_assets f ON f.id=v.file_asset_id AND f.upload_status='READY'
  JOIN public.submission_items i ON i.document_version_id=v.id JOIN public.submission_attempts a ON a.id=i.attempt_id AND a.sealed_at IS NOT NULL
  JOIN public.submission_cases c ON c.id=a.case_id AND c.requirement_key='SYNOPSIS'
  JOIN public.projects p ON p.id=c.project_id JOIN public.teams tm ON tm.id=p.team_id
  JOIN public.prc_effective_members m ON m.offering_id=tm.curriculum_offering_id AND m.faculty_id=actor AND m.ended_at IS NULL
  WHERE v.id=version_id AND public.smartpro_has_role(actor,p.department_id,'FACULTY',clock_timestamp()) LIMIT 1;
  IF FOUND THEN
   INSERT INTO public.audit_events(actor_id,project_id,action,target_type,target_id,metadata) VALUES(actor,pid,'PRC_EVIDENCE_READ','DOCUMENT_VERSION',version_id,'{}');
   RETURN result;
  END IF;
 END IF;
 RETURN public.smartpro_role_file_before_prc(actor,version_id,role);
END $$;
REVOKE ALL ON FUNCTION public.smartpro_prc_committee(uuid,uuid),public.smartpro_role_file(uuid,uuid,text),public.smartpro_prc_inbox(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_prc_committee(uuid,uuid),public.smartpro_role_file(uuid,uuid,text),public.smartpro_prc_inbox(uuid,integer) TO smartpro_runtime;
-- Expose the installed decision authority in the existing read contracts.
DO $$ DECLARE def text; needle text; BEGIN
 def:=pg_get_functiondef('public.smartpro_prc_project_status(uuid,uuid,text)'::regprocedure);
 needle:='jsonb_build_object(''enabled'',public.smartpro_prc_required(pid)';
 IF strpos(def,needle)=0 THEN RAISE EXCEPTION 'Unexpected project status function'; END IF;
 EXECUTE replace(def,needle,'jsonb_build_object(''committeeWorkflow'',true,''enabled'',public.smartpro_prc_required(pid)');
 def:=pg_get_functiondef('public.smartpro_prc_offering_status(uuid,uuid,text,integer)'::regprocedure);
 needle:='EXISTS(SELECT FROM public.prc_offering_gates WHERE offering_id=oid)';
 IF strpos(def,needle)=0 THEN RAISE EXCEPTION 'Unexpected offering status function'; END IF;
 EXECUTE replace(def,needle,'true');
END $$;
COMMIT;
