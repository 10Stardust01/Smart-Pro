-- Owner-run after 070. Read models only; no appointment or historical writes.
BEGIN;
CREATE INDEX guide_request_project_history ON public.team_guide_requests(project_id,requested_at DESC,id DESC);
CREATE FUNCTION public.smartpro_guide_history(actor uuid,pid uuid,page integer) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF public.smartpro_document_scope(actor,pid,'student') IS NOT TRUE THEN
  RAISE EXCEPTION 'Current team membership required' USING ERRCODE='42501';
 END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."requestedAt" DESC,q.id DESC),'[]')
 FROM (SELECT r.id,u.display_name AS name,r.requested_at AS "requestedAt",r.decided_at AS "decidedAt",
 CASE r.decision WHEN 'ACCEPT' THEN 'Accepted' WHEN 'DECLINE' THEN 'Declined' ELSE 'Pending' END AS status
 FROM public.team_guide_requests r JOIN public.users u ON u.id=r.faculty_id WHERE r.project_id=pid
 ORDER BY r.requested_at DESC,r.id DESC LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q);
END $$;
REVOKE ALL ON FUNCTION public.smartpro_guide_history(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_guide_history(uuid,uuid,integer) TO smartpro_runtime;

CREATE OR REPLACE FUNCTION public.smartpro_guide_requests(actor uuid,page integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."requestedAt",q.id),'[]') FROM
 (SELECT r.id,p.title,p.id AS "projectId",r.requested_at AS "requestedAt",
 CASE WHEN NOT public.smartpro_prc_approved(p.id) THEN 'The current synopsis needs PRC approval.'
 WHEN EXISTS(SELECT FROM public.course_final_results WHERE project_id=p.id) THEN 'The overall result has been published.'
 WHEN EXISTS(SELECT FROM public.faculty_assignments WHERE project_id=p.id AND assignment_type='GUIDE'
 AND valid_from<=statement_timestamp() AND (valid_until IS NULL OR valid_until>statement_timestamp())) THEN 'A Guide is already assigned.'
 WHEN public.smartpro_guide_load(actor,p.team_id)<>2 THEN 'Your active team load has changed. Direct acceptance requires two other active teams.'
 END AS blocker
 FROM public.team_guide_requests r JOIN public.projects p ON p.id=r.project_id
 WHERE r.faculty_id=actor AND r.decision IS NULL AND public.smartpro_has_role(actor,p.department_id,'FACULTY',statement_timestamp())
 ORDER BY r.requested_at,r.id LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q;
$$;
COMMIT;
