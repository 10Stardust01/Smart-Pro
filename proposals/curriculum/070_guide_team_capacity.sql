-- Owner-run after the offering committee. Historical assignment terms remain.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.prc_recording_evidence') IS NULL THEN RAISE EXCEPTION 'Install committee workflow first'; END IF;
 IF EXISTS(SELECT FROM public.faculty_assignments f JOIN public.projects p ON p.id=f.project_id
  WHERE assignment_type='GUIDE' AND (valid_until IS NULL OR valid_until>clock_timestamp())
  GROUP BY faculty_user_id HAVING count(DISTINCT team_id)>2) OR EXISTS(SELECT FROM public.faculty_assignments
  WHERE assignment_type='GUIDE' AND valid_from>clock_timestamp()) THEN
  RAISE EXCEPTION 'Existing or future Guide terms require capacity reconciliation before installation';
 END IF;
END $$;
CREATE TABLE public.guide_capacity_locks(faculty_id uuid PRIMARY KEY REFERENCES public.users,revision bigint NOT NULL);
CREATE TABLE public.team_guide_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),project_id uuid NOT NULL REFERENCES public.projects,
 faculty_id uuid NOT NULL REFERENCES public.users,requested_by uuid NOT NULL REFERENCES public.users,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),decision text CHECK(decision IN ('ACCEPT','DECLINE')),
 decided_at timestamptz,assignment_id uuid UNIQUE REFERENCES public.faculty_assignments DEFERRABLE INITIALLY DEFERRED,
 CHECK((decision IS NULL)=(decided_at IS NULL)),CHECK((decision IS NOT DISTINCT FROM 'ACCEPT')=(assignment_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_pending_guide_approach ON public.team_guide_requests(project_id,faculty_id) WHERE decision IS NULL;
CREATE INDEX guide_request_recipient ON public.team_guide_requests(faculty_id,requested_at DESC);
REVOKE ALL ON public.guide_capacity_locks,public.team_guide_requests FROM PUBLIC,smartpro_runtime;

CREATE FUNCTION public.smartpro_guide_load(uid uuid,team uuid) RETURNS integer LANGUAGE sql VOLATILE
 SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT count(DISTINCT p.team_id)::integer FROM public.faculty_assignments f JOIN public.projects p ON p.id=f.project_id
 WHERE f.faculty_user_id=uid AND f.assignment_type='GUIDE' AND f.valid_from<=clock_timestamp()
 AND (f.valid_until IS NULL OR f.valid_until>clock_timestamp()) AND p.team_id IS DISTINCT FROM team;
$$;
CREATE FUNCTION public.smartpro_guide_capacity_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE tid uuid; used integer; accepted boolean;
BEGIN
 IF TG_OP='UPDATE' AND OLD.assignment_type='GUIDE' AND (to_jsonb(NEW)-'valid_until')=(to_jsonb(OLD)-'valid_until')
 AND NEW.valid_until IS NOT NULL AND (OLD.valid_until IS NULL OR NEW.valid_until<=OLD.valid_until) THEN RETURN NEW; END IF;
 SELECT team_id INTO STRICT tid FROM public.projects WHERE id=NEW.project_id FOR UPDATE;
 IF NEW.valid_from>clock_timestamp() OR NOT public.smartpro_prc_approved(NEW.project_id) THEN
  RAISE EXCEPTION 'Current PRC-approved project required for Guide allocation' USING ERRCODE='23514'; END IF;
 INSERT INTO public.guide_capacity_locks VALUES(NEW.faculty_user_id,1)
 ON CONFLICT(faculty_id) DO UPDATE SET revision=guide_capacity_locks.revision+1;
 used:=public.smartpro_guide_load(NEW.faculty_user_id,tid);
 SELECT EXISTS(SELECT FROM public.team_guide_requests WHERE project_id=NEW.project_id AND faculty_id=NEW.faculty_user_id
 AND decision='ACCEPT' AND assignment_id=NEW.id) INTO accepted;
 IF used>=3 OR (used>=2 AND NOT accepted) OR (accepted AND used<>2) THEN
  RAISE EXCEPTION 'Coordinator allocations cover two active teams; the third team needs direct Guide acceptance' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_guide_team_capacity BEFORE INSERT OR UPDATE ON public.faculty_assignments
 FOR EACH ROW WHEN (NEW.assignment_type='GUIDE') EXECUTE FUNCTION public.smartpro_guide_capacity_guard();

CREATE FUNCTION public.smartpro_team_guide_command(actor uuid,pid uuid,op text,input jsonb,key text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.projects; req public.team_guide_requests; uid uuid; rid uuid; result jsonb;
 payload jsonb:=jsonb_build_object('projectId',pid,'input',input); prior public.document_command_receipts;
BEGIN
 IF key IS NULL OR key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$' THEN RAISE EXCEPTION 'Request key required' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM public.projects WHERE id=pid FOR UPDATE;
 IF op='REQUEST' AND input->>'role'='Student' AND public.smartpro_document_scope(actor,pid,'student') THEN
  uid:=(input->>'facultyId')::uuid;
 ELSIF op IN ('ACCEPT','DECLINE') AND input->>'role'='Faculty' THEN
  SELECT * INTO req FROM public.team_guide_requests WHERE id=(input->>'requestId')::uuid AND project_id=pid AND faculty_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Addressed Guide required' USING ERRCODE='42501'; END IF;
  uid:=actor;
 ELSE RAISE EXCEPTION 'Current team or addressed Guide required' USING ERRCODE='42501'; END IF;
 IF NOT public.smartpro_has_role(uid,p.department_id,'FACULTY',clock_timestamp()) THEN RAISE EXCEPTION 'Current departmental faculty required' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM public.document_command_receipts WHERE actor_id=actor AND request_key=key;
 IF FOUND THEN
  IF prior.action<>('GUIDE_'||op) OR prior.input<>payload THEN RAISE EXCEPTION 'Request key conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.output;
 END IF;
 IF op<>'REQUEST' AND req.decision IS NOT NULL THEN RAISE EXCEPTION 'Approach already decided' USING ERRCODE='23514'; END IF;
 IF op<>'DECLINE' THEN
  IF NOT public.smartpro_prc_approved(pid) OR EXISTS(SELECT FROM public.course_final_results WHERE project_id=pid)
  OR EXISTS(SELECT FROM public.faculty_assignments WHERE project_id=pid AND assignment_type='GUIDE'
    AND valid_from<=clock_timestamp() AND (valid_until IS NULL OR valid_until>clock_timestamp())) THEN
   RAISE EXCEPTION 'Current PRC-approved unguided project required' USING ERRCODE='23514'; END IF;
  INSERT INTO public.guide_capacity_locks VALUES(uid,1) ON CONFLICT(faculty_id) DO UPDATE SET revision=guide_capacity_locks.revision+1;
  IF public.smartpro_guide_load(uid,p.team_id)<>2 THEN RAISE EXCEPTION 'Direct approach is available for a third active team' USING ERRCODE='23514'; END IF;
 END IF;
 IF op='REQUEST' THEN
  INSERT INTO public.team_guide_requests(project_id,faculty_id,requested_by) VALUES(pid,uid,actor) RETURNING id INTO rid;
 ELSE
  rid:=req.id;
  UPDATE public.team_guide_requests SET decision=op,decided_at=clock_timestamp(),assignment_id=CASE WHEN op='ACCEPT' THEN gen_random_uuid() END WHERE id=rid RETURNING * INTO req;
  IF op='ACCEPT' THEN
   INSERT INTO public.faculty_assignments(id,project_id,faculty_user_id,assignment_type,valid_from) VALUES(req.assignment_id,pid,uid,'GUIDE',clock_timestamp());
   PERFORM public.smartpro_sync_guide_synopsis(actor,pid);
   PERFORM public.smartpro_sync_course_guide_evaluators(actor,pid);
  END IF;
 END IF;
 result:=jsonb_build_object('requestId',rid,'status',op);
 INSERT INTO public.document_command_receipts VALUES(actor,key,'GUIDE_'||op,payload,result);
 INSERT INTO public.audit_events(actor_id,project_id,action,target_type,target_id,metadata) VALUES(actor,pid,'GUIDE_'||op,'GUIDE_REQUEST',rid,result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_guide_load(uuid,uuid),public.smartpro_guide_capacity_guard(),public.smartpro_team_guide_command(uuid,uuid,text,jsonb,text) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_team_guide_command(uuid,uuid,text,jsonb,text) TO smartpro_runtime;
CREATE FUNCTION public.smartpro_guide_choices(actor uuid,pid uuid,page integer) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p public.projects;
BEGIN
 SELECT * INTO p FROM public.projects WHERE id=pid;
 IF NOT public.smartpro_document_scope(actor,pid,'student') THEN RAISE EXCEPTION 'Current project student required' USING ERRCODE='42501'; END IF;
 IF NOT public.smartpro_prc_approved(pid) OR EXISTS(SELECT FROM public.course_final_results WHERE project_id=pid)
 OR EXISTS(SELECT FROM public.faculty_assignments WHERE project_id=pid AND assignment_type='GUIDE' AND valid_from<=clock_timestamp()
 AND (valid_until IS NULL OR valid_until>clock_timestamp())) THEN RETURN '[]'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.name,q.id),'[]') FROM (SELECT u.id,u.display_name AS name
 FROM public.users u WHERE public.smartpro_has_role(u.id,p.department_id,'FACULTY',clock_timestamp())
 AND public.smartpro_guide_load(u.id,p.team_id)=2 AND NOT EXISTS(SELECT FROM public.team_guide_requests r
 WHERE r.project_id=pid AND r.faculty_id=u.id AND r.decision IS NULL)
 ORDER BY u.display_name,u.id LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q);
END $$;
CREATE FUNCTION public.smartpro_guide_requests(actor uuid,page integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q."requestedAt",q.id),'[]') FROM
 (SELECT r.id,p.title,p.id AS "projectId",r.requested_at AS "requestedAt" FROM public.team_guide_requests r
 JOIN public.projects p ON p.id=r.project_id WHERE r.faculty_id=actor AND r.decision IS NULL
 AND public.smartpro_has_role(actor,p.department_id,'FACULTY',clock_timestamp())
 ORDER BY r.requested_at,r.id LIMIT 25 OFFSET ((greatest(page,1)::bigint-1)*25)) q;
$$;
REVOKE ALL ON FUNCTION public.smartpro_guide_choices(uuid,uuid,integer),public.smartpro_guide_requests(uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_guide_choices(uuid,uuid,integer),public.smartpro_guide_requests(uuid,integer) TO smartpro_runtime;
-- Keep the existing route and non-Guide operations. Guide allocation now uses
-- the current offering appointment directly, without a second delegation.
ALTER FUNCTION public.smartpro_project_operation(uuid,uuid,text,jsonb,text) RENAME TO smartpro_project_operation_before_capacity;
REVOKE ALL ON FUNCTION public.smartpro_project_operation_before_capacity(uuid,uuid,text,jsonb,text) FROM PUBLIC,smartpro_runtime;
CREATE FUNCTION public.smartpro_project_operation(actor uuid,dept uuid,action text,input jsonb,key text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE pid uuid; uid uuid; oid uuid; old public.faculty_assignments; receipt public.document_command_receipts; result jsonb; gid uuid; stamp timestamptz;
BEGIN
 IF action IS DISTINCT FROM 'GUIDE' THEN RETURN public.smartpro_project_operation_before_capacity(actor,dept,action,input,key); END IF;
 pid:=(input->>'projectId')::uuid;uid:=(input->>'facultyId')::uuid;
 SELECT public.smartpro_course_project_offering(id) INTO oid FROM public.projects WHERE id=pid AND department_id=dept;
 IF oid IS NULL OR input->>'_actingRole' IS DISTINCT FROM 'Coordinator' THEN RAISE EXCEPTION 'Offering Coordinator required' USING ERRCODE='42501'; END IF;
 PERFORM public.smartpro_course_authority(actor,oid,'GUIDE','Coordinator');
 PERFORM 1 FROM public.projects WHERE id=pid FOR UPDATE;
 SELECT * INTO receipt FROM public.document_command_receipts WHERE actor_id=actor AND request_key=key;
 IF FOUND THEN
  IF receipt.action<>'ALLOCATE_GUIDE' OR receipt.input<>input THEN RAISE EXCEPTION 'Request key conflict' USING ERRCODE='23514'; END IF;
  RETURN receipt.output;
 END IF;
 IF NOT public.smartpro_has_role(uid,dept,'FACULTY',clock_timestamp()) OR EXISTS(SELECT FROM public.course_final_results WHERE project_id=pid)
 THEN RAISE EXCEPTION 'Current faculty and open project required' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM public.faculty_assignments WHERE project_id=pid AND assignment_type='GUIDE' AND valid_from<=clock_timestamp()
 AND (valid_until IS NULL OR valid_until>clock_timestamp()) FOR UPDATE;
 IF old.id IS DISTINCT FROM (input->>'expectedGuideId')::uuid THEN RAISE EXCEPTION 'Guide changed; refresh' USING ERRCODE='23514'; END IF;
 gid:=old.id;
 IF old.faculty_user_id IS DISTINCT FROM uid THEN
  stamp:=clock_timestamp();
  UPDATE public.faculty_assignments SET valid_until=stamp WHERE id=old.id;
  INSERT INTO public.faculty_assignments(project_id,faculty_user_id,assignment_type,valid_from) VALUES(pid,uid,'GUIDE',stamp) RETURNING id INTO gid;
  PERFORM public.smartpro_sync_guide_synopsis(actor,pid); PERFORM public.smartpro_sync_course_guide_evaluators(actor,pid);
 END IF;
 result:=jsonb_build_object('id',gid,'status','Guide assigned');
 INSERT INTO public.document_command_receipts VALUES(actor,key,'ALLOCATE_GUIDE',input,result);
 INSERT INTO public.audit_events(actor_id,project_id,action,target_type,target_id,metadata) VALUES(actor,pid,'ALLOCATE_GUIDE','FACULTY_ASSIGNMENT',gid,input);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_project_operation(uuid,uuid,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smartpro_project_operation(uuid,uuid,text,jsonb,text) TO smartpro_runtime;
COMMIT;
