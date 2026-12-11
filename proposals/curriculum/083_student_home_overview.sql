-- Candidate 083: bounded overview of current eligible offerings and project statuses.
-- No academic writes, file content or historical decisions. Existing Home read remains compatible.
BEGIN;
CREATE FUNCTION public.smartpro_student_home_overview(actor uuid, acting_role text, after_offering uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $f$
DECLARE profile jsonb; offering_page jsonb; cards jsonb:='[]'; card jsonb;
 offering jsonb; oid uuid; dept uuid; membership jsonb; projects jsonb; project jsonb;
 project_summaries jsonb; evidence jsonb; pid uuid; next_cursor uuid;
 visible_count integer:=0; n integer; more_projects boolean; selected_team_id uuid;
BEGIN
 IF acting_role IS DISTINCT FROM 'Student' THEN
  RAISE EXCEPTION 'Current Student responsibility required' USING ERRCODE='42501';
 END IF;
 profile:=public.smartpro_student_profile(actor);
 dept:=(profile->'department'->>'id')::uuid;
 offering_page:=public.smartpro_student_offerings(actor,after_offering);
 FOR offering IN SELECT value FROM jsonb_array_elements(offering_page->'results') WITH ORDINALITY AS x(value,pos) ORDER BY pos LIMIT 9
 LOOP
  IF visible_count=8 THEN EXIT; END IF;
  oid:=(offering->>'id')::uuid;
  membership:=NULL;selected_team_id:=NULL;project_summaries:='[]';n:=0;more_projects:=false;
  SELECT jsonb_build_object('teamId',t.id,'teamName',t.name),t.id INTO membership,selected_team_id
  FROM public.team_memberships m JOIN public.teams t ON t.id=m.team_id
  WHERE m.user_id=actor AND m.curriculum_offering_id=oid AND t.curriculum_offering_id=oid
    AND m.joined_at<=statement_timestamp() AND (m.left_at IS NULL OR statement_timestamp()<m.left_at)
  ORDER BY m.id LIMIT 1;
  IF selected_team_id IS NOT NULL THEN
   -- Three scoped IDs only: display two and indicate whether more exist.
   FOR project IN SELECT jsonb_build_object('id',p.id,'title',p.title,'offeringId',oid,'teamId',p.team_id)
     FROM public.projects p WHERE p.team_id=selected_team_id AND p.department_id=dept
     AND p.cycle_id=(offering->'cycle'->>'id')::uuid
     AND public.smartpro_document_scope(actor,p.id,'student')
     ORDER BY p.id LIMIT 3
   LOOP
    IF n=2 THEN more_projects:=true;EXIT;END IF;
    pid:=(project->>'id')::uuid;evidence:=NULL;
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
    project_summaries:=project_summaries||jsonb_build_array(project||jsonb_build_object('summary',evidence));
    n:=n+1;
   END LOOP;
  END IF;
  cards:=cards||jsonb_build_array(jsonb_build_object('offering',offering,'membership',membership,'projects',project_summaries,'hasMoreProjects',more_projects));
  visible_count:=visible_count+1;next_cursor:=oid;
 END LOOP;
 IF jsonb_array_length(offering_page->'results')<=8 THEN next_cursor:=(offering_page->>'nextCursor')::uuid; END IF;
 RETURN jsonb_build_object('profile',profile,'cards',cards,'nextCursor',next_cursor);
END $f$;
REVOKE ALL ON FUNCTION public.smartpro_student_home_overview(uuid,text,uuid) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_student_home_overview(uuid,text,uuid) TO smartpro_runtime;
COMMIT;
