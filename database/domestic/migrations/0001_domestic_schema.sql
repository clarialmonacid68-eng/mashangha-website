-- WARNING: Generated from ordered supabase/migrations/*.sql.
-- This file must not be edited manually. Run pnpm run db:domestic:generate-schema.

SET check_function_bodies = false;

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: app_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_role AS ENUM (
    'customer',
    'developer',
    'admin'
);


--
-- Name: demand_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.demand_status AS ENUM (
    'draft',
    'pending_review',
    'published',
    'matched',
    'closed'
);


--
-- Name: dispute_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.dispute_status AS ENUM (
    'open',
    'investigating',
    'resolved_continue',
    'resolved_accept',
    'resolved_refund',
    'closed'
);


--
-- Name: order_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.order_status AS ENUM (
    'pending_payment',
    'in_progress',
    'delivered',
    'accepted',
    'sharing',
    'completed',
    'closed',
    'refund_review',
    'refunding',
    'refunded',
    'disputed',
    'share_failed'
);


--
-- Name: payment_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.payment_status AS ENUM (
    'created',
    'pending',
    'succeeded',
    'closed',
    'failed'
);


--
-- Name: product_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.product_status AS ENUM (
    'draft',
    'pending_review',
    'published',
    'rejected',
    'delisted'
);


--
-- Name: quote_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.quote_status AS ENUM (
    'active',
    'selected',
    'withdrawn',
    'expired',
    'rejected'
);


--
-- Name: refund_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.refund_status AS ENUM (
    'requested',
    'approved',
    'processing',
    'succeeded',
    'failed',
    'rejected'
);


--
-- Name: review_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.review_status AS ENUM (
    'draft',
    'pending',
    'approved',
    'rejected'
);


--
-- Name: share_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.share_status AS ENUM (
    'pending',
    'processing',
    'succeeded',
    'failed'
);


--
-- Name: auth_set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.auth_set_updated_at() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  new.updated_at = clock_timestamp();
  return new;
end;
$$;


--
-- Name: create_domestic_identity_with_customer_role(uuid, text, text, text, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_domestic_identity_with_customer_role(target_identity_id uuid, target_email text, target_password_hash text, target_status text DEFAULT 'pending_verification'::text, target_verification_token_hash text DEFAULT NULL::text, target_token_expires_at timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS TABLE(identity_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  normalized_email text := pg_catalog.lower(pg_catalog.btrim(target_email));
  display_name text := pg_catalog.split_part(
    pg_catalog.lower(pg_catalog.btrim(target_email)),
    '@',
    1
  );
begin
  if normalized_email = ''
     or normalized_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'email_required';
  end if;

  if target_status not in ('pending_verification', 'active', 'disabled') then
    raise exception 'invalid_identity_status:%', target_status;
  end if;

  if target_verification_token_hash is null and target_token_expires_at is not null then
    raise exception 'verification_token_hash_required';
  end if;

  if target_verification_token_hash is not null and target_token_expires_at is null then
    raise exception 'verification_token_expires_at_required';
  end if;

  insert into public.auth_identities (
    id,
    email,
    password_hash,
    status
  )
  values (
    target_identity_id,
    normalized_email,
    target_password_hash,
    target_status
  );

  insert into public.profiles (
    id,
    display_name,
    phone
  )
  values (
    target_identity_id,
    nullif(display_name, ''),
    null
  );

  insert into public.user_roles (
    user_id,
    role
  )
  values (
    target_identity_id,
    'customer'
  );

  if target_verification_token_hash is not null then
    perform public.replace_auth_email_token(
      target_identity_id,
      'email_verification',
      target_verification_token_hash,
      target_token_expires_at
    );
  end if;

  return query select target_identity_id;
exception
  when unique_violation then
    raise exception 'email_already_registered:%', sqlerrm;
end;
$_$;


--
-- Name: create_domestic_session(uuid, text, timestamp with time zone, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_domestic_session(target_identity_id uuid, target_session_hash text, target_expires_at timestamp with time zone, target_expected_password_hash text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  inserted_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':auth_session', 0)
  );

  insert into public.auth_sessions (
    identity_id,
    session_hash,
    expires_at
  )
  select
    ai.id,
    target_session_hash,
    target_expires_at
  from public.auth_identities ai
  where ai.id = target_identity_id
    and ai.status = 'active'
    and ai.email_verified_at is not null
    and not ai.password_reset_required
    and ai.password_hash = target_expected_password_hash;

  get diagnostics inserted_count = row_count;
  return inserted_count = 1;
end;
$$;


--
-- Name: replace_auth_email_token(uuid, text, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.replace_auth_email_token(target_identity_id uuid, target_purpose text, target_token_hash text, target_expires_at timestamp with time zone) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if target_purpose not in ('email_verification', 'password_reset') then
    raise exception 'invalid_auth_token_purpose:%', target_purpose;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(target_identity_id::text || ':' || target_purpose, 0)
  );

  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where identity_id = target_identity_id
    and purpose = target_purpose
    and consumed_at is null;

  insert into public.auth_email_tokens (
    identity_id,
    purpose,
    token_hash,
    expires_at
  )
  values (
    target_identity_id,
    target_purpose,
    target_token_hash,
    target_expires_at
  );
exception
  when unique_violation then
    raise exception 'auth_email_token_conflict:%', sqlerrm;
end;
$$;


--
-- Name: reset_domestic_password(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reset_domestic_password(target_token_hash text, target_password_hash text) RETURNS TABLE(identity_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  reset_identity_id uuid;
begin
  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where purpose = 'password_reset'
    and token_hash = target_token_hash
    and consumed_at is null
    and expires_at > clock_timestamp()
  returning auth_email_tokens.identity_id into reset_identity_id;

  if reset_identity_id is null then
    return;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(reset_identity_id::text || ':auth_session', 0)
  );

  update public.auth_identities
  set password_hash = target_password_hash,
      password_reset_required = false
  where id = reset_identity_id;

  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where auth_sessions.identity_id = reset_identity_id
    and revoked_at is null;

  return query select reset_identity_id;
end;
$$;


--
-- Name: revoke_auth_session(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_auth_session(target_session_hash text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.auth_sessions
  set revoked_at = coalesce(revoked_at, clock_timestamp())
  where session_hash = target_session_hash
    and revoked_at is null;
$$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


--
-- Name: verify_domestic_email_token(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verify_domestic_email_token(target_token_hash text) RETURNS TABLE(identity_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  verification_token_id uuid;
  verified_identity_id uuid;
begin
  select token.id, token.identity_id
  into verification_token_id, verified_identity_id
  from public.auth_email_tokens token
  join public.auth_identities ai on ai.id = token.identity_id
  where token.purpose = 'email_verification'
    and token.token_hash = target_token_hash
    and token.consumed_at is null
    and token.expires_at > clock_timestamp()
    and ai.status = 'pending_verification'
    and ai.email_verified_at is null
  for update of token, ai;

  if verification_token_id is null then
    return;
  end if;

  update public.auth_email_tokens
  set consumed_at = clock_timestamp()
  where id = verification_token_id
    and consumed_at is null;

  update public.auth_identities
  set email_verified_at = clock_timestamp(),
      status = 'active'
  where id = verified_identity_id
    and status = 'pending_verification'
    and email_verified_at is null
  returning auth_identities.id into verified_identity_id;

  if verified_identity_id is null then
    raise exception 'identity_state_changed_during_verification';
  end if;

  return query select verified_identity_id;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id bigint NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.audit_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: auth_email_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_email_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    purpose text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT auth_email_tokens_purpose_check CHECK ((purpose = ANY (ARRAY['email_verification'::text, 'password_reset'::text])))
);


--
-- Name: TABLE auth_email_tokens; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.auth_email_tokens IS 'One-time email verification and password reset token hashes. Raw tokens are never stored.';


--
-- Name: auth_identities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    password_reset_required boolean DEFAULT false NOT NULL,
    email_verified_at timestamp with time zone,
    status text DEFAULT 'pending_verification'::text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT auth_identities_email_lowercase CHECK ((email = lower(email))),
    CONSTRAINT auth_identities_email_not_blank CHECK ((length(TRIM(BOTH FROM email)) > 3)),
    CONSTRAINT auth_identities_password_hash_format CHECK ((password_hash ~~ 'pbkdf2_sha256$%'::text)),
    CONSTRAINT auth_identities_status_check CHECK ((status = ANY (ARRAY['pending_verification'::text, 'active'::text, 'disabled'::text])))
);


--
-- Name: TABLE auth_identities; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.auth_identities IS 'Domestic email/password identities. Existing Supabase users retain their UUID and require email password reset.';


--
-- Name: auth_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    session_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);


--
-- Name: TABLE auth_sessions; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.auth_sessions IS 'Hashed msh_session tokens. Raw session cookies are never stored.';


--
-- Name: deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    developer_id uuid NOT NULL,
    version integer NOT NULL,
    notes text NOT NULL,
    delivery_url text,
    is_current boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT deliveries_version_check CHECK ((version > 0))
);


--
-- Name: demand_attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.demand_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    demand_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    content_type text,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT demand_attachments_size_bytes_check CHECK ((size_bytes >= 0))
);


--
-- Name: demands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.demands (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    budget_min_cents bigint NOT NULL,
    budget_max_cents bigint NOT NULL,
    expected_delivery_date date,
    status public.demand_status DEFAULT 'draft'::public.demand_status NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    project_type text DEFAULT 'other'::text NOT NULL,
    expected_delivery_days integer,
    cooperation_mode text DEFAULT 'fixed_scope'::text NOT NULL,
    review_notes text,
    matched_at timestamp with time zone,
    closed_at timestamp with time zone,
    is_suspended boolean DEFAULT false NOT NULL,
    CONSTRAINT demands_budget_min_cents_check CHECK ((budget_min_cents >= 0)),
    CONSTRAINT demands_check CHECK ((budget_max_cents >= budget_min_cents)),
    CONSTRAINT demands_cooperation_mode_known CHECK ((cooperation_mode = ANY (ARRAY['fixed_scope'::text, 'hourly'::text, 'consulting'::text]))),
    CONSTRAINT demands_description_check CHECK ((char_length(description) >= 20)),
    CONSTRAINT demands_expected_delivery_days_check CHECK (((expected_delivery_days IS NULL) OR (expected_delivery_days > 0))),
    CONSTRAINT demands_positive_budget CHECK (((budget_min_cents > 0) AND (budget_max_cents > 0))),
    CONSTRAINT demands_project_type_known CHECK ((project_type = ANY (ARRAY['ai_app'::text, 'digital_employee'::text, 'mini_program'::text, 'website'::text, 'automation'::text, 'other'::text]))),
    CONSTRAINT demands_title_check CHECK (((char_length(title) >= 4) AND (char_length(title) <= 120)))
);


--
-- Name: COLUMN demands.is_suspended; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.demands.is_suspended IS 'Admin suspension flag. Hides the demand from the public marketplace and blocks new quotes.';


--
-- Name: developer_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.developer_profiles (
    user_id uuid NOT NULL,
    headline text,
    bio text,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    hourly_rate_cents bigint,
    review_status public.review_status DEFAULT 'draft'::public.review_status NOT NULL,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    display_name text,
    city text,
    service_scopes text[] DEFAULT '{}'::text[] NOT NULL,
    starting_price_cents bigint,
    portfolio_title text,
    portfolio_description text,
    portfolio_url text,
    portfolio_image_url text,
    contact text,
    payout_subject_type text,
    payout_subject_name text,
    rejection_reason text,
    CONSTRAINT developer_profiles_hourly_rate_cents_check CHECK (((hourly_rate_cents IS NULL) OR (hourly_rate_cents >= 0))),
    CONSTRAINT developer_profiles_payout_subject_type_check CHECK (((payout_subject_type IS NULL) OR (payout_subject_type = ANY (ARRAY['individual'::text, 'company'::text])))),
    CONSTRAINT developer_profiles_starting_price_cents_check CHECK (((starting_price_cents IS NULL) OR (starting_price_cents >= 0)))
);


--
-- Name: dispute_evidence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dispute_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    submitted_by uuid NOT NULL,
    storage_path text NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: disputes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.disputes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    opened_by uuid NOT NULL,
    reason text NOT NULL,
    requested_resolution text NOT NULL,
    status public.dispute_status DEFAULT 'open'::public.dispute_status NOT NULL,
    resolution_notes text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipient_id uuid NOT NULL,
    actor_id uuid,
    event_key text NOT NULL,
    event_type text NOT NULL,
    title text NOT NULL,
    body text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: order_attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    message_id uuid,
    uploader_id uuid NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    content_type text,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_attachments_size_bytes_check CHECK ((size_bytes >= 0))
);


--
-- Name: order_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_messages_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 5000)))
);


--
-- Name: order_status_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_status_history (
    id bigint NOT NULL,
    order_id uuid NOT NULL,
    from_status public.order_status,
    to_status public.order_status NOT NULL,
    actor_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: order_status_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.order_status_history ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.order_status_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    developer_id uuid NOT NULL,
    demand_id uuid NOT NULL,
    quote_id uuid,
    amount_cents bigint NOT NULL,
    commission_bps integer NOT NULL,
    status public.order_status DEFAULT 'pending_payment'::public.order_status NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    paid_at timestamp with time zone,
    accepted_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_frozen boolean DEFAULT false NOT NULL,
    CONSTRAINT orders_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT orders_check CHECK ((customer_id <> developer_id)),
    CONSTRAINT orders_commission_bps_check CHECK (((commission_bps >= 0) AND (commission_bps <= 10000))),
    CONSTRAINT orders_version_check CHECK ((version >= 0))
);


--
-- Name: COLUMN orders.is_frozen; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.orders.is_frozen IS 'Admin freeze flag. Blocks new order actions only; never alters historical financial records.';


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    provider text NOT NULL,
    platform_payment_no text NOT NULL,
    provider_transaction_id text,
    amount_cents bigint NOT NULL,
    status public.payment_status DEFAULT 'created'::public.payment_status NOT NULL,
    raw_status jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text,
    paid_at timestamp with time zone,
    closed_at timestamp with time zone,
    CONSTRAINT payments_amount_cents_check CHECK ((amount_cents > 0))
);


--
-- Name: product_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_purchases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    buyer_id uuid NOT NULL,
    seller_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    commission_bps integer DEFAULT 1000 NOT NULL,
    status text DEFAULT 'pending_payment'::text NOT NULL,
    delivered_payload text,
    platform_purchase_no text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    CONSTRAINT product_purchases_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT product_purchases_check CHECK ((buyer_id <> seller_id)),
    CONSTRAINT product_purchases_commission_bps_check CHECK (((commission_bps >= 0) AND (commission_bps <= 10000))),
    CONSTRAINT product_purchases_status_check CHECK ((status = ANY (ARRAY['pending_payment'::text, 'paid'::text, 'closed'::text])))
);


--
-- Name: product_secrets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_secrets (
    product_id uuid NOT NULL,
    payload text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seller_id uuid NOT NULL,
    title text NOT NULL,
    summary text NOT NULL,
    description text NOT NULL,
    category text NOT NULL,
    price_cents bigint NOT NULL,
    delivery_type text DEFAULT 'license_or_link'::text NOT NULL,
    status public.product_status DEFAULT 'draft'::public.product_status NOT NULL,
    review_notes text,
    is_suspended boolean DEFAULT false NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT products_description_check CHECK ((char_length(description) >= 20)),
    CONSTRAINT products_price_cents_check CHECK ((price_cents > 0)),
    CONSTRAINT products_summary_check CHECK (((char_length(summary) >= 4) AND (char_length(summary) <= 200))),
    CONSTRAINT products_title_check CHECK (((char_length(title) >= 4) AND (char_length(title) <= 120)))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text,
    avatar_path text,
    phone text,
    is_suspended boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: profit_shares; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profit_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    platform_share_no text NOT NULL,
    developer_amount_cents bigint NOT NULL,
    commission_amount_cents bigint NOT NULL,
    status public.share_status DEFAULT 'pending'::public.share_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profit_shares_commission_amount_cents_check CHECK ((commission_amount_cents >= 0)),
    CONSTRAINT profit_shares_developer_amount_cents_check CHECK ((developer_amount_cents >= 0))
);


--
-- Name: quotes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    demand_id uuid NOT NULL,
    developer_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    delivery_days integer NOT NULL,
    proposal text NOT NULL,
    status public.quote_status DEFAULT 'active'::public.quote_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT quotes_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT quotes_delivery_days_check CHECK ((delivery_days > 0)),
    CONSTRAINT quotes_proposal_check CHECK ((char_length(proposal) >= 20))
);


--
-- Name: refunds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    platform_refund_no text NOT NULL,
    provider_refund_id text,
    amount_cents bigint NOT NULL,
    reason text NOT NULL,
    status public.refund_status DEFAULT 'requested'::public.refund_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT refunds_amount_cents_check CHECK ((amount_cents > 0))
);


--
-- Name: reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    author_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    rating smallint NOT NULL,
    body text,
    is_public boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reviews_check CHECK ((author_id <> subject_id)),
    CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


--
-- Name: supplement_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.supplement_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    parent_order_id uuid NOT NULL,
    child_order_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT supplement_orders_check CHECK ((parent_order_id <> child_order_id))
);


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    user_id uuid NOT NULL,
    role public.app_role NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: auth_email_tokens auth_email_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_email_tokens
    ADD CONSTRAINT auth_email_tokens_pkey PRIMARY KEY (id);


--
-- Name: auth_identities auth_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_identities
    ADD CONSTRAINT auth_identities_pkey PRIMARY KEY (id);


--
-- Name: auth_sessions auth_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_pkey PRIMARY KEY (id);


--
-- Name: deliveries deliveries_order_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliveries
    ADD CONSTRAINT deliveries_order_id_version_key UNIQUE (order_id, version);


--
-- Name: deliveries deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliveries
    ADD CONSTRAINT deliveries_pkey PRIMARY KEY (id);


--
-- Name: demand_attachments demand_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demand_attachments
    ADD CONSTRAINT demand_attachments_pkey PRIMARY KEY (id);


--
-- Name: demands demands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demands
    ADD CONSTRAINT demands_pkey PRIMARY KEY (id);


--
-- Name: developer_profiles developer_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.developer_profiles
    ADD CONSTRAINT developer_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: dispute_evidence dispute_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_pkey PRIMARY KEY (id);


--
-- Name: disputes disputes_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_order_id_key UNIQUE (order_id);


--
-- Name: disputes disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_recipient_id_event_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_recipient_id_event_key_key UNIQUE (recipient_id, event_key);


--
-- Name: order_attachments order_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_attachments
    ADD CONSTRAINT order_attachments_pkey PRIMARY KEY (id);


--
-- Name: order_messages order_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_pkey PRIMARY KEY (id);


--
-- Name: order_status_history order_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_status_history
    ADD CONSTRAINT order_status_history_pkey PRIMARY KEY (id);


--
-- Name: orders orders_demand_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_demand_id_key UNIQUE (demand_id);


--
-- Name: orders orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);


--
-- Name: orders orders_quote_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_quote_id_key UNIQUE (quote_id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: payments payments_platform_payment_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_platform_payment_no_key UNIQUE (platform_payment_no);


--
-- Name: payments payments_provider_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_provider_transaction_id_key UNIQUE (provider_transaction_id);


--
-- Name: product_purchases product_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_purchases
    ADD CONSTRAINT product_purchases_pkey PRIMARY KEY (id);


--
-- Name: product_purchases product_purchases_platform_purchase_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_purchases
    ADD CONSTRAINT product_purchases_platform_purchase_no_key UNIQUE (platform_purchase_no);


--
-- Name: product_secrets product_secrets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_secrets
    ADD CONSTRAINT product_secrets_pkey PRIMARY KEY (product_id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: profit_shares profit_shares_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profit_shares
    ADD CONSTRAINT profit_shares_order_id_key UNIQUE (order_id);


--
-- Name: profit_shares profit_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profit_shares
    ADD CONSTRAINT profit_shares_pkey PRIMARY KEY (id);


--
-- Name: profit_shares profit_shares_platform_share_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profit_shares
    ADD CONSTRAINT profit_shares_platform_share_no_key UNIQUE (platform_share_no);


--
-- Name: quotes quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quotes
    ADD CONSTRAINT quotes_pkey PRIMARY KEY (id);


--
-- Name: refunds refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_pkey PRIMARY KEY (id);


--
-- Name: refunds refunds_platform_refund_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_platform_refund_no_key UNIQUE (platform_refund_no);


--
-- Name: refunds refunds_provider_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_provider_refund_id_key UNIQUE (provider_refund_id);


--
-- Name: reviews reviews_order_id_author_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_order_id_author_id_key UNIQUE (order_id, author_id);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);


--
-- Name: supplement_orders supplement_orders_child_order_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplement_orders
    ADD CONSTRAINT supplement_orders_child_order_id_key UNIQUE (child_order_id);


--
-- Name: supplement_orders supplement_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplement_orders
    ADD CONSTRAINT supplement_orders_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (user_id, role);


--
-- Name: auth_email_tokens_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_email_tokens_expiry_idx ON public.auth_email_tokens USING btree (expires_at) WHERE (consumed_at IS NULL);


--
-- Name: auth_email_tokens_identity_purpose_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_email_tokens_identity_purpose_idx ON public.auth_email_tokens USING btree (identity_id, purpose, created_at DESC);


--
-- Name: auth_email_tokens_one_active_per_identity_purpose_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_email_tokens_one_active_per_identity_purpose_idx ON public.auth_email_tokens USING btree (identity_id, purpose) WHERE (consumed_at IS NULL);


--
-- Name: auth_email_tokens_token_hash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_email_tokens_token_hash_key ON public.auth_email_tokens USING btree (token_hash);


--
-- Name: auth_email_tokens_unconsumed_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_email_tokens_unconsumed_lookup_idx ON public.auth_email_tokens USING btree (purpose, token_hash, expires_at) WHERE (consumed_at IS NULL);


--
-- Name: auth_identities_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_identities_email_key ON public.auth_identities USING btree (email);


--
-- Name: auth_identities_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_identities_status_idx ON public.auth_identities USING btree (status, created_at DESC);


--
-- Name: auth_sessions_active_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_active_lookup_idx ON public.auth_sessions USING btree (session_hash, expires_at) WHERE (revoked_at IS NULL);


--
-- Name: auth_sessions_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_expiry_idx ON public.auth_sessions USING btree (expires_at) WHERE (revoked_at IS NULL);


--
-- Name: auth_sessions_identity_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX auth_sessions_identity_active_idx ON public.auth_sessions USING btree (identity_id, expires_at) WHERE (revoked_at IS NULL);


--
-- Name: auth_sessions_session_hash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX auth_sessions_session_hash_key ON public.auth_sessions USING btree (session_hash);


--
-- Name: deliveries_one_current_per_order; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX deliveries_one_current_per_order ON public.deliveries USING btree (order_id) WHERE is_current;


--
-- Name: payments_one_effective_per_order; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_one_effective_per_order ON public.payments USING btree (order_id) WHERE (status = ANY (ARRAY['created'::public.payment_status, 'pending'::public.payment_status]));


--
-- Name: payments_one_success_per_order; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_one_success_per_order ON public.payments USING btree (order_id) WHERE (status = 'succeeded'::public.payment_status);


--
-- Name: payments_provider_idempotency_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_provider_idempotency_key ON public.payments USING btree (provider, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: product_purchases_buyer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_purchases_buyer_idx ON public.product_purchases USING btree (buyer_id, created_at DESC);


--
-- Name: products_published_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_published_idx ON public.products USING btree (published_at DESC) WHERE ((status = 'published'::public.product_status) AND (is_suspended = false));


--
-- Name: quotes_one_live_per_developer; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX quotes_one_live_per_developer ON public.quotes USING btree (demand_id, developer_id) WHERE (status = ANY (ARRAY['active'::public.quote_status, 'selected'::public.quote_status]));


--
-- Name: auth_identities auth_identities_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER auth_identities_set_updated_at BEFORE UPDATE ON public.auth_identities FOR EACH ROW EXECUTE FUNCTION public.auth_set_updated_at();


--
-- Name: deliveries deliveries_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER deliveries_set_updated_at BEFORE UPDATE ON public.deliveries FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: demands demands_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER demands_set_updated_at BEFORE UPDATE ON public.demands FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: developer_profiles developer_profiles_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER developer_profiles_set_updated_at BEFORE UPDATE ON public.developer_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: disputes disputes_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER disputes_set_updated_at BEFORE UPDATE ON public.disputes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: order_messages order_messages_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_messages_set_updated_at BEFORE UPDATE ON public.order_messages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: orders orders_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER orders_set_updated_at BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: payments payments_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payments_set_updated_at BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: product_secrets product_secrets_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER product_secrets_set_updated_at BEFORE UPDATE ON public.product_secrets FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: products products_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER products_set_updated_at BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: profiles profiles_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_set_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: profit_shares profit_shares_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profit_shares_set_updated_at BEFORE UPDATE ON public.profit_shares FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: quotes quotes_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER quotes_set_updated_at BEFORE UPDATE ON public.quotes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: refunds refunds_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER refunds_set_updated_at BEFORE UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: reviews reviews_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reviews_set_updated_at BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: audit_logs audit_logs_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id);


--
-- Name: auth_email_tokens auth_email_tokens_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_email_tokens
    ADD CONSTRAINT auth_email_tokens_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.auth_identities(id) ON DELETE CASCADE;


--
-- Name: auth_sessions auth_sessions_identity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_sessions
    ADD CONSTRAINT auth_sessions_identity_id_fkey FOREIGN KEY (identity_id) REFERENCES public.auth_identities(id) ON DELETE CASCADE;


--
-- Name: deliveries deliveries_developer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliveries
    ADD CONSTRAINT deliveries_developer_id_fkey FOREIGN KEY (developer_id) REFERENCES public.profiles(id);


--
-- Name: deliveries deliveries_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deliveries
    ADD CONSTRAINT deliveries_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: demand_attachments demand_attachments_demand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demand_attachments
    ADD CONSTRAINT demand_attachments_demand_id_fkey FOREIGN KEY (demand_id) REFERENCES public.demands(id) ON DELETE CASCADE;


--
-- Name: demand_attachments demand_attachments_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demand_attachments
    ADD CONSTRAINT demand_attachments_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.profiles(id);


--
-- Name: demands demands_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demands
    ADD CONSTRAINT demands_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.profiles(id);


--
-- Name: developer_profiles developer_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.developer_profiles
    ADD CONSTRAINT developer_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: dispute_evidence dispute_evidence_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE CASCADE;


--
-- Name: dispute_evidence dispute_evidence_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.profiles(id);


--
-- Name: disputes disputes_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.profiles(id);


--
-- Name: disputes disputes_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- Name: disputes disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.profiles(id);


--
-- Name: notifications notifications_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id);


--
-- Name: notifications notifications_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.profiles(id);


--
-- Name: order_attachments order_attachments_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_attachments
    ADD CONSTRAINT order_attachments_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.order_messages(id) ON DELETE CASCADE;


--
-- Name: order_attachments order_attachments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_attachments
    ADD CONSTRAINT order_attachments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_attachments order_attachments_uploader_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_attachments
    ADD CONSTRAINT order_attachments_uploader_id_fkey FOREIGN KEY (uploader_id) REFERENCES public.profiles(id);


--
-- Name: order_messages order_messages_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: order_messages order_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_messages
    ADD CONSTRAINT order_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.profiles(id);


--
-- Name: order_status_history order_status_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_status_history
    ADD CONSTRAINT order_status_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id);


--
-- Name: order_status_history order_status_history_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_status_history
    ADD CONSTRAINT order_status_history_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;


--
-- Name: orders orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.profiles(id);


--
-- Name: orders orders_demand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_demand_id_fkey FOREIGN KEY (demand_id) REFERENCES public.demands(id);


--
-- Name: orders orders_developer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_developer_id_fkey FOREIGN KEY (developer_id) REFERENCES public.profiles(id);


--
-- Name: orders orders_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.quotes(id);


--
-- Name: payments payments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- Name: product_purchases product_purchases_buyer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_purchases
    ADD CONSTRAINT product_purchases_buyer_id_fkey FOREIGN KEY (buyer_id) REFERENCES public.profiles(id);


--
-- Name: product_purchases product_purchases_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_purchases
    ADD CONSTRAINT product_purchases_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id);


--
-- Name: product_purchases product_purchases_seller_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_purchases
    ADD CONSTRAINT product_purchases_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.profiles(id);


--
-- Name: product_secrets product_secrets_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_secrets
    ADD CONSTRAINT product_secrets_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;


--
-- Name: products products_seller_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_seller_id_fkey FOREIGN KEY (seller_id) REFERENCES public.profiles(id);


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES public.auth_identities(id) ON DELETE CASCADE;


--
-- Name: profit_shares profit_shares_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profit_shares
    ADD CONSTRAINT profit_shares_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- Name: profit_shares profit_shares_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profit_shares
    ADD CONSTRAINT profit_shares_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id);


--
-- Name: quotes quotes_demand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quotes
    ADD CONSTRAINT quotes_demand_id_fkey FOREIGN KEY (demand_id) REFERENCES public.demands(id) ON DELETE CASCADE;


--
-- Name: quotes quotes_developer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.quotes
    ADD CONSTRAINT quotes_developer_id_fkey FOREIGN KEY (developer_id) REFERENCES public.profiles(id);


--
-- Name: refunds refunds_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- Name: refunds refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id);


--
-- Name: reviews reviews_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id);


--
-- Name: reviews reviews_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id);


--
-- Name: reviews reviews_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.profiles(id);


--
-- Name: supplement_orders supplement_orders_child_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplement_orders
    ADD CONSTRAINT supplement_orders_child_order_id_fkey FOREIGN KEY (child_order_id) REFERENCES public.orders(id);


--
-- Name: supplement_orders supplement_orders_parent_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.supplement_orders
    ADD CONSTRAINT supplement_orders_parent_order_id_fkey FOREIGN KEY (parent_order_id) REFERENCES public.orders(id);


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

SET check_function_bodies = true;
