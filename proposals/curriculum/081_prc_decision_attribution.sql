-- Owner-run after 069. Enrich the existing authorized read; no changes to evidence or academic authority.
BEGIN;
CREATE OR REPLACE FUNCTION public.smartpro_prc_project_status(actor uuid,pid uuid,acting_role text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE oid uuid; permitted boolean:=false;
BEGIN
 IF NOT public.smartpro_role_choices(actor) ? acting_role
 THEN RAISE EXCEPTION 'Current selected responsibility required' USING ERRCODE='42501'; END IF;
 SELECT t.curriculum_offering_id INTO oid FROM public.projects p
 JOIN public.teams t ON t.id=p.team_id WHERE p.id=pid;
 IF acting_role='Coordinator' THEN
  permitted:=public.smartpro_course_access(actor,oid,'READ','Coordinator');
 ELSIF acting_role='Student' THEN
  permitted:=public.smartpro_document_scope(actor,pid,'student');
 ELSIF acting_role='Faculty' THEN
  permitted:=public.smartpro_document_scope(actor,pid,'faculty_read');
 ELSIF acting_role='HOD' THEN
  permitted:=public.smartpro_document_scope(actor,pid,'read');
 END IF;
 IF NOT coalesce(permitted,false)
 THEN RAISE EXCEPTION 'Current project access required' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('committeeWorkflow',true,'enabled',public.smartpro_prc_required(pid),
  'approved',public.smartpro_prc_approved(pid),
  'synopsisState',(SELECT state FROM public.submission_cases WHERE project_id=pid AND requirement_key='SYNOPSIS'),
  'latestDecision',(SELECT d.decision FROM public.submission_cases c
    JOIN public.submission_attempts a ON a.case_id=c.id
    LEFT JOIN public.prc_synopsis_decisions d ON d.attempt_id=a.id
    WHERE c.project_id=pid AND c.requirement_key='SYNOPSIS' ORDER BY a.attempt_no DESC LIMIT 1),
  'history',(SELECT coalesce(jsonb_agg(jsonb_build_object(
    'attemptNo',a.attempt_no,'decision',d.decision,'comment',d.comment,
    'recordedAt',d.recorded_at,'recorderName',u.display_name,
    'recorderRole',CASE WHEN e.attempt_id IS NOT NULL THEN 'DESIGNATED_PRC_RECORDER' ELSE NULL END,
    'mirroredFeedbackAt',mirror.decided_at) ORDER BY a.attempt_no),'[]'::jsonb)
   FROM public.prc_synopsis_decisions d JOIN public.submission_attempts a ON a.id=d.attempt_id
   JOIN public.users u ON u.id=d.recorded_by
   LEFT JOIN public.prc_recording_evidence e ON e.attempt_id=d.attempt_id AND e.recorder_id=d.recorded_by AND e.outcome=d.decision
   LEFT JOIN LATERAL (SELECT min(ad.decided_at) AS decided_at FROM public.approval_decisions ad
    WHERE e.attempt_id IS NOT NULL AND ad.attempt_id=d.attempt_id AND ad.reviewer_user_id=d.recorded_by
    AND ad.faculty_assignment_id IS NULL AND ad.comment IS NOT DISTINCT FROM d.comment
    AND ad.decision=CASE d.decision WHEN 'APPROVE' THEN 'APPROVE' ELSE 'REQUEST_CHANGES' END
    HAVING count(*)=1) mirror ON true
   WHERE d.project_id=pid));
END $f$;
REVOKE ALL ON FUNCTION public.smartpro_prc_project_status(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_prc_project_status(uuid,uuid,text) TO smartpro_runtime;
COMMIT;
