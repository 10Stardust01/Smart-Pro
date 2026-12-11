-- Candidate 080: paged current deadlines, stable delivery deduplication across relinks.
BEGIN;
CREATE INDEX course_notification_recipient_deadline_idx ON public.course_notifications(recipient_id,deadline_id,bucket);
CREATE INDEX course_notification_recipient_active_idx ON public.course_notifications(recipient_id,recipient_role,deadline_id,project_id,bucket) WHERE status='ACTIVE';
CREATE OR REPLACE FUNCTION public.smartpro_telegram_claim_delivery() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n_id uuid; b_id uuid; receipt uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-deliveries',0));
 -- A crashed sender may have delivered. Never requeue a stale claim.
 UPDATE public.telegram_deadline_deliveries SET state='UNKNOWN',outcome='CLAIM_EXPIRED'
 WHERE state='CLAIMED' AND claimed_at<clock_timestamp()-interval '2 minutes';
 IF EXISTS(SELECT FROM public.telegram_deadline_deliveries WHERE state='CLAIMED' OR
      (state='RETRY' AND retry_at>clock_timestamp())) THEN RETURN NULL; END IF;
 WITH obligations AS MATERIALIZED (SELECT * FROM public.smartpro_course_obligations())
 SELECT n.id,b.binding_id INTO n_id,b_id
 FROM public.course_notifications n
 JOIN public.telegram_chat_bindings b ON b.actor_id=n.recipient_id
 JOIN public.users u ON u.id=b.actor_id AND u.account_status='ACTIVE'
 JOIN obligations o ON o.deadline_id=n.deadline_id AND o.project_id=n.project_id
  AND o.recipient_id=n.recipient_id AND o.recipient_role=n.recipient_role AND o.bucket=n.bucket AND NOT o.completed
 LEFT JOIN public.telegram_deadline_deliveries l ON l.notification_id=n.id AND l.binding_id=b.binding_id
 WHERE n.status='ACTIVE'
 -- A single message covers the same deadline version/bucket for this recipient,
 -- even if an offering-wide deadline matches multiple projects or roles.
 AND NOT EXISTS(SELECT FROM public.course_notifications earlier
   JOIN public.telegram_deadline_deliveries prior ON prior.notification_id=earlier.id
   WHERE earlier.recipient_id=n.recipient_id AND earlier.deadline_id=n.deadline_id
     AND earlier.bucket=n.bucket AND prior.state IN ('SENT','UNKNOWN','CLAIMED'))
 AND (l.notification_id IS NULL OR (l.state='RETRY' AND l.attempts<3 AND l.retry_at<=clock_timestamp()))
 ORDER BY o.due_at,n.id LIMIT 1;
 IF n_id IS NULL THEN RETURN NULL; END IF;
 INSERT INTO public.telegram_deadline_deliveries(notification_id,binding_id,state,attempts,claim_id,claimed_at)
 VALUES(n_id,b_id,'CLAIMED',1,gen_random_uuid(),clock_timestamp())
 ON CONFLICT(notification_id,binding_id) DO UPDATE SET state='CLAIMED',attempts=telegram_deadline_deliveries.attempts+1,
  claim_id=gen_random_uuid(),claimed_at=clock_timestamp(),retry_at=NULL,outcome=NULL
 RETURNING claim_id INTO receipt;
 RETURN jsonb_build_object('claimId',receipt);
END $$;


CREATE FUNCTION public.smartpro_course_notifications_page(actor uuid, acting_role text, requested_page integer, query_text text, status_filter text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT coalesce(public.smartpro_role_choices(actor) ? acting_role,false) THEN
   RAISE EXCEPTION 'Current responsibility required' USING ERRCODE='42501';
 END IF;
 IF requested_page IS NULL OR requested_page<1 OR requested_page>100000000 OR query_text IS NULL OR length(query_text)>120
    OR status_filter IS NULL OR status_filter NOT IN ('ALL','OVERDUE','DUE_SOON','UPCOMING') THEN
   RAISE EXCEPTION 'Invalid deadline page filters' USING ERRCODE='22023';
 END IF;
 WITH current_tasks AS MATERIALIZED (
   SELECT d.id AS deadline_id,d.offering_id,d.name,d.kind,o.due_at,p.id AS project_id,p.title,o.bucket,
     (d.kind='MILESTONE' AND d.completion_role=acting_role) AS can_complete,
     CASE WHEN o.bucket='OVERDUE' THEN 'OVERDUE' WHEN o.bucket IS NOT NULL THEN 'DUE_SOON' ELSE 'UPCOMING' END AS status
   FROM public.smartpro_course_obligations() o JOIN public.course_deadline_versions d ON d.id=o.deadline_id
   JOIN public.projects p ON p.id=o.project_id
   WHERE o.recipient_id=actor AND o.recipient_role=acting_role AND NOT o.completed
 ), filtered AS MATERIALIZED (
   SELECT * FROM current_tasks WHERE (status_filter='ALL' OR status=status_filter)
   AND (query_text='' OR strpos(lower(name||' '||title),lower(query_text))>0)
 ), bounds AS (
   SELECT count(*) AS total,least(requested_page,greatest(1,ceil(count(*)/20.0)::integer)) AS page FROM filtered
 ), page_rows AS (
   SELECT * FROM filtered ORDER BY due_at,deadline_id,project_id
   LIMIT 20 OFFSET (SELECT (page-1)*20 FROM bounds)
 )
 SELECT jsonb_build_object('tasks',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY due_at,deadline_id,project_id) FROM page_rows x),'[]'::jsonb),
   'alerts','[]'::jsonb,'total',total,'page',page,'pageSize',20,'q',query_text,'filter',status_filter) INTO result FROM bounds;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_course_notifications_page(uuid,text,integer,text,text) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_course_notifications_page(uuid,text,integer,text,text) TO smartpro_runtime;
COMMIT;
