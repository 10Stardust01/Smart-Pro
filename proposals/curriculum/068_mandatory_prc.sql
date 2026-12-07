-- Owner-run successor to 066/067. No activation flags or historical backfill.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.smartpro_prc_progress_guard()') IS NULL THEN
   RAISE EXCEPTION 'Install the main-based candidates 066 and 067 first';
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.smartpro_prc_required(pid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.projects WHERE id=pid);
$$;

-- Reject an incompatible rollout before changing any live workflow. A previous
-- Guide or result is evidence of activity, never evidence of committee approval.
DO $$ BEGIN
 IF EXISTS(SELECT FROM public.projects p WHERE NOT public.smartpro_prc_approved(p.id)
   AND (EXISTS(SELECT FROM public.faculty_assignments f WHERE f.project_id=p.id AND f.assignment_type IN ('GUIDE','EVALUATOR'))
     OR EXISTS(SELECT FROM public.project_reviews r WHERE r.project_id=p.id)
     OR EXISTS(SELECT FROM public.milestones m WHERE m.project_id=p.id)
     OR EXISTS(SELECT FROM public.course_task_completions t WHERE t.project_id=p.id)
     OR EXISTS(SELECT FROM public.submission_cases c WHERE c.project_id=p.id
       AND c.requirement_key='SYNOPSIS' AND c.state IN ('APPROVED','REJECTED'))
     OR EXISTS(SELECT FROM public.course_project_plans pp WHERE pp.project_id=p.id)
     OR EXISTS(SELECT FROM public.documents d WHERE d.project_id=p.id AND d.document_type<>'SYNOPSIS')
     OR EXISTS(SELECT FROM public.course_final_results r WHERE r.project_id=p.id))) THEN
   RAISE EXCEPTION 'Historical downstream activity lacks exact-attempt PRC evidence. Reconcile the rollout with the department before installation.';
 END IF;
END $$;

CREATE TRIGGER require_prc_task BEFORE INSERT OR UPDATE ON public.course_task_completions
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_progress_guard();
CREATE TRIGGER require_prc_project_plan BEFORE INSERT OR UPDATE ON public.course_project_plans
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_progress_guard();
CREATE TRIGGER require_prc_overall BEFORE INSERT ON public.course_final_results
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_progress_guard();
CREATE TRIGGER require_prc_other_document BEFORE INSERT OR UPDATE ON public.documents
 FOR EACH ROW WHEN (NEW.document_type<>'SYNOPSIS') EXECUTE FUNCTION public.smartpro_prc_progress_guard();
CREATE TRIGGER require_prc_requirement BEFORE INSERT OR UPDATE ON public.submission_cases
 FOR EACH ROW WHEN (NEW.requirement_key<>'SYNOPSIS') EXECUTE FUNCTION public.smartpro_prc_progress_guard();
-- A pre-existing report document can receive a version after a synopsis reopens.
-- Lock the project before reading the current approval, just as recording does.
CREATE FUNCTION public.smartpro_prc_version_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM public.documents WHERE id=NEW.document_id AND document_type<>'SYNOPSIS') THEN
  PERFORM 1 FROM public.projects WHERE id=NEW.project_id FOR UPDATE;
  IF NOT public.smartpro_prc_approved(NEW.project_id) THEN
   RAISE EXCEPTION 'Current PRC approval required for downstream evidence' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_prc_version_guard() FROM PUBLIC,smartpro_runtime;
CREATE TRIGGER require_prc_file_version BEFORE INSERT ON public.document_versions
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_version_guard();
CREATE TRIGGER require_prc_evaluator BEFORE INSERT OR UPDATE OF faculty_user_id,project_id,assignment_type,valid_from
 ON public.faculty_assignments FOR EACH ROW WHEN (NEW.assignment_type='EVALUATOR')
 EXECUTE FUNCTION public.smartpro_prc_progress_guard();

CREATE FUNCTION public.smartpro_prc_review_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rid uuid; pid uuid; row_data jsonb;
BEGIN
 row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 IF TG_ARGV[0]='assessment' THEN
  SELECT review_id INTO rid FROM public.assessments WHERE id=(row_data->>'assessment_id')::uuid;
 ELSE rid:=(row_data->>'review_id')::uuid;
 END IF;
 SELECT p.id INTO pid FROM public.project_reviews r JOIN public.projects p ON p.id=r.project_id
  WHERE r.id=rid FOR UPDATE OF p;
 IF NOT public.smartpro_prc_approved(pid) THEN
   RAISE EXCEPTION 'Current PRC synopsis approval required for assessment work' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_prc_review_write() FROM PUBLIC,smartpro_runtime;
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['assessments','review_roster_members','evaluator_assignments','academic_roster_versions','academic_result_versions','result_releases','course_correction_requests','course_review_bindings'] LOOP
  EXECUTE format('CREATE TRIGGER require_prc_assessment BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_review_write(''review'')',tab);
 END LOOP;
 FOREACH tab IN ARRAY ARRAY['academic_evaluation_versions','team_criterion_scores','student_criterion_scores'] LOOP
  EXECUTE format('CREATE TRIGGER require_prc_assessment BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_review_write(''assessment'')',tab);
 END LOOP;
END $$;
COMMIT;
