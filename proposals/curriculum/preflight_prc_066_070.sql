\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30s';
SELECT current_database() AS database, current_setting('server_version') AS postgres_version;
SELECT to_regclass('public.prc_synopsis_decisions') IS NOT NULL AS marker_066,
 to_regprocedure('public.smartpro_prc_progress_guard()') IS NOT NULL AS marker_067,
 to_regprocedure('public.smartpro_prc_review_write()') IS NOT NULL AS marker_068,
 to_regclass('public.prc_recording_evidence') IS NOT NULL AS marker_069,
 to_regclass('public.team_guide_requests') IS NOT NULL AS marker_070;
SELECT to_regprocedure('public.smartpro_prc_approved(uuid)') IS NOT NULL AS has_decisions \gset
\if :has_decisions
\set exact_approval 'public.smartpro_prc_approved(p.id)'
\else
\set exact_approval 'false'
\endif
SELECT count(*) AS projects, count(*) FILTER (WHERE NOT (:exact_approval)) AS without_exact_prc
FROM public.projects p;
-- Match the historical activity predicates of 068. IDs are for private owner review.
SELECT p.id AS project_needing_reconciliation FROM public.projects p
WHERE NOT (:exact_approval) AND (
 EXISTS(SELECT FROM public.faculty_assignments f WHERE f.project_id=p.id AND f.assignment_type IN ('GUIDE','EVALUATOR'))
 OR EXISTS(SELECT FROM public.project_reviews r WHERE r.project_id=p.id)
 OR EXISTS(SELECT FROM public.milestones m WHERE m.project_id=p.id)
 OR EXISTS(SELECT FROM public.course_task_completions t WHERE t.project_id=p.id)
 OR EXISTS(SELECT FROM public.submission_cases c WHERE c.project_id=p.id AND c.requirement_key='SYNOPSIS' AND c.state IN ('APPROVED','REJECTED'))
 OR EXISTS(SELECT FROM public.course_project_plans pp WHERE pp.project_id=p.id)
 OR EXISTS(SELECT FROM public.documents d WHERE d.project_id=p.id AND d.document_type<>'SYNOPSIS')
 OR EXISTS(SELECT FROM public.course_final_results r WHERE r.project_id=p.id)) ORDER BY p.id;
SELECT f.faculty_user_id, count(DISTINCT p.team_id) AS active_teams,
 count(DISTINCT p.team_id)>2 AS requires_070_reconciliation
 FROM public.faculty_assignments f JOIN public.projects p ON p.id=f.project_id
 WHERE f.assignment_type='GUIDE' AND f.valid_from<=transaction_timestamp()
 AND (f.valid_until IS NULL OR f.valid_until>transaction_timestamp()) GROUP BY f.faculty_user_id ORDER BY active_teams DESC,f.faculty_user_id;
SELECT count(*) AS future_guide_terms FROM public.faculty_assignments
 WHERE assignment_type='GUIDE' AND valid_from>transaction_timestamp();
ROLLBACK;
