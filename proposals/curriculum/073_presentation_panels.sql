-- A panel schedules an existing project assessment. Membership conveys no new
-- document access or marking permission. Each version freezes its participants.
BEGIN;
DO $$ BEGIN
 IF to_regprocedure('public.smartpro_prc_correction_followup()') IS NULL THEN
  RAISE EXCEPTION 'Install the reviewed PRC follow-up guards before presentation scheduling';
 END IF;
END $$;
CREATE TABLE public.presentation_panel_versions (
 review_id uuid NOT NULL REFERENCES public.project_reviews, version integer NOT NULL CHECK(version>0),
 chair_id uuid NOT NULL REFERENCES public.users, members uuid[] NOT NULL CHECK(chair_id=ANY(members)),
 venue text NOT NULL CHECK(length(trim(venue)) BETWEEN 1 AND 200), starts_at timestamptz NOT NULL,
 recorded_by uuid NOT NULL REFERENCES public.users, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(review_id,version)
);
REVOKE ALL ON public.presentation_panel_versions FROM PUBLIC,smartpro_runtime;
CREATE TRIGGER preserve_presentation_panel BEFORE UPDATE OR DELETE ON public.presentation_panel_versions
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_forbid_mutation();
CREATE TRIGGER require_prc_presentation_panel BEFORE INSERT ON public.presentation_panel_versions
 FOR EACH ROW EXECUTE FUNCTION public.smartpro_prc_review_write('review');

CREATE FUNCTION public.smartpro_panel_schedule(actor uuid,oid uuid,op text,input jsonb,key text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rid uuid:=(input->>'reviewId')::uuid; pid uuid; current_version integer; members uuid[];
 chair uuid:=(input->>'chairId')::uuid; prior public.document_command_receipts;
 payload jsonb:=input||jsonb_build_object('offeringId',oid); result jsonb;
BEGIN
 IF jsonb_typeof(input->'memberIds') IS DISTINCT FROM 'array' OR jsonb_array_length(input->'memberIds')>100 THEN
  RAISE EXCEPTION 'Invalid panel members' USING ERRCODE='22023'; END IF;
 IF input->>'role' IS DISTINCT FROM 'Coordinator' OR op IS DISTINCT FROM 'PANEL_SCHEDULE' THEN
  RAISE EXCEPTION 'Course coordinator required' USING ERRCODE='42501'; END IF;
 PERFORM public.smartpro_course_authority(actor,oid,'PLAN','Coordinator');
 PERFORM public.smartpro_course_authority(actor,oid,'EVALUATORS','Coordinator');
 IF key IS NULL OR key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' THEN RAISE EXCEPTION 'Request key required' USING ERRCODE='22023'; END IF;
 SELECT p.id INTO pid FROM public.projects p JOIN public.project_reviews r ON r.project_id=p.id
 JOIN public.course_review_bindings b ON b.review_id=r.id JOIN public.teams t ON t.id=p.team_id
 WHERE r.id=rid AND t.curriculum_offering_id=oid FOR UPDATE OF p;
 IF pid IS NULL THEN RAISE EXCEPTION 'Offering review required' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.project_reviews WHERE id=rid FOR UPDATE;
 SELECT * INTO prior FROM public.document_command_receipts WHERE actor_id=actor AND request_key=key;
 IF FOUND THEN
  IF prior.input IS DISTINCT FROM payload OR prior.action<>op THEN RAISE EXCEPTION 'Request conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.output;
 END IF;
 IF EXISTS(SELECT FROM public.project_reviews WHERE id=rid AND review_state IN ('FINALIZED','RELEASED','CANCELLED'))
 OR EXISTS(SELECT FROM public.course_final_results WHERE project_id=pid)
 OR EXISTS(SELECT FROM public.assessments WHERE review_id=rid AND state='FINALIZED') THEN
  RAISE EXCEPTION 'Presentation scheduling has closed for this review' USING ERRCODE='23514'; END IF;
 SELECT array_agg(DISTINCT uid ORDER BY uid) INTO members FROM
 (SELECT value::uuid AS uid FROM jsonb_array_elements_text(input->'memberIds') UNION SELECT chair) participants;
 IF chair IS NULL OR EXISTS(SELECT FROM unnest(members) uid WHERE NOT public.smartpro_has_role(uid,
   (SELECT department_id FROM public.projects WHERE id=pid),'FACULTY',clock_timestamp())) THEN
  RAISE EXCEPTION 'Current departmental faculty required for the presentation panel' USING ERRCODE='23514'; END IF;
 SELECT coalesce(max(version),0) INTO current_version FROM public.presentation_panel_versions WHERE review_id=rid;
 IF current_version IS DISTINCT FROM (input->>'expectedVersion')::integer THEN RAISE EXCEPTION 'Refresh the presentation schedule' USING ERRCODE='23514'; END IF;
 INSERT INTO public.presentation_panel_versions(review_id,version,chair_id,members,venue,starts_at,recorded_by)
 VALUES(rid,current_version+1,chair,members,trim(input->>'venue'),(input->>'startsAt')::timestamptz,actor);
 result:=jsonb_build_object('version',current_version+1,'reviewId',rid);
 INSERT INTO public.document_command_receipts VALUES(actor,key,op,payload,result);
 INSERT INTO public.audit_events(actor_id,project_id,action,target_type,target_id,metadata) VALUES(actor,pid,op,'PROJECT_REVIEW',rid,result);
 RETURN result;
END $$;

CREATE FUNCTION public.smartpro_panel_read(actor uuid,rid uuid,role text,page integer) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE pid uuid; oid uuid;
BEGIN
 SELECT r.project_id,t.curriculum_offering_id INTO pid,oid FROM public.project_reviews r JOIN public.projects p ON p.id=r.project_id JOIN public.teams t ON t.id=p.team_id WHERE r.id=rid;
 IF role='Coordinator' AND oid IS NOT NULL THEN PERFORM public.smartpro_course_authority(actor,oid,'READ',role);
 ELSIF role='Faculty' AND (EXISTS(SELECT FROM public.evaluator_assignments e WHERE e.review_id=rid AND e.faculty_user_id=actor AND public.smartpro_evaluator_active(e.id))
 OR (actor=ANY((SELECT members FROM public.presentation_panel_versions WHERE review_id=rid ORDER BY version DESC LIMIT 1)::uuid[])
 AND public.smartpro_has_role(actor,(SELECT department_id FROM public.projects WHERE id=pid),'FACULTY',clock_timestamp()))) THEN NULL;
 ELSIF role='Student' AND public.smartpro_document_scope(actor,pid,'student') THEN NULL;
 ELSE RAISE EXCEPTION 'Assigned review required' USING ERRCODE='42501'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.version DESC),'[]') FROM
 (SELECT v.version,v.venue,v.starts_at AS "startsAt",u.display_name AS chair,
 ARRAY(SELECT m.display_name FROM public.users m WHERE m.id=ANY(v.members) ORDER BY m.display_name,m.id) AS members
 FROM public.presentation_panel_versions v JOIN public.users u ON u.id=v.chair_id WHERE v.review_id=rid
 ORDER BY v.version DESC LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q);
END $$;
-- A faculty member may sit on a panel without a marking assignment.
CREATE FUNCTION public.smartpro_faculty_panel_page(actor uuid,page integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."startsAt" DESC,q."reviewId"),'[]')
 FROM (SELECT r.id AS "reviewId",p.title,v.venue,v.starts_at AS "startsAt",v.chair_id=actor AS chair
 FROM public.presentation_panel_versions v JOIN public.project_reviews r ON r.id=v.review_id
 JOIN public.projects p ON p.id=r.project_id
 WHERE actor=ANY(v.members) AND public.smartpro_has_role(actor,p.department_id,'FACULTY',statement_timestamp())
 AND NOT EXISTS(SELECT FROM public.presentation_panel_versions newer WHERE newer.review_id=v.review_id AND newer.version>v.version)
 ORDER BY v.starts_at DESC,r.id LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q;
$$;
REVOKE ALL ON FUNCTION public.smartpro_faculty_panel_page(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_faculty_panel_page(uuid,integer) TO smartpro_runtime;
REVOKE ALL ON FUNCTION public.smartpro_panel_schedule(uuid,uuid,text,jsonb,text),public.smartpro_panel_read(uuid,uuid,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_panel_schedule(uuid,uuid,text,jsonb,text),public.smartpro_panel_read(uuid,uuid,text,integer) TO smartpro_runtime;
COMMIT;
