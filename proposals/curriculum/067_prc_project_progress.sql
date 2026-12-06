-- Owner-run candidate after the main-based 066. Historical rows are untouched.
BEGIN;

DO $preflight$
BEGIN
  IF to_regprocedure('public.smartpro_prc_approved(uuid)') IS NULL
     OR to_regprocedure('public.smartpro_prc_outcome_integrity()') IS NULL THEN
    RAISE EXCEPTION 'Install the main-based PRC foundation before candidate 067';
  END IF;
END
$preflight$;

CREATE FUNCTION public.smartpro_prc_progress_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp
AS $guard$
BEGIN
  -- Decision recording and progress writes serialize on the same project.
  PERFORM 1 FROM public.projects WHERE id = NEW.project_id FOR UPDATE;
  IF NOT public.smartpro_prc_approved(NEW.project_id) THEN
    RAISE EXCEPTION 'PRC approval of the latest synopsis is required before project progress or assessment'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION public.smartpro_prc_progress_guard() FROM PUBLIC, smartpro_runtime;

CREATE TRIGGER require_prc_for_project_progress BEFORE INSERT OR UPDATE
  ON public.milestones FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_progress_guard();
CREATE TRIGGER require_prc_for_project_review BEFORE INSERT OR UPDATE
  ON public.project_reviews FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_progress_guard();

COMMIT;
