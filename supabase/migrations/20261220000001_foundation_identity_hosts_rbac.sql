-- =============================================================================
-- Joinio Migration 0001: Foundation — Identity, Platform Operators, Hosts,
-- Follows, Relational Permissions, Memberships, Invitations & Immutable Audit
-- =============================================================================
-- Implements approved architecture from database_architecture_redesign.md:
--   - Normalized relational RBAC (permissions + role defaults + member overrides)
--   - Single active Owner & singleton Stripe holder invariants on host_memberships
--   - Decision F-2 email privacy (login emails remain exclusively in auth.users)
--   - Immutability trigger on host_audit_logs
--   - 2026 Supabase PostgREST explicit-grant posture + non-exposed private schema
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Private Security Schema & Domain Enums
-- -----------------------------------------------------------------------------

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create type public.platform_operator_role as enum (
  'super_admin',
  'ops',
  'finance',
  'moderator'
);

create type public.activity_category_scope as enum ('event', 'class', 'both');

create type public.host_type as enum (
  'individual',
  'business',
  'studio',
  'group',
  'charity',
  'organisation'
);

create type public.activity_focus as enum ('events', 'classes', 'both');

create type public.host_color as enum (
  'ember',
  'lagoon',
  'moss',
  'plum',
  'cobalt',
  'saffron'
);

create type public.host_status as enum ('active', 'suspended', 'closed');

create type public.host_role as enum ('owner', 'admin', 'manager', 'staff');

-- Separate enum prevents Owner ever being invited via host_invitations.
create type public.invitable_role as enum ('admin', 'manager', 'staff');

create type public.membership_status as enum ('active', 'suspended', 'removed');

create type public.permission_override_effect as enum ('grant', 'revoke');

create type public.invitation_status as enum (
  'pending',
  'accepted',
  'declined',
  'revoked',
  'expired'
);

create type public.audit_actor_type as enum (
  'user',
  'platform_operator',
  'stripe_webhook',
  'system'
);

-- -----------------------------------------------------------------------------
-- 2. Shared Private Trigger & Validation Helpers
-- -----------------------------------------------------------------------------

create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Append-only ledger/audit guard: blocks UPDATE and DELETE at database level.
create or replace function private.forbid_row_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% on %.% is forbidden (immutable append-only record).',
    tg_op, tg_table_schema, tg_table_name
    using errcode = '42501';
end;
$$;

create or replace function private.is_valid_timezone(p_tz text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_tz is not null
     and exists (
       select 1
       from pg_catalog.pg_timezone_names tz
       where tz.name = p_tz
     );
$$;

-- -----------------------------------------------------------------------------
-- 3. Identity, Operators & Discovery Reference Tables
-- -----------------------------------------------------------------------------

-- 3.1 Profiles (1:1 auth.users extension; login email stays strictly in auth.users)
create table public.profiles (
  id                  uuid primary key references auth.users (id) on delete cascade,
  full_name           text not null,
  avatar_storage_path text,
  default_city        text not null default '',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint profiles_full_name_len_chk check (
    char_length(trim(full_name)) between 2 and 80
  ),
  constraint profiles_default_city_len_chk check (
    char_length(default_city) <= 60
  ),
  constraint profiles_avatar_path_len_chk check (
    avatar_storage_path is null or char_length(avatar_storage_path) between 1 and 1024
  )
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(split_part(coalesce(new.email, ''), '@', 1)), ''),
    'Joinio Member'
  );
  if char_length(v_name) < 2 then
    v_name := 'Joinio Member';
  elsif char_length(v_name) > 80 then
    v_name := left(v_name, 80);
  end if;

  insert into public.profiles (id, full_name)
  values (new.id, v_name)
  on conflict (id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- 3.2 Platform Operators (Joinio internal staff; never inferred from JWT user_metadata)
create table public.platform_operators (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       public.platform_operator_role not null,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint platform_operators_user_unique unique (user_id)
);

create index platform_operators_active_role_idx
  on public.platform_operators (role, user_id)
  where is_active;

create trigger platform_operators_set_updated_at
  before update on public.platform_operators
  for each row execute function private.set_updated_at();

-- 3.3 Discovery Categories (Events, Classes, External Listings)
create table public.categories (
  id         smallint generated always as identity primary key,
  slug       text not null,
  name       text not null,
  kind_scope public.activity_category_scope not null,
  sort_order integer not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint categories_slug_unique unique (slug),
  constraint categories_name_unique unique (name),
  constraint categories_slug_format_chk check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
  constraint categories_name_len_chk check (char_length(trim(name)) between 2 and 60)
);

create index categories_active_sort_idx
  on public.categories (kind_scope, sort_order, name)
  where is_active;

create trigger categories_set_updated_at
  before update on public.categories
  for each row execute function private.set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Multi-Tenant Hosts, Follows, Permissions, Memberships, Invites & Audit
-- -----------------------------------------------------------------------------

-- 4.1 Hosts (Multi-tenant organization root + public profile)
create table public.hosts (
  id                 bigint generated always as identity primary key,
  public_id          uuid not null default gen_random_uuid(),
  handle             text not null,
  name               text not null,
  host_type          public.host_type not null,
  activity_focus     public.activity_focus not null,
  color              public.host_color not null default 'ember',
  logo_storage_path  text,
  cover_storage_path text,
  description        text not null default '',
  city               text not null default '',
  suburb             text not null default '',
  street_address     text not null default '',
  timezone           text not null default 'UTC',
  website            text not null default '',
  instagram          text not null default '',
  public_email       text not null default '',
  status             public.host_status not null default 'active',
  created_by         uuid not null references public.profiles (id) on delete restrict,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  constraint hosts_public_id_unique unique (public_id),
  constraint hosts_handle_unique unique (handle),
  constraint hosts_handle_format_chk check (
    handle ~ '^[a-z0-9](?:[a-z0-9-]{1,28})[a-z0-9]$'
    and handle not like '%--%'
    and handle not in (
      'account', 'admin', 'api', 'app', 'events', 'explore', 'help', 'home',
      'host', 'hosts', 'invite', 'joinio', 'manage', 'new', 'reset-password',
      'settings', 'signin', 'signup', 'support'
    )
  ),
  constraint hosts_name_len_chk check (char_length(trim(name)) between 2 and 80),
  constraint hosts_description_len_chk check (char_length(description) <= 600),
  constraint hosts_city_len_chk check (char_length(city) <= 60),
  constraint hosts_suburb_len_chk check (char_length(suburb) <= 60),
  constraint hosts_street_address_len_chk check (char_length(street_address) <= 160),
  constraint hosts_logo_path_len_chk check (
    logo_storage_path is null or char_length(logo_storage_path) between 1 and 1024
  ),
  constraint hosts_cover_path_len_chk check (
    cover_storage_path is null or char_length(cover_storage_path) between 1 and 1024
  ),
  constraint hosts_instagram_chk check (
    instagram = '' or instagram ~ '^[A-Za-z0-9._]{1,30}$'
  ),
  constraint hosts_public_email_chk check (
    public_email = '' or public_email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
  ),
  constraint hosts_website_chk check (
    website = '' or website ~* '^https?://'
  )
);

-- Validate IANA timezone on write (cannot live in CHECK because pg_timezone_names is STABLE).
create or replace function private.validate_host_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_valid_timezone(new.timezone) then
    raise exception 'Invalid host timezone: %', new.timezone using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger hosts_validate_timezone
  before insert or update of timezone on public.hosts
  for each row execute function private.validate_host_timezone();

create trigger hosts_set_updated_at
  before update on public.hosts
  for each row execute function private.set_updated_at();

create index hosts_created_by_idx on public.hosts (created_by);
create index hosts_discovery_place_idx
  on public.hosts (lower(city), lower(suburb))
  where status = 'active';

-- 4.2 Host Follows (User <-> Host M:N)
create table public.host_follows (
  host_id    bigint not null references public.hosts (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),

  primary key (host_id, user_id)
);

create index host_follows_user_created_idx
  on public.host_follows (user_id, created_at desc);

-- 4.3 Relational Permission Catalog & Role Defaults
create table public.permissions (
  key          text primary key,
  category     text not null,
  is_grantable boolean not null,
  is_singleton boolean not null default false,
  description  text not null,

  constraint permissions_key_format_chk check (key ~ '^[a-z]+\.[a-z_]+$'),
  constraint permissions_singleton_not_grantable_chk check (
    not is_singleton or not is_grantable
  )
);

create table public.host_role_default_permissions (
  role           public.host_role not null,
  permission_key text not null references public.permissions (key) on delete cascade,

  primary key (role, permission_key)
);

create index host_role_default_permissions_perm_idx
  on public.host_role_default_permissions (permission_key);

-- 4.4 Host Memberships
create table public.host_memberships (
  id                         bigint generated always as identity primary key,
  host_id                    bigint not null references public.hosts (id) on delete cascade,
  user_id                    uuid not null references public.profiles (id) on delete cascade,
  role                       public.host_role not null,
  status                     public.membership_status not null default 'active',
  is_payment_settings_holder boolean not null default false,
  invited_by                 uuid references public.profiles (id) on delete set null,
  joined_at                  timestamptz not null default now(),
  updated_at                 timestamptz not null default now(),
  removed_at                 timestamptz,

  constraint host_memberships_id_host_uidx unique (id, host_id),
  constraint host_memberships_owner_active_chk check (
    role <> 'owner' or status = 'active'
  ),
  constraint host_memberships_payment_holder_live_chk check (
    not is_payment_settings_holder or status <> 'removed'
  ),
  constraint host_memberships_removed_at_chk check (
    (status = 'removed' and removed_at is not null)
    or (status <> 'removed' and removed_at is null)
  )
);

create trigger host_memberships_set_updated_at
  before update on public.host_memberships
  for each row execute function private.set_updated_at();

create index host_memberships_host_id_idx on public.host_memberships (host_id);
create index host_memberships_user_status_idx on public.host_memberships (user_id, status);
create index host_memberships_invited_by_idx
  on public.host_memberships (invited_by)
  where invited_by is not null;

create unique index host_memberships_live_unique_uidx
  on public.host_memberships (host_id, user_id)
  where status <> 'removed';

create unique index host_memberships_one_owner_uidx
  on public.host_memberships (host_id)
  where role = 'owner' and status = 'active';

create unique index host_memberships_one_payment_holder_uidx
  on public.host_memberships (host_id)
  where is_payment_settings_holder;

-- 4.5 Relational Per-Member Permission Overrides
create table public.host_membership_permission_overrides (
  membership_id  bigint not null references public.host_memberships (id) on delete cascade,
  permission_key text not null references public.permissions (key) on delete restrict,
  effect         public.permission_override_effect not null,
  updated_by     uuid not null references public.profiles (id) on delete restrict,
  updated_at     timestamptz not null default now(),

  primary key (membership_id, permission_key)
);

create index host_membership_perm_overrides_perm_idx
  on public.host_membership_permission_overrides (permission_key);
create index host_membership_perm_overrides_updated_by_idx
  on public.host_membership_permission_overrides (updated_by);

create trigger host_membership_perm_overrides_set_updated_at
  before update on public.host_membership_permission_overrides
  for each row execute function private.set_updated_at();

-- Enforce that overrides can never target Owners or non-grantable/singleton permissions.
create or replace function private.validate_permission_override()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_role      public.host_role;
  v_grantable boolean;
begin
  select m.role into v_role
  from public.host_memberships m
  where m.id = new.membership_id;

  if not found then
    raise exception 'Target membership not found.' using errcode = '23503';
  end if;

  if v_role = 'owner' then
    raise exception 'Owner memberships cannot carry individual permission overrides.'
      using errcode = '23514';
  end if;

  select p.is_grantable into v_grantable
  from public.permissions p
  where p.key = new.permission_key;

  if not coalesce(v_grantable, false) then
    raise exception 'Permission % cannot be granted or revoked via overrides.', new.permission_key
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger host_membership_perm_overrides_validate
  before insert or update on public.host_membership_permission_overrides
  for each row execute function private.validate_permission_override();

-- 4.6 Host Invitations
create table public.host_invitations (
  id           bigint generated always as identity primary key,
  host_id      bigint not null references public.hosts (id) on delete cascade,
  email        text not null,
  role         public.invitable_role not null,
  status       public.invitation_status not null default 'pending',
  token_hash   text not null,
  invited_by   uuid not null references public.profiles (id) on delete restrict,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  responded_at timestamptz,
  responded_by uuid references public.profiles (id) on delete set null,

  constraint host_invitations_token_hash_unique unique (token_hash),
  constraint host_invitations_email_format_chk check (
    email = lower(trim(email))
    and email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
  ),
  constraint host_invitations_expiry_chk check (expires_at > created_at),
  constraint host_invitations_response_chk check (
    (status = 'pending' and responded_at is null and responded_by is null)
    or status <> 'pending'
  )
);

create unique index host_invitations_pending_email_uidx
  on public.host_invitations (host_id, lower(email))
  where status = 'pending';

create index host_invitations_host_created_idx
  on public.host_invitations (host_id, created_at desc);

create index host_invitations_pending_recipient_idx
  on public.host_invitations (lower(email), expires_at)
  where status = 'pending';

create index host_invitations_invited_by_idx on public.host_invitations (invited_by);
create index host_invitations_responded_by_idx
  on public.host_invitations (responded_by)
  where responded_by is not null;

-- 4.7 Immutable Host Audit Logs (ON DELETE RESTRICT aligns DDL with immutability trigger)
create table public.host_audit_logs (
  id            bigint generated always as identity primary key,
  host_id       bigint not null references public.hosts (id) on delete restrict,
  actor_type    public.audit_actor_type not null,
  actor_user_id uuid references public.profiles (id) on delete restrict,
  action        text not null,
  entity_type   text not null,
  entity_id     text not null,
  summary       text not null,
  metadata      jsonb not null default '{}',
  created_at    timestamptz not null default now(),

  constraint host_audit_logs_actor_user_chk check (
    actor_type <> 'user' or actor_user_id is not null
  ),
  constraint host_audit_logs_action_chk check (action ~ '^[a-z][a-z_]*\.[a-z_]+$'),
  constraint host_audit_logs_summary_len_chk check (char_length(summary) between 1 and 240),
  constraint host_audit_logs_metadata_obj_chk check (jsonb_typeof(metadata) = 'object')
);

create trigger host_audit_logs_immutable
  before update or delete on public.host_audit_logs
  for each row execute function private.forbid_row_mutation();

create index host_audit_logs_host_recent_idx
  on public.host_audit_logs (host_id, created_at desc, id desc);
create index host_audit_logs_actor_idx
  on public.host_audit_logs (actor_user_id)
  where actor_user_id is not null;
create index host_audit_logs_entity_idx
  on public.host_audit_logs (host_id, entity_type, entity_id);

-- -----------------------------------------------------------------------------
-- 5. Seed Canonical Permission Catalog & Confirmed Baseline Defaults
-- -----------------------------------------------------------------------------
-- Confirmed PO baseline (2026-12-09 / permissions.ts):
--   - Module 1 confirmed action keys (9): workspace.view, profile.edit, settings.edit,
--     team.view, team.invite, team.manage, team.permissions, schedule.manage, payments.settings.
--   - Owner gets all non-singleton permissions; Admin, Manager, and Staff remain strictly at
--     confirmed safe minimums (workspace.view, team.view) pending explicit PO confirmation.
--   - Singleton payments.settings is strictly separate from other financial permissions
--     (finance.view, payments.manual_confirm, refunds.manage, reports.view).
--   - policies.manage & restrictions.manage workflows stay dormant until PO approval.
-- -----------------------------------------------------------------------------

insert into public.permissions (key, category, is_grantable, is_singleton, description) values
  ('workspace.view',           'workspace', false, false, 'Open the host workspace (base capability for active members)'),
  ('team.permissions',         'team',      false, false, 'Change member roles, per-member overrides, and Stripe holder (Owner-exclusive)'),
  ('payments.settings',        'finance',   false, true,  'Configure Stripe Standard Connect and manual Cash/PayID instructions (singleton; separate from financial reports/refunds)'),
  ('profile.edit',             'workspace', true,  false, 'Edit host public name, handle, description, media, location, and links'),
  ('settings.edit',            'workspace', true,  false, 'Change host type, activity focus, colour, and timezone'),
  ('team.view',                'team',      true,  false, 'View team roster names and roles (emails stay Owner-only per Decision F-2)'),
  ('team.invite',              'team',      true,  false, 'Send and revoke team invitations'),
  ('team.manage',              'team',      true,  false, 'Suspend, reactivate, or remove non-Owner members and inspect access history'),
  ('schedule.manage',          'schedule',  true,  false, 'Create and cancel schedule sessions (Module 1/2 compatibility action)'),
  ('events.manage',            'events',    true,  false, 'Create, edit, publish, and cancel host events'),
  ('tickets.manage',           'events',    true,  false, 'Configure event ticket types, Early Bird pricing, and tier capacity'),
  ('classes.manage',           'classes',   true,  false, 'Create and edit recurring class series, slots, and individual sessions'),
  ('bookings.view',            'bookings',  true,  false, 'View session/event participant rosters and bookings'),
  ('bookings.manage',          'bookings',  true,  false, 'Cancel participant bookings on the host side'),
  ('attendance.record',        'bookings',  true,  false, 'Record optional participant check-in, no-show, or excused attendance'),
  ('payments.manual_confirm',  'finance',   true,  false, 'Confirm receipt of Cash or PayID manual booking payments'),
  ('refunds.manage',           'finance',   true,  false, 'Issue and review full or partial Stripe and manual refunds'),
  ('discounts.manage',         'marketing', true,  false, 'Create and manage host-funded discount codes'),
  ('passes.manage',            'classes',   true,  false, 'Create and configure host class-pass products and issue credit adjustments'),
  ('policies.manage',          'policies',  true,  false, 'Draft host no-show policies (approval/activation workflows gated pending PO approval)'),
  ('restrictions.manage',      'policies',  true,  false, 'Manage manual host-specific participant restrictions (automated triggers gated pending PO approval)'),
  ('reports.view',             'reports',   true,  false, 'View operational booking, attendance, and utilisation dashboards'),
  ('finance.view',             'finance',   true,  false, 'View host revenue summaries, fee snapshots, and offline fee balances');

-- Owner starting defaults (everything except singleton payments.settings which lives on host_memberships)
insert into public.host_role_default_permissions (role, permission_key)
select 'owner'::public.host_role, key
from public.permissions
where is_singleton = false;

-- Admin / Manager / Staff confirmed safe minimum defaults pending PO sign-off
insert into public.host_role_default_permissions (role, permission_key)
values
  ('admin',   'workspace.view'),
  ('admin',   'team.view'),
  ('manager', 'workspace.view'),
  ('manager', 'team.view'),
  ('staff',   'workspace.view'),
  ('staff',   'team.view');

commit;
