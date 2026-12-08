-- Owner-run read-only candidate after 073. No academic records are modified.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.smartpro_prc_committee(uuid,uuid)') IS NULL THEN
  RAISE EXCEPTION 'Install the mandatory PRC committee candidates first';
 END IF;
END $$;
CREATE FUNCTION public.smartpro_prc_queue(actor uuid,oid uuid,acting_role text,page integer,query text,filter_state text,sort_order text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF acting_role IS DISTINCT FROM 'Coordinator'
    OR NOT public.smartpro_role_choices(actor) ? 'Coordinator'
    OR NOT coalesce(public.smartpro_course_access(actor,oid,'READ','Coordinator'),false)
 THEN RAISE EXCEPTION 'Assigned offering Coordinator required' USING ERRCODE='42501'; END IF;
 IF page IS NULL OR page<1 OR page>99999999 OR query IS NULL OR length(query)>120
    OR filter_state IS NULL OR filter_state NOT IN ('all','awaiting','modification','rejected','approved','outstanding')
    OR sort_order IS NULL OR sort_order NOT IN ('recent','title')
 THEN RAISE EXCEPTION 'Valid PRC queue filter required' USING ERRCODE='22023'; END IF;
 RETURN (
 WITH scoped AS (
  SELECT p.id,p.title,p.project_code,t.name AS team,p.created_at,
    c.state AS synopsis_state,a.attempt_no,a.attempt_state,a.submitted_at,
    d.decision,d.recorded_at,v.version_no,
    public.smartpro_prc_required(p.id) AS enabled,
    coalesce(d.decision='APPROVE' AND a.attempt_state='APPROVED' AND c.state='APPROVED',false) AS approved
  FROM public.projects p JOIN public.teams t ON t.id=p.team_id
  LEFT JOIN public.submission_cases c ON c.project_id=p.id AND c.requirement_key='SYNOPSIS'
  LEFT JOIN LATERAL (
    SELECT x.id,x.attempt_no,x.attempt_state,x.submitted_at
    FROM public.submission_attempts x WHERE x.case_id=c.id
    ORDER BY x.attempt_no DESC LIMIT 1
  ) a ON true
  LEFT JOIN public.prc_synopsis_decisions d ON d.attempt_id=a.id
  LEFT JOIN LATERAL (
    SELECT CASE WHEN count(*)=1 THEN max(doc.version_no) END AS version_no
    FROM public.submission_items i JOIN public.document_versions doc ON doc.id=i.document_version_id
    WHERE i.attempt_id=a.id
  ) v ON true
  WHERE t.curriculum_offering_id=oid
 ), classified AS (
  SELECT *, greatest(created_at,submitted_at,recorded_at) AS activity_at,
   CASE WHEN approved THEN 'approved'
    WHEN decision='REJECT' THEN 'rejected'
    WHEN decision='REQUEST_MODIFICATION' THEN 'modification'
    WHEN synopsis_state='AWAITING_REVIEW' THEN 'awaiting'
    ELSE 'outstanding' END AS queue_state
  FROM scoped
 ), matched AS (
  SELECT * FROM classified
  WHERE (query='' OR strpos(lower(title),lower(query))>0
    OR strpos(lower(team),lower(query))>0 OR strpos(lower(project_code),lower(query))>0)
    AND (filter_state='all' OR queue_state=filter_state)
 ), ordered AS (
  SELECT *,row_number() OVER (ORDER BY
     CASE WHEN sort_order='recent' THEN activity_at END DESC NULLS LAST,
     lower(title),id) AS position
  FROM matched
 ), page_rows AS (
  SELECT * FROM ordered ORDER BY position LIMIT 25 OFFSET (page::bigint-1)*25
 )
 SELECT jsonb_build_object('enhanced',true,'enabled',true,'page',page,'pageSize',25,
   'query',query,'filter',filter_state,'sort',sort_order,
   'offeringTotal',(SELECT count(*) FROM scoped),
   'total',(SELECT count(*) FROM matched),
   'projects',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',id,'title',title,'team',team,'projectCode',project_code,
    'currentAttempt',attempt_no,'currentVersion',version_no,'submittedAt',submitted_at,
    'activityAt',activity_at,'status',jsonb_build_object('enabled',enabled,'approved',approved,
     'synopsisState',synopsis_state,'latestDecision',decision)
    ) ORDER BY position) FROM page_rows),'[]'::jsonb))
 );
END $$;
REVOKE ALL ON FUNCTION public.smartpro_prc_queue(uuid,uuid,text,integer,text,text,text) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_prc_queue(uuid,uuid,text,integer,text,text,text) TO smartpro_runtime;
COMMIT;
