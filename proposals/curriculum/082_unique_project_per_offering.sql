-- Owner-run after 080. Protect future project registrations; preserve existing evidence.
BEGIN;
-- A real row write serializes decisions within one offering even at stronger
-- isolation levels. Other offerings remain independent. No historical rows change.
CREATE TABLE public.offering_project_registration_locks (
 offering_id uuid PRIMARY KEY REFERENCES public.curriculum_offerings(id),
 revision uuid NOT NULL DEFAULT gen_random_uuid()
);
REVOKE ALL ON public.offering_project_registration_locks FROM PUBLIC,smartpro_runtime;

CREATE FUNCTION public.smartpro_guard_unique_offering_project() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE oid uuid; checked_at timestamptz;
BEGIN
 SELECT curriculum_offering_id INTO oid FROM public.teams WHERE id=NEW.team_id;
 IF oid IS NULL THEN RETURN NEW; END IF;
 INSERT INTO public.offering_project_registration_locks(offering_id) VALUES(oid)
 ON CONFLICT(offering_id) DO UPDATE SET revision=gen_random_uuid();
 checked_at:=clock_timestamp();
 IF EXISTS(SELECT FROM public.projects p WHERE p.team_id=NEW.team_id) THEN
  RAISE EXCEPTION 'This team already has a project in this offering. Open the existing project.' USING ERRCODE='23514';
 END IF;
 -- Consider every current member, not only the student who submits the form.
 -- A prior membership counts when it overlapped the lifetime of another project.
 IF EXISTS(SELECT FROM public.team_memberships current_member
  JOIN public.team_memberships prior ON prior.user_id=current_member.user_id
   AND prior.curriculum_offering_id=oid AND prior.team_id<>NEW.team_id
  JOIN public.projects p ON p.team_id=prior.team_id
  WHERE current_member.team_id=NEW.team_id AND current_member.joined_at<=checked_at
   AND (current_member.left_at IS NULL OR checked_at<current_member.left_at)
   AND prior.joined_at<=checked_at AND p.created_at<=checked_at
   AND (prior.left_at IS NULL OR prior.left_at>greatest(prior.joined_at,p.created_at))) THEN
  RAISE EXCEPTION 'A team member already participated in a project in this offering. Contact your Coordinator.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_unique_offering_project BEFORE INSERT ON public.projects
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_guard_unique_offering_project();

-- A student may manage teams under existing policy, but joining a second
-- already-registered project cannot bypass the same participation restriction.
CREATE FUNCTION public.smartpro_guard_unique_project_membership() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE oid uuid; checked_at timestamptz;
BEGIN
 SELECT curriculum_offering_id INTO oid FROM public.teams WHERE id=NEW.team_id;
 IF oid IS NULL THEN RETURN NEW; END IF;
 -- Use the same lock as registration even for an empty target team: otherwise
 -- a concurrent registration could miss this new member.
 INSERT INTO public.offering_project_registration_locks(offering_id) VALUES(oid)
 ON CONFLICT(offering_id) DO UPDATE SET revision=gen_random_uuid();
 checked_at:=clock_timestamp();
 IF EXISTS(SELECT FROM public.projects p WHERE p.team_id=NEW.team_id
   AND (NEW.left_at IS NULL OR NEW.left_at>greatest(NEW.joined_at,p.created_at)))
 AND EXISTS(SELECT FROM public.team_memberships prior JOIN public.projects p ON p.team_id=prior.team_id
  WHERE prior.user_id=NEW.user_id AND prior.curriculum_offering_id=oid AND prior.team_id<>NEW.team_id
   AND prior.joined_at<=checked_at AND p.created_at<=checked_at
   AND (prior.left_at IS NULL OR prior.left_at>greatest(prior.joined_at,p.created_at))) THEN
  RAISE EXCEPTION 'Student already participated in another project in this offering. Contact your Coordinator.' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zzz_unique_project_membership BEFORE INSERT ON public.team_memberships
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_guard_unique_project_membership();
REVOKE ALL ON FUNCTION public.smartpro_guard_unique_offering_project(),public.smartpro_guard_unique_project_membership() FROM PUBLIC,smartpro_runtime;
COMMIT;
