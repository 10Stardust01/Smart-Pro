-- Candidate 077: exact current PRC decision and feedback in the existing
-- bounded Student Home projection. No new API request or academic command.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.smartpro_student_home(uuid,text,uuid,uuid,uuid)') IS NULL THEN
  RAISE EXCEPTION 'Candidate 076 required';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.smartpro_student_home(actor uuid, acting_role text, preferred_offering uuid, preferred_project uuid, project_cursor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE profile jsonb; offerings jsonb; memberships jsonb:='[]'; projects jsonb:='[]';
 oid uuid; pid uuid; dept uuid; evidence jsonb;
 offering_page jsonb; project_page jsonb; chosen jsonb; predecessor uuid;
 offering_status text:='default'; project_status text:='default';
BEGIN
 IF acting_role IS DISTINCT FROM 'Student' THEN
  RAISE EXCEPTION 'Current Student responsibility required' USING ERRCODE='42501';
 END IF;
 -- This verifies active account, current Student assignment and profile scope.
 profile:=public.smartpro_student_profile(actor);
 dept:=(profile->'department'->>'id')::uuid;
 offering_page:=public.smartpro_student_offerings(actor,NULL);
 offerings:=offering_page->'results';
 -- The immediately preceding indexed ID positions the existing canonical
 -- keyset reader at the exact requested record, without an unbounded scan.
 IF preferred_offering IS NOT NULL THEN
  SELECT o INTO chosen FROM jsonb_array_elements(offerings) o WHERE (o->>'id')::uuid=preferred_offering;
  IF chosen IS NULL THEN
   SELECT id INTO predecessor FROM public.curriculum_offerings WHERE id<preferred_offering ORDER BY id DESC LIMIT 1;
   chosen:=public.smartpro_student_offerings(actor,predecessor)->'results'->0;
  END IF;
  IF (chosen->>'id')::uuid=preferred_offering THEN
   oid:=preferred_offering;
   offering_status:='selected';
   IF NOT EXISTS(SELECT FROM jsonb_array_elements(offerings) o WHERE (o->>'id')::uuid=oid) THEN
    offerings:=offerings||jsonb_build_array(chosen);
   END IF;
  ELSE offering_status:='unavailable';
  END IF;
 END IF;
 IF oid IS NULL THEN oid:=(offerings->0->>'id')::uuid; END IF;
 IF oid IS NOT NULL THEN
  -- Same membership scope as the canonical read, restricted to this offering
  -- before applying the bound so unrelated offerings cannot hide its team.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'teamId',m.team_id,'teamName',m.name,
   'offeringId',oid,'cycleId',m.cycle_id,'joinedAt',m.joined_at,'scheduledEndAt',m.left_at) ORDER BY m.id),'[]')
  INTO memberships FROM (
   SELECT tm.id,t.id AS team_id,t.name,o.cycle_id,tm.joined_at,tm.left_at
   FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id
   JOIN public.curriculum_offerings o ON o.id=tm.curriculum_offering_id
   WHERE tm.user_id=actor AND tm.curriculum_offering_id=oid
    AND o.department_id=dept AND o.semester_key=profile->>'semester'
    AND tm.joined_at<=statement_timestamp()
    AND (tm.left_at IS NULL OR statement_timestamp()<tm.left_at)
   ORDER BY tm.id LIMIT 50
  ) m;
  project_page:=public.smartpro_student_projects_for_offering(actor,oid,
   CASE WHEN offering_status='unavailable' THEN NULL ELSE project_cursor END);
  projects:=project_page->'results';
  IF preferred_project IS NOT NULL THEN
   chosen:=NULL;
   SELECT p INTO chosen FROM jsonb_array_elements(projects) p WHERE (p->>'id')::uuid=preferred_project;
   IF chosen IS NULL THEN
    SELECT id INTO predecessor FROM public.projects WHERE id<preferred_project ORDER BY id DESC LIMIT 1;
    chosen:=public.smartpro_student_projects_for_offering(actor,oid,predecessor)->'results'->0;
   END IF;
   IF (chosen->>'id')::uuid=preferred_project AND public.smartpro_document_scope(actor,preferred_project,'student') THEN
    pid:=preferred_project;
    project_status:='selected';
    IF NOT EXISTS(SELECT FROM jsonb_array_elements(projects) p WHERE (p->>'id')::uuid=pid) THEN
     projects:=projects||jsonb_build_array(chosen);
    END IF;
   ELSE project_status:='unavailable';
   END IF;
  END IF;
  IF pid IS NULL THEN pid:=(projects->0->>'id')::uuid; END IF;
 ELSE
  IF preferred_project IS NOT NULL THEN project_status:='unavailable'; END IF;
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
      'approved',public.smartpro_prc_approved(p.id),'synopsisState',c.state,'latestDecision',d.decision,
      'currentDecision',CASE WHEN d.id IS NOT NULL THEN jsonb_build_object(
       'attemptNo',a.attempt_no,'decision',d.decision,'comment',d.comment,
       'recordedAt',d.recorded_at) END),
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
   'memberships',memberships,'projects',projects,'summary',evidence,
   'selectedProjectId',pid,'offeringSelection',offering_status,'projectSelection',project_status,
   'offeringPage',jsonb_build_object('nextCursor',offering_page->'nextCursor'),
   'projectPage',jsonb_build_object('nextCursor',project_page->'nextCursor',
     'hasMore',coalesce(project_page->>'nextCursor' IS NOT NULL,false)));
END $$;
REVOKE ALL ON FUNCTION public.smartpro_student_home(uuid,text,uuid,uuid,uuid) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_student_home(uuid,text,uuid,uuid,uuid) TO smartpro_runtime;
COMMIT;
