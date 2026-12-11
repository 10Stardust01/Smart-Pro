-- Candidate 079: bounded delivery ledger; no automatic activation.
BEGIN;
CREATE TABLE public.telegram_deadline_deliveries (
 notification_id uuid NOT NULL REFERENCES public.course_notifications(id),
 binding_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('CLAIMED','RETRY','SENT','UNKNOWN','FAILED','SUPPRESSED')),
 attempts integer NOT NULL CHECK(attempts BETWEEN 1 AND 3),
 claim_id uuid NOT NULL UNIQUE,
 claimed_at timestamptz NOT NULL,
 retry_at timestamptz,
 provider_message_id bigint,
 outcome text,
 PRIMARY KEY(notification_id,binding_id),
 CHECK ((state='RETRY')=(retry_at IS NOT NULL)),
 CHECK ((state='SENT')=(provider_message_id IS NOT NULL))
);
REVOKE ALL ON public.telegram_deadline_deliveries FROM PUBLIC,smartpro_runtime;

CREATE FUNCTION public.smartpro_telegram_claim_delivery() RETURNS jsonb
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
 WHERE n.status='ACTIVE' AND (l.notification_id IS NULL OR (l.state='RETRY' AND l.attempts<3 AND l.retry_at<=clock_timestamp()))
 ORDER BY o.due_at,n.id LIMIT 1;
 IF n_id IS NULL THEN RETURN NULL; END IF;
 INSERT INTO public.telegram_deadline_deliveries(notification_id,binding_id,state,attempts,claim_id,claimed_at)
 VALUES(n_id,b_id,'CLAIMED',1,gen_random_uuid(),clock_timestamp())
 ON CONFLICT(notification_id,binding_id) DO UPDATE SET state='CLAIMED',attempts=telegram_deadline_deliveries.attempts+1,
  claim_id=gen_random_uuid(),claimed_at=clock_timestamp(),retry_at=NULL,outcome=NULL
 RETURNING claim_id INTO receipt;
 RETURN jsonb_build_object('claimId',receipt);
END $$;

-- Re-read entitlement, bucket, deadline and live chat immediately before a send.
-- Do not return project title, document content, grades or feedback.
CREATE FUNCTION public.smartpro_telegram_delivery_payload(receipt uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE payload jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-deliveries',0));
 SELECT jsonb_build_object('chatId',b.chat_id,'name',d.name,'kind',d.kind,'dueAt',d.due_at)
 INTO payload
 FROM public.telegram_deadline_deliveries l JOIN public.course_notifications n ON n.id=l.notification_id
 JOIN public.telegram_chat_bindings b ON b.binding_id=l.binding_id AND b.actor_id=n.recipient_id
 JOIN public.users u ON u.id=b.actor_id AND u.account_status='ACTIVE'
 JOIN public.course_deadline_versions d ON d.id=n.deadline_id
 WHERE l.claim_id=receipt AND l.state='CLAIMED' AND l.claimed_at>clock_timestamp()-interval '2 minutes'
 AND n.status='ACTIVE' AND EXISTS(SELECT FROM public.smartpro_course_obligations() o
  WHERE o.deadline_id=n.deadline_id AND o.project_id=n.project_id AND o.recipient_id=n.recipient_id
  AND o.recipient_role=n.recipient_role AND o.bucket=n.bucket AND NOT o.completed);
 IF payload IS NULL THEN
  UPDATE public.telegram_deadline_deliveries SET state='SUPPRESSED',outcome='NO_CURRENT_OBLIGATION'
  WHERE claim_id=receipt AND state='CLAIMED';
 END IF;
 RETURN payload;
END $$;

CREATE FUNCTION public.smartpro_telegram_finish_delivery(receipt uuid,result text,provider_id bigint,delay_seconds integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-deliveries',0));
 IF result IS NULL OR result NOT IN ('SENT','RATE_LIMITED','CHAT_UNAVAILABLE','CONFIGURATION_ERROR','REJECTED','UNKNOWN')
  OR (result='SENT' AND (provider_id IS NULL OR provider_id<=0))
  OR (result<>'SENT' AND provider_id IS NOT NULL)
  OR (result='RATE_LIMITED' AND (delay_seconds IS NULL OR delay_seconds<=0))
  OR (result<>'RATE_LIMITED' AND delay_seconds IS NOT NULL)
 THEN RAISE EXCEPTION 'Invalid delivery receipt' USING ERRCODE='22023'; END IF;
 UPDATE public.telegram_deadline_deliveries
 SET state=CASE WHEN result='SENT' THEN 'SENT' WHEN result='UNKNOWN' THEN 'UNKNOWN'
  WHEN result='RATE_LIMITED' AND attempts<3 AND delay_seconds<=86400 THEN 'RETRY' ELSE 'FAILED' END,
  retry_at=CASE WHEN result='RATE_LIMITED' AND attempts<3 AND delay_seconds<=86400
     THEN clock_timestamp()+make_interval(secs=>delay_seconds) ELSE NULL END,
  provider_message_id=provider_id,outcome=result
 WHERE claim_id=receipt AND state='CLAIMED';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.smartpro_telegram_claim_delivery(),public.smartpro_telegram_delivery_payload(uuid),
 public.smartpro_telegram_finish_delivery(uuid,text,bigint,integer) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_telegram_claim_delivery(),public.smartpro_telegram_delivery_payload(uuid),
 public.smartpro_telegram_finish_delivery(uuid,text,bigint,integer) TO smartpro_runtime;
COMMIT;
