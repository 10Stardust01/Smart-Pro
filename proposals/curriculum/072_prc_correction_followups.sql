-- After 068–071. Existing history is retained. Offering-wide planning and
-- project-specific submission/revision deadlines remain available before PRC.
BEGIN;
CREATE TRIGGER require_prc_progress_deadline BEFORE INSERT ON public.course_deadline_versions
 FOR EACH ROW WHEN (NEW.project_id IS NOT NULL AND NEW.kind IN ('MILESTONE','EVALUATION','FINAL_SUBMISSION'))
 EXECUTE FUNCTION public.smartpro_prc_progress_guard();
CREATE TRIGGER require_prc_final_revision_request BEFORE INSERT ON public.course_final_revision_requests
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_progress_guard();

CREATE FUNCTION public.smartpro_prc_correction_followup() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE pid uuid;
BEGIN
 IF TG_ARGV[0]='overall' THEN
  SELECT project_id INTO STRICT pid FROM public.course_final_revision_requests WHERE id=NEW.request_id;
 ELSE
  SELECT r.project_id INTO STRICT pid FROM public.course_correction_requests c
  JOIN public.project_reviews r ON r.id=c.review_id WHERE c.id=NEW.request_id;
 END IF;
 PERFORM 1 FROM public.projects WHERE id=pid FOR UPDATE;
 IF public.smartpro_prc_approved(pid) IS NOT TRUE THEN
  RAISE EXCEPTION 'Current synopsis PRC approval required for correction' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_prc_correction_followup() FROM PUBLIC,smartpro_runtime;
CREATE TRIGGER require_prc_stage_authorization BEFORE INSERT ON public.course_correction_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_correction_followup('stage');
CREATE TRIGGER require_prc_stage_application BEFORE INSERT ON public.course_correction_applications
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_correction_followup('stage');
CREATE TRIGGER require_prc_final_authorization BEFORE INSERT ON public.course_final_revision_authorizations
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_correction_followup('overall');
CREATE TRIGGER require_prc_final_application BEFORE INSERT ON public.course_final_revision_applications
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_correction_followup('overall');
COMMIT;
