-- Owner-run additive student dashboard projection after 074.
-- Reuse canonical scoped student reads; only the selected project's bounded
-- current synopsis/PRC summary is returned. No marks, PDFs, feedback or history.
BEGIN;
DO $$
BEGIN
 IF to_regprocedure('public.smartpro_prc_queue(uuid,uuid,text,integer,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'Candidate 074 required'; END IF;
END $$;
CREATE FUNCTION public.smartpro_student_home(actor uuid, acting_role text, preferred_offering uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE profile jsonb; offerings jsonb; memberships jsonb:='[]'; projects jsonb:='[]';
 oid uuid; pid uuid; dept uuid; evidence jsonb;
BEGIN
 IF acting_role IS DISTINCT FROM 'Student' THEN
  RAISE EXCEPTION 'Current Student responsibility required' USING ERRCODE='42501';
 END IF;
 -- This verifies active account, current Student assignment and profile scope.
 profile:=public.smartpro_student_profile(actor);
 dept:=(profile->'department'->>'id')::uuid;
 offerings:=public.smartpro_student_offerings(actor,NULL)->'results';
 -- A preference is not an authority grant. Resolve only from eligible offerings.
 SELECT (o->>'id')::uuid INTO oid FROM jsonb_array_elements(offerings) o
 ORDER BY ((o->>'id')::uuid=preferred_offering) DESC NULLS LAST,(o->>'id')::uuid LIMIT 1;
 IF oid IS NOT NULL THEN
  SELECT coalesce(jsonb_agg(m),'[]') INTO memberships
  FROM jsonb_array_elements(public.smartpro_student_memberships(actor,NULL)->'results') m
  WHERE (m->>'offeringId')::uuid=oid;
  projects:=public.smartpro_student_projects_for_offering(actor,oid,NULL)->'results';
  pid:=(projects->0->>'id')::uuid;
 END IF;
 IF pid IS NOT NULL AND public.smartpro_document_scope(actor,pid,'student') THEN
  SELECT jsonb_build_object(
   'id',p.id,
   'managedProposal',EXISTS(SELECT FROM public.audit_events a WHERE a.project_id=p.id AND a.action='PROJECT_PROPOSAL_CREATED'),
   'guide',(SELECT jsonb_build_object('name',u.display_name) FROM public.faculty_assignments f
     JOIN public.users u ON u.id=f.faculty_user_id
     WHERE f.project_id=p.id AND f.assignment_type='GUIDE'
      AND f.valid_from<=clock_timestamp() AND (f.valid_until IS NULL OR clock_timestamp()<f.valid_until)
      AND public.smartpro_has_role(f.faculty_user_id,p.department_id,'FACULTY',clock_timestamp())
     ORDER BY f.valid_from DESC LIMIT 1),
   'requirementDisposition',CASE WHEN c.id IS NULL AND NOT o.synopsis_required THEN 'NOT_REQUIRED' END,
   'requirement',(SELECT jsonb_build_object('opensAt',q.opens_at,
      'closesAt',public.smartpro_course_document_close(p.id,'SYNOPSIS',q.closes_at))
     FROM public.submission_requirement_policies q WHERE q.id=coalesce(
       (SELECT b.policy_id FROM public.submission_requirement_bindings b WHERE b.case_id=c.id),
       (SELECT h.policy_id FROM public.submission_offering_requirements h WHERE h.offering_id=oid AND h.requirement_key='SYNOPSIS'))),
   'case',CASE WHEN c.id IS NOT NULL AND EXISTS(SELECT FROM public.submission_requirement_bindings b WHERE b.case_id=c.id)
      THEN jsonb_build_object('state',c.state,'attempts',CASE WHEN a.id IS NULL THEN '[]'::jsonb ELSE
       jsonb_build_array(jsonb_build_object('id',a.id,'number',a.attempt_no,'state',a.attempt_state,
          'submittedAt',a.submitted_at,'versionId',v.id)) END,
       'versions',CASE WHEN v.id IS NULL THEN '[]'::jsonb ELSE
          jsonb_build_array(jsonb_build_object('id',v.id,'version',v.version_no)) END,
       'hasUnsubmittedVersion',EXISTS(SELECT FROM public.submission_requirement_bindings b
          JOIN public.document_versions dv ON dv.document_id=b.document_id
          JOIN public.file_assets fa ON fa.id=dv.file_asset_id
          WHERE b.case_id=c.id AND fa.upload_status='READY'
          AND NOT EXISTS(SELECT FROM public.submission_items si
             JOIN public.submission_attempts sa ON sa.id=si.attempt_id
             WHERE sa.case_id=c.id AND si.document_version_id=dv.id))) END,
   'prc',jsonb_build_object('enabled',public.smartpro_prc_required(p.id),
      'approved',public.smartpro_prc_approved(p.id),'synopsisState',c.state,'latestDecision',d.decision),
   'overallFinalPublished',EXISTS(SELECT FROM public.course_final_results r WHERE r.project_id=p.id))
  INTO evidence
  FROM public.projects p JOIN public.teams t ON t.id=p.team_id
  JOIN public.curriculum_offerings o ON o.id=t.curriculum_offering_id
  LEFT JOIN public.submission_cases c ON c.project_id=p.id AND c.requirement_key='SYNOPSIS'
  LEFT JOIN LATERAL (SELECT * FROM public.submission_attempts sa WHERE sa.case_id=c.id
     ORDER BY sa.attempt_no DESC LIMIT 1) a ON true
  LEFT JOIN LATERAL (SELECT dv.id,dv.version_no FROM public.submission_items si
     JOIN public.document_versions dv ON dv.id=si.document_version_id
     WHERE si.attempt_id=a.id ORDER BY dv.id LIMIT 1) v ON true
  LEFT JOIN public.prc_synopsis_decisions d ON d.attempt_id=a.id
  WHERE p.id=pid AND p.department_id=dept AND t.curriculum_offering_id=oid;
 END IF;
 -- Same compact inputs as the existing Home renderer, but never a document workspace.
 RETURN jsonb_build_object('profile',profile,'offerings',offerings,'offeringId',oid,
   'memberships',memberships,'projects',projects,'summary',evidence);
END $$;
REVOKE ALL ON FUNCTION public.smartpro_student_home(uuid,text,uuid) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_student_home(uuid,text,uuid) TO smartpro_runtime;
COMMIT;
