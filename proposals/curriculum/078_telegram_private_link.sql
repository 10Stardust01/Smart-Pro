-- Candidate 078: optional Telegram private-chat linking. Owner-reviewed rollout only.
BEGIN;
CREATE TABLE public.telegram_chat_bindings (
    actor_id uuid PRIMARY KEY REFERENCES public.users(id),
    binding_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    chat_id bigint NOT NULL UNIQUE CHECK (chat_id BETWEEN 1 AND 4503599627370495),
    linked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.telegram_link_requests (
    actor_id uuid PRIMARY KEY REFERENCES public.users(id),
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    expires_at timestamptz NOT NULL,
    chat_id bigint CHECK (chat_id BETWEEN 1 AND 4503599627370495),
    confirmation_hash text CHECK (confirmation_hash ~ '^[0-9a-f]{64}$'),
    CHECK ((chat_id IS NULL) = (confirmation_hash IS NULL))
);
REVOKE ALL ON public.telegram_chat_bindings,public.telegram_link_requests FROM PUBLIC,smartpro_runtime;

CREATE FUNCTION public.smartpro_telegram_link_allowed(actor uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM public.users WHERE id=actor AND account_status='ACTIVE')
    AND coalesce(public.smartpro_role_choices(actor) ?| ARRAY['Student','Faculty','Coordinator','HOD'],false)
$$;

CREATE FUNCTION public.smartpro_telegram_link_status(actor uuid) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('linked',EXISTS(SELECT FROM public.telegram_chat_bindings WHERE actor_id=actor),
   'pending',EXISTS(SELECT FROM public.telegram_link_requests WHERE actor_id=actor AND expires_at>clock_timestamp()))
$$;

CREATE FUNCTION public.smartpro_telegram_link_start(actor uuid, token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-links',0));
 IF NOT public.smartpro_telegram_link_allowed(actor) THEN RAISE EXCEPTION 'Current academic responsibility required' USING ERRCODE='42501'; END IF;
 IF token IS NULL OR token !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid link token' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.telegram_chat_bindings WHERE actor_id=actor) THEN
   RETURN jsonb_build_object('started',false,'linked',true);
 END IF;
 DELETE FROM public.telegram_link_requests WHERE expires_at<=clock_timestamp() OR actor_id=actor;
 INSERT INTO public.telegram_link_requests(actor_id,token_hash,expires_at)
 VALUES(actor,token,clock_timestamp()+interval '10 minutes');
 RETURN jsonb_build_object('started',true,'expiresInSeconds',600);
END $$;

-- Only a verified Telegram webhook is permitted to invoke this application boundary.
-- Claiming a token is not consent; the user must still confirm in SmartPro.
CREATE FUNCTION public.smartpro_telegram_link_claim(token text, chat bigint, proof text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target uuid;
BEGIN
 IF token IS NULL OR proof IS NULL OR token !~ '^[0-9a-f]{64}$' OR proof !~ '^[0-9a-f]{64}$'
    OR chat IS NULL OR chat NOT BETWEEN 1 AND 4503599627370495 THEN
   RETURN jsonb_build_object('claimed',false);
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-links',0));
 SELECT actor_id INTO target FROM public.telegram_link_requests
 WHERE token_hash=token AND expires_at>clock_timestamp() AND chat_id IS NULL;
 IF target IS NULL OR EXISTS(SELECT FROM public.telegram_chat_bindings WHERE chat_id=chat OR actor_id=target) THEN
   RETURN jsonb_build_object('claimed',false);
 END IF;
 IF NOT public.smartpro_telegram_link_allowed(target) THEN RETURN jsonb_build_object('claimed',false); END IF;
 UPDATE public.telegram_link_requests SET chat_id=chat,confirmation_hash=proof WHERE actor_id=target;
 RETURN jsonb_build_object('claimed',true);
END $$;

CREATE FUNCTION public.smartpro_telegram_link_confirm(actor uuid, proof text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE target_chat bigint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-links',0));
 IF NOT public.smartpro_telegram_link_allowed(actor) THEN RAISE EXCEPTION 'Current academic responsibility required' USING ERRCODE='42501'; END IF;
 SELECT chat_id INTO target_chat FROM public.telegram_link_requests
 WHERE actor_id=actor AND expires_at>clock_timestamp() AND confirmation_hash=proof;
 IF target_chat IS NULL OR EXISTS(SELECT FROM public.telegram_chat_bindings WHERE chat_id=target_chat OR actor_id=actor) THEN
   RETURN jsonb_build_object('linked',false);
 END IF;
 INSERT INTO public.telegram_chat_bindings(actor_id,chat_id) VALUES(actor,target_chat);
 DELETE FROM public.telegram_link_requests WHERE actor_id=actor;
 RETURN jsonb_build_object('linked',true);
END $$;

CREATE FUNCTION public.smartpro_telegram_unlink(actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('smartpro:telegram-links',0));
 DELETE FROM public.telegram_link_requests WHERE actor_id=actor;
 DELETE FROM public.telegram_chat_bindings WHERE actor_id=actor;
 RETURN jsonb_build_object('linked',false,'pending',false);
END $$;

REVOKE ALL ON FUNCTION public.smartpro_telegram_link_allowed(uuid),
 public.smartpro_telegram_link_status(uuid),public.smartpro_telegram_link_start(uuid,text),
 public.smartpro_telegram_link_claim(text,bigint,text),public.smartpro_telegram_link_confirm(uuid,text),
 public.smartpro_telegram_unlink(uuid) FROM PUBLIC,smartpro_runtime;
GRANT EXECUTE ON FUNCTION public.smartpro_telegram_link_status(uuid),public.smartpro_telegram_link_start(uuid,text),
 public.smartpro_telegram_link_claim(text,bigint,text),public.smartpro_telegram_link_confirm(uuid,text),
 public.smartpro_telegram_unlink(uuid) TO smartpro_runtime;
COMMIT;
