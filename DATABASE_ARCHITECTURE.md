# Joinio — Complete Database Architecture & Schema Review

> **Status:** SQL migrations ([0001](./supabase/migrations/20261220000001_foundation_identity_hosts_rbac.sql) – [0006](./supabase/migrations/20261221000002_module2_audit_corrections.sql)) + verification suites ([01_architecture_verification.sql](./supabase/tests/01_architecture_verification.sql), [02_module2_events_classes.sql](./supabase/tests/02_module2_events_classes.sql)) were previously executed against a clean local **PostgreSQL 19.0** (`embedded-postgres`) instance. Forward migrations **[0007](./supabase/migrations/20261224000001_module3_audit_reconciliation.sql)** (plus [03_module3_audit_reconciliation.sql](./supabase/tests/03_module3_audit_reconciliation.sql)) and **[0008](./supabase/migrations/20261225000001_module5_host_operations.sql)** **have not yet been executed against PostgreSQL or Supabase** (`psql`, `supabase`, and `docker` are absent on this host). The React application now implements Modules 1 through 5 locally via `MockBackend` (`DB_VERSION = 11`, browser `localStorage` test-mode simulation), accompanied by **unwired** Deno Edge Function scaffolds under [supabase/functions/](./supabase/functions/).
> **Production Readiness:** **NOT production-ready yet.** Unresolved Product-Owner business rules remain open (`zero_net_discount_policy`, host-initiated cancellations, automatic credit restoration vs. forfeiture on cancellation, Cash/PayID and Stripe hold TTLs, role defaults beyond `workspace.view`/`team.view`, non-`AUD`/class/pass fees, offline fee invoicing, refund fee retention, automated no-show policy approval). Native `pgtap` has not run, forward migrations `0007` and `0008` have not been executed in Postgres, and neither live Supabase (`supabase db push`, `supabase test db`, Auth, Storage) nor real Stripe Standard Connect credentials/webhooks have been configured or executed end-to-end.
> **Scope:** Accounts, Multi-Tenant Hosts, Relational RBAC (`23` permissions wired), Events & Early Bird Ticketing, Recurring Classes & Class Passes (`passes.manage`), Public Discovery, Stripe Standard Connect (`DEMO` test-mode simulation + unwired Edge Function scaffolds), Cash/PayID Manual Payments, Fixed AUD Event Platform Fees, Host/Platform Discounts, Host Booking Rosters (`bookings.view`), Optional Attendance (`attendance.record`), Dormant No-Show Policies (`policies.manage`), Manual Participant Restrictions (`restrictions.manage`), Deduplicated In-App Notifications, Non-Financial Operational Reporting (`reports.view`), and Financial Reporting (`finance.view`).

---

## Quick Reviewer Checklist (For Peer / Friend Check)

When reviewing this architecture and the SQL migrations, check these core areas:

1. **Zero Redundant / Useless Tables (35 Total):** Every table has a distinct lifecycle, constraint set, and ownership model. Auth stays in `auth.users`; summaries/dashboards query indexed transactional rows via views/RPCs (no duplicate summary tables).
2. **Honest 1NF / 2NF / 3NF / BCNF Normalization:** Every table is audited against BCNF/3NF, with every intentional denormalization (such as lock-protected counters `quantity_allocated`, `spots_allocated`, `total_allocated`, `credits_remaining_cached`, `redemptions_count` and purchase-time financial snapshots) documented with its enforcement mechanism.
3. **No Invented Unconfirmed Rules:** Confirmed Event platform fees (`$0 / $0.15 / $0.50` fixed per ticket in `AUD`), optional-only attendance, strict `payments.settings` isolation, and owner-only fallback/defaults are enforced; unresolved PO parameters (Admin/Manager/Staff defaults beyond `workspace.view` & `team.view`, non-`AUD`/pre-vs-post-discount/refund fee rules, Cash/PayID auto-expiry TTL, Stripe hold TTLs, no-show activation thresholds, partial-use refund math) stay parameterized or DB-guarded — zero invented defaults.
4. **Hard Cross-Tenant Isolation:** Composite foreign keys like `(event_id, host_id)`, `(class_session_id, host_id)`, `(pass_product_id, host_id)`, and `(payment_id, host_id)` prevent cross-host leaks even inside privileged scripts.
5. **Transaction & Concurrency Safety:** Global 16-table lock order (`ORDER BY id ASC` for multi-row locks), Stripe API calls outside DB locks, late-webhook oversell recovery, and append-only triggers on `host_audit_logs`, `class_credit_ledger_entries`, and `stripe_webhook_events`.
6. **2026 Supabase Security Posture:** `REVOKE ALL ... FROM PUBLIC, anon, authenticated` followed by narrow explicit grants, role-separated `TO anon` / `TO authenticated` RLS (`TO anon` never invokes `private.*` helpers), zero `user_metadata` authorization checks, and `SET search_path = ''` on every `SECURITY DEFINER` function.

---

## 0. Repository & Source-of-Truth Baseline

### What Was Inspected
1. **Repository Codebase (through Module 5):** [README.md](./README.md), [package.json](./package.json), [App.tsx](./src/App.tsx), [queries.ts](./src/lib/queries.ts), [labels.ts](./src/lib/labels.ts), [pricing.ts](./src/lib/pricing.ts), backend files ([types.ts](./src/lib/backend/types.ts), [permissions.ts](./src/lib/backend/permissions.ts), [mockBackend.ts](./src/lib/backend/mockBackend.ts), [seed.ts](./src/lib/backend/seed.ts), [index.ts](./src/lib/backend/index.ts)), Module 1–5 UI pages (`Explore`, `EventDetail`, `ClassDetailPublic`, `ExternalEventDetail`, `HostPublicProfile`, `BookingConfirmation`, `EventEditor`, `ClassDetail`, `Bookings`, `Restrictions`, `Reports`, `Payments`, `Discounts`, `Team`, `HostWorkspaceLayout`, `NotificationsBell`, `Badge`), SQL migrations `0001`–`0008` (`51` enums, `35` base tables, `5` `SECURITY INVOKER` views, `48` public RPCs across migrations `0004`–`0008`, `23` seeded permission keys), SQL suites `01`–`03`, unwired Edge Function scaffolds (`supabase/functions/`), and all **103** automated Vitest specs across 7 files ([validation.test.ts](./src/lib/validation.test.ts): 4, [timezone.test.ts](./src/lib/timezone.test.ts): 5, [module2.test.ts](./src/lib/backend/module2.test.ts): 12, [module3.test.ts](./src/lib/backend/module3.test.ts): 17, [module4.test.ts](./src/lib/backend/module4.test.ts): 11, [module5.test.ts](./src/lib/backend/module5.test.ts): 7, [mockBackend.test.ts](./src/lib/backend/mockBackend.test.ts): 47).
2. **Superseded Reference Removed:** The early 7-table draft migration (`20261214000001_initial_schema.sql`) was replaced by migrations `0001`–`0004`, later extended by Module 2 (`0005`, `0006`), Module 3 reconciliation (`0007`), and Module 5 host operations (`0008`).
3. **Database Execution, Edge Functions & Local Runtime Status:** Local `supabase` CLI, `psql`, and `docker` are absent on this host, and neither `@supabase/supabase-js` nor `stripe` is installed in `package.json`. Previously, migrations `0001`–`0006` + test suites `01`–`02` ran against a clean local **PostgreSQL 19.0** (`embedded-postgres`) database with a Supabase `auth` schema test harness. Forward migrations `0007` ([20261224000001_module3_audit_reconciliation.sql](./supabase/migrations/20261224000001_module3_audit_reconciliation.sql)), [03_module3_audit_reconciliation.sql](./supabase/tests/03_module3_audit_reconciliation.sql), and `0008` ([20261225000001_module5_host_operations.sql](./supabase/migrations/20261225000001_module5_host_operations.sql)), plus all 5 Edge Function files under `supabase/functions/`, are **not executed** in this environment. The React app runs strictly on browser `localStorage` via `MockBackend` (`DB_VERSION = 11`, with best-effort `navigator.locks` same-origin serialization; **not** transactional ACID across tabs or devices).

### Honesty Boundary on External Specs
The standalone *Joinio Product Requirements and Functional Specification* and later written product-owner clarification memos covering Modules 2+ are **not stored inside this repository**; the repository preserves Module 1 code, brief section citations (`§4.3`, `§4.7`, `§5.2`), and explicit `2026-12-09` PO decision notes (`Permissions`, `Stripe settings single-holder`, `Decision E-1`, `Decision F-2`), alongside the functional scope defined for the redesign. Accordingly, every rule below is separated into **Confirmed Requirements**, **Proposed Technical Decisions**, and **Unresolved Product-Owner Decisions** — **zero prices, fee amounts, cutoffs, strike thresholds, or unconfirmed marketplace/subscription settlement rules are invented**.

---

## 1. Critique of the Replaced 7-Table Draft & Mock Layer

Why extending the early 7-table `activities` draft fails for the complete Joinio release:

| Area | Limitation in Early 7-Table Draft | Impact on Complete Joinio Product |
| --- | --- | --- |
| **Events vs. Classes vs. External** | Merged one-off `event` and recurring `class` into one flat `activities` table with one `capacity` and zero pricing or recurrence columns. | Could not support multi-tier `event_ticket_types`, Early Bird pricing windows, tier inventory, recurring `class_series` schedules vs. session exceptions, class pass eligibility, or off-platform `external_event_listings`. |
| **Bookings & Quantities** | Modeled `1 user : 1 activity` with binary `confirmed \| cancelled`. | Could not support ticket quantities (`> 1`), multiple ticket tiers per order, checkout holds (`pending_payment` TTL), itemized financial/fee snapshots, or attendance tracking. |
| **Payment / Refund Decoupling** | Zero payment, refund, webhook, manual Cash/PayID, or platform fee tables. | Could not support Stripe Standard Connect onboarding, retryable `payments`, partial/multiple `refunds`, idempotent `stripe_webhook_events`, or `offline_platform_fee_records`. |
| **Permissions as Enum Arrays** | `granted_permissions[]` and `revoked_permissions[]` on `host_memberships` plus hardcoded `CHECK (<@ array[...])` and `immutable` SQL `CASE` defaults. | Violated atomic 1NF modeling; adding Module 2–5 permissions forced DDL `ALTER TYPE` rewrites; unresolved role defaults could not be configured cleanly as relational data. |
| **No Platform Operator Layer** | Only `anon`, `authenticated`, and `service_role` existed. | No auditable DB identity for Joinio staff approving `host_no_show_policies`, moderating `external_event_listings`, issuing `platform`-funded `discount_codes`, or settling `offline_platform_fee_records`. |
| **Media Payloads** | Inline Base64 data URLs (`<= 500,000` chars) in database text columns. | Caused Postgres TOAST bloat and multi-megabyte feed payloads; production moves uploaded assets to Supabase Storage object paths (`*_storage_path`). |
| **DST & Discovery Taxonomies** | Free-text `city`/`suburb`/`location`, no `categories` table, no IANA `timezone`. | Broke recurring class wall-clock times across daylight savings transitions and weakened category/city/suburb discovery filtering. |
| **Audit & Ledger Immutability** | Unstructured `detail` text (`"+profile.edit"`) and no `UPDATE`/`DELETE` immutability trigger. | Lacked structured entity pointers (`entity_type`, `entity_id`, `metadata`) and DB-level tamper protection. |

---

## 2. Requirements Separation: Confirmed vs. Proposed vs. Unresolved

### 2.1 Confirmed Requirements
1. **Unified Identity, Multi-Context Separation:** Single auth account (`auth.users`) + `public.profiles` for both participant bookings and host memberships; personal space and host workspaces remain distinct.
2. **Host Creation & Profile Structure:** Six host types (`individual`, `business`, `studio`, `group`, `charity`, `organisation`), three focuses (`events`, `classes`, `both`), six workspace colour tokens, unique reserved-word-checked slug `handle` (`3–30` chars), creator automatically becomes initial active `owner` and initial `payments.settings` holder.
3. **Permission-Driven Host RBAC (PO Decision `2026-12-09` + Reconciliation):** Actions are permission-driven rather than role-only. `owner` has full access (including `team.permissions`), cannot be suspended/removed, and can customize non-owner members via `grant` / `revoke` overrides. `admin`, `manager`, and `staff` default strictly to `workspace.view` and `team.view` only until further defaults are explicitly signed off.
4. **Singleton & Isolated Stripe Settings Permission (PO Decision `2026-12-09` + Review):** `payments.settings` belongs to strictly one non-removed host member at a time, grants **no** other financial or workspace permissions, and is the sole host permission allowed to read/modify `host_payment_accounts`. `finance.view`, `payments.manual_confirm`, `refunds.manage`, `reports.view`, and `owner` role checks do **not** bypass `payments.settings` isolation on `host_payment_accounts`, nor does holding `payments.settings` grant `finance.view`, `refunds.manage`, `payments.manual_confirm`, or `reports.view`.
5. **Owner-Only Team Sign-In Emails (PO Decision `F-2`, Recorded in Code/README; Confirm External PO Memo):** `get_host_members` enforces Decision `F-2` (returns teammates' sign-in emails strictly to the host's active `owner` + each member's own row; non-Owners receive `null`). Note: `Decision F-2 (2026-12-09)` is documented in [README.md](./README.md) and [mockBackend.ts](./src/lib/backend/mockBackend.ts) rather than an external signed PO file in-repo; formal PO confirmation should be checked at sign-off, and teams should note that granting optional `team.invite` / `team.manage` reveals invited emails via `host_invitations` / `host_audit_logs` (matching `mockBackend.ts`).
6. **Public Discovery Before Sign-In:** Anonymous visitors browse active hosts (`hosts.status = 'active'`), events, classes, dates, images, and availability; auth is gated on transactional booking, follow, or workspace actions, hiding internal creator fields (`created_by`, personal emails, private notes).
7. **Confirmed Fixed Event Platform Fees (`AUD` Tiers Seeded):**
   - Free event tickets (`$0.00`): `$0.00` (`0` cents).
   - Paid event tickets `<= $5.00` (`1–500` cents): `$0.15` (`15` cents) per ticket.
   - Paid event tickets `> $5.00` (`501+` cents): `$0.50` (`50` cents) per ticket.
   - Fixed per-ticket amounts, no percentage-based Joinio fee and no separate Joinio card surcharge; Stripe processing fees are charged directly to the Host's connected account. Preserved in configurable `event_platform_fee_rules` with historical per-item/payment snapshots and mirrored in [src/lib/pricing.ts](./src/lib/pricing.ts).
8. **Optional Attendance & Dormant No-Show Automation:** Attendance tracking is restricted to `('disabled', 'optional')`. Missing attendance (`'unrecorded'`) never automatically converts to `no_show` or alters bookings, payments, or class credits. Unapproved no-show policies (`'pending_review' | 'approved' | is_active=true`) and automated restrictions (`'no_show_policy' | 'late_cancellation'`) are explicitly blocked by DB triggers (`42501`) until PO approval.
9. **Configurable Cash/PayID Hold Expiry & Host Class-Pass Policies:** Cash/PayID bookings do not auto-expire on an invented duration (`manual_payment_auto_expire_enabled = false`, `manual_payment_hold_minutes = NULL` by default). Host-defined class-pass refund/partial-use flags (`allow_refunds`, `allow_partial_use_refund`, summaries) and class cancellation cutoffs remain configurable without hardcoded universal partial-use refund math.
10. **Out-of-Scope Constraints:** Do **not** hardcode unconfirmed subscription pricing tiers or multi-party live marketplace escrow/payout split rules.

### 2.2 Proposed Technical Decisions (Implemented in SQL)
| Decision | Choice | Rationale |
| --- | --- | --- |
| **PK Strategy (PG 17+)** | Internal `bigint generated always as identity` PKs + `uuid public_id` (`gen_random_uuid()`) where URL-exposed. | Compact 8-byte B-tree joins and deterministic integer lock ordering while avoiding sequential ID enumeration in public URLs. |
| **Relational Permissions** | `permissions`, `host_role_default_permissions`, `host_membership_permission_overrides` + `is_payment_settings_holder` partial unique index. | Strict 1NF/BCNF, FK-checked permission keys, and unresolved role defaults stay editable in table data rather than hardcoded in SQL DDL. |
| **Participant Manual Instructions RPC** | `public.get_booking_manual_payment_instructions(bigint)` `SECURITY DEFINER` accessor. | Lets a booking's participant view Cash/PayID instructions after checkout without opening `host_payment_accounts` RLS to non-holders. |
| **Offerings Separation** | Separate `events` (`event_ticket_types`), `class_series` (`class_recurrence_slots` + `class_sessions`), and `external_event_listings` + unified `public_discovery_feed` view. | Avoids sparse NULL tables and cleanly enforces Early Bird pricing vs. recurring DST class series vs. link-only moderated listings. |
| **Atomic Recurrence Slots** | `class_recurrence_slots` rows instead of weekday arrays on `class_series`. | Satisfies 1NF atomicity and supports distinct local wall-clock times per day of week. |
| **Extension-Free Overlap Guards** | Trigger checks (`private.validate_fee_rule_window`, `private.validate_no_show_policy_scope`) + partial unique indexes instead of `btree_gist` `EXCLUDE` constraints. | Enforces non-overlapping active fee schedules (time `tstzrange` + unit-price `int8range` tiers) and active policy scopes without `btree_gist` coupling. |
| **Checkout Holds & Exclusivity** | Dedicated `bookings` (`booking_items`) for events/classes and `participant_class_passes` for pass ownership; `payments`, `refunds`, and `discount_redemptions` enforce exclusive arc `booking_id XOR class_pass_id`. | Keeps attendance rosters cleanly separated from class-pass purchases without speculative multi-host cart tables. |
| **Money & Fee Precision** | All money stored as integer minor units (`*_cents`) + explicit ISO `currency char(3)` (nullable when free `price_cents = 0` or unset). | Eliminates floating-point rounding drift in Early Bird splits, fee snapshots, discounts, and partial refunds. |
| **Image Storage** | Store Supabase Storage paths (`*_storage_path`) rather than inline Base64 columns. | Eliminates TOAST bloat on discovery queries while staying compatible with an `ImagePicker` Storage adapter. |
| **Controlled Counters** | `quantity_allocated`, `spots_allocated`, `total_allocated`, `credits_remaining_cached`, `redemptions_count` updated strictly under `FOR UPDATE` row locks + `CHECK` guards. | Postgres `CHECK` constraints cannot aggregate across child tables; row-locked counters guarantee zero overbooking or negative credits under concurrency. |
| **Reporting Layer** | Computed directly via `SECURITY INVOKER` views and scoped RPCs (`get_host_financial_summary`). | Prevents stale aggregate drift across partial refunds, webhooks, or manual fee adjustments. |

### 2.3 Unresolved Product-Owner Decisions (Do Not Hardcode Before Sign-Off)
1. **Role Permission Defaults:** Starting defaults for `admin`, `manager`, and `staff` beyond confirmed `workspace.view` and `team.view` (`permissions.ts` L46).
2. **Host Governance & Deletion Extensions:** Co-owners, ownership transfer flow, and host closure/archival rules. Physical deletion of `public.hosts` is intentionally blocked (`23503` `ON DELETE RESTRICT` on `host_audit_logs`, `bookings`, `payments`, `participant_class_passes` plus `42501` `forbid_row_mutation()` immutability); `hosts.status = 'closed'` is schema-ready, with no unapproved closure/deletion RPC invented prior to PO sign-off.
3. **Payment Holder Fallback on Suspension:** Exact PO policy when a `suspended` member holds `payments.settings` (hold vs. automatic fallback). Currently suspension keeps `is_payment_settings_holder` on the suspended membership while `has_host_permission` revokes all active access immediately — leaving the host without an active holder until reactivated or manually reassigned via `set_payment_settings_holder` (not auto-transferred to Owner). Member `removed` status already falls back atomically to Owner in `set_member_status` with ordered dual audit logs.
4. **Invitation TTL & Email Binding:** Confirm `7` days expiry (`INVITATION_TTL_DAYS`) and whether invite acceptance always enforces verified `auth.users.email` match (currently documented as a pending assumption in `mockBackend.ts` L139 and `README.md` L53–54; parameterized via `p_expires_in`).
5. **Unresolved Event/Class/Pass Fee Edge Cases:**
   - Non-`AUD` currencies and whether international Event markets share nominal `$0 / $0.15 / $0.50` tiers.
   - Pre-discount vs. post-discount fee policy on 100%-discounted paid Event tickets: paid `event_platform_fee_rules` explicitly set `zero_net_discount_policy = 'pending_po_decision'` so `create_event_booking` fails closed rather than silently creating inconsistent `$0`-payment vs. `50`c-snapshot reporting. Both candidate PO rules (`'waive_fee'` and `'charge_pre_discount_fee'`) are implemented & regression-tested without choosing either as the production default.
   - Whether per-ticket Event fees refund on customer- vs. host-initiated refunds (`refunds` / `fee_refund_cents`).
   - Offline platform-fee invoicing/settlement workflow (`accrued` -> `invoiced` -> `settled`/`waived`).
   - Whether paid `class_series` sessions or `class_pass_products` carry fixed platform fees (`class`/`class_pass` rules remain empty).
6. **Offline Cash/PayID Hold Expiry:** Approved Cash/PayID auto-expiry duration (remains configurable and disabled by default: `manual_payment_auto_expire_enabled = false`, `manual_payment_hold_minutes = NULL`).
7. **Stripe Checkout Hold TTL & Refunds:** Exact `hold_expires_at` duration (caller-supplied parameter on Stripe bookings), platform refund cutoffs, and any standardized partial-use refund formula for class passes.
8. **Classes & Pass Rules:** Rolling materialization horizon (`generate_class_sessions` caps each single RPC call at `366` days purely as a batch-size safeguard — not a product horizon), whether `SUM(active_ticket_type.capacity)` may exceed `events.overall_capacity` (currently pooled: each active tier must satisfy `capacity <= overall_capacity`, while total allocations still lock against `overall_capacity`), whether `biweekly`/`monthly` classes without `series_starts_on` should require an anchor date, whether class spots allow `quantity > 1` or mixed cash+credit orders, and whether hosts use per-series pass restrictions (`class_pass_eligible_series`).
9. **Attendance, No-Show Policies & Restrictions:** Approval workflow to activate `host_no_show_policies`, late-cancel credit restore vs. forfeit defaults (**currently fail-closed in both `MockBackend` and forward migration `0007`: zero automatic `restore_cancellation` / `restore_host_cancelled`, zero automatic `forfeit_late_cancel` ledger mutations, zero automatic refunds**), allowed strike thresholds/window days/penalty durations, who may lift automated vs. manual `host_participant_restrictions`, and whether restricted users will ever see `participant_reason` (**currently restricted to the approved generic RPC message; direct participant table `SELECT` revoked by forward migration `0007`**).
10. **Discovery, Categories & External Listings:** Controlled `city`/`suburb` taxonomy vs. free-text normalization (`cover_url` PO sign-off noted in `README.md`), community submissions vs. curated external listings, and single vs. multi-category tagging.
11. **Financial & Customer PII Visibility:** Which host roles beyond `finance.view` / `reports.view` holders and `owner` can access attendee contact details (`payments.settings` is strictly excluded from financial reporting unless separately permitted).

---

## 3. Deliverable 1: Complete Entity Inventory & Requirement Mapping (35 Tables)

| # | Schema & Table | Ownership | Core Product Workflow | Key Constraints & Invariants |
| --- | --- | --- | --- | --- |
| 1 | `public.profiles` | User (`auth.uid()`) | Account profile, attribution, participant identity | PK `id -> auth.users(id) ON DELETE CASCADE`; omits login email (Decision F-2). |
| 2 | `public.platform_operators` | Joinio Platform | Policy approval, external listing moderation, fee rules, platform promos, offline fee settlement | `user_id UNIQUE -> profiles`; active flag partial index; writable only by `service_role`; never reads `user_metadata`. |
| 3 | `public.categories` | Joinio Platform | `/explore` and landing discovery filters (`event`, `class`, `both`) | `slug UNIQUE`, `name UNIQUE`, `kind_scope` enum, `is_active`. |
| 4 | `public.hosts` | Host Tenant | Host onboarding, `/manage/:handle`, `/h/:handle` | `public_id UNIQUE`, `handle UNIQUE` + reserved-word/regex check; IANA `timezone` trigger; `status` enum. |
| 5 | `public.host_follows` | Joint (User + Host) | Follow/unfollow hosts, follower feeds & notifications | PK `(host_id, user_id)`; secondary index `(user_id, created_at DESC)`. |
| 6 | `public.permissions` | Joinio Platform | Normalized catalog of 23 host actions | `key PK`, `is_grantable`, `is_singleton` (`not is_singleton or not is_grantable`). |
| 7 | `public.host_role_default_permissions` | Joinio Platform | Configurable baseline capabilities per `host_role` | PK `(role, permission_key)` FKs to enum/`permissions`. |
| 8 | `public.host_memberships` | Host Tenant | Team roster, suspension/removal, single Owner & singleton Stripe holder | Partial unique `(host_id, user_id) WHERE status <> 'removed'`; partial unique `(host_id) WHERE role='owner' AND status='active'`; partial unique `(host_id) WHERE is_payment_settings_holder`; `CHECK (not is_payment_settings_holder or status <> 'removed')`; `UNIQUE (id, host_id)`. |
| 9 | `public.host_membership_permission_overrides` | Host Tenant | Owner per-member `grant`/`revoke` deltas | PK `(membership_id, permission_key)`; trigger blocks targeting `owner` or non-grantable keys (`workspace.view`, `team.permissions`, `payments.settings`). |
| 10 | `public.host_invitations` | Host Tenant | Email invitations & `/invite/:token` flow | `token_hash UNIQUE`; partial unique `(host_id, email) WHERE status='pending'`; `role` uses `invitable_role` (never `owner`). |
| 11 | `public.host_audit_logs` | Host Tenant | Immutable security, team, schedule, financial & policy audit trail | `host_id -> hosts(id) ON DELETE RESTRICT`; `BEFORE UPDATE OR DELETE` calls `private.forbid_row_mutation()`; `actor_type` + `entity_type`/`entity_id`/`metadata`. |
| 12 | `public.host_payment_accounts` | Host Tenant (`payments.settings`) | Stripe Standard Connect onboarding & offline Cash/PayID details | `host_id UNIQUE`, `stripe_account_id UNIQUE`; PayID fields required when `payid_enabled`; isolated from public `hosts` selects. |
| 13 | `public.events` | Host Tenant | Publishing Events, venue caps, payment mode flags | `public_id UNIQUE`, `UNIQUE (id, host_id)`; `ends_at > starts_at`; optional `overall_capacity >= total_allocated`; IANA `timezone` trigger. |
| 14 | `public.event_ticket_types` | Host Tenant (via Event) | Multi-tier Event tickets, Early Bird pricing, per-tier caps | `public_id UNIQUE`, `UNIQUE (id, event_id)`; `quantity_allocated <= capacity`; Early Bird `<= price_cents` & window checks; `max_per_order >= min_per_order`. |
| 15 | `public.external_event_listings` | Platform / Submitter | Off-platform community event discovery & moderation | `external_url ~* '^https://'`; `moderation_status` enum; isolated from inventory & payments. |
| 16 | `public.class_series` | Host Tenant | Recurring/single Class templates, drop-in price, pass eligibility | `public_id UNIQUE`, `UNIQUE (id, host_id)`; IANA `timezone` trigger; `credits_required > 0` when `accepts_class_pass`. |
| 17 | `public.class_recurrence_slots` | Host Tenant (via Series) | Atomic weekday + local start time slots (`0..6`) | `UNIQUE (class_series_id, day_of_week, local_start_time) WHERE is_active`; avoids 1NF weekday arrays. |
| 18 | `public.class_sessions` | Host Tenant | Concrete bookable Class occurrences & session overrides | `public_id UNIQUE`, `UNIQUE (id, host_id)`; composite FK `(class_series_id, host_id)`; `UNIQUE (class_series_id, starts_at)`; `spots_allocated <= effective_capacity`. |
| 19 | `public.class_pass_products` | Host Tenant | Host class packs (`10-Class Pack`, price, credit count, validity) | `public_id UNIQUE`, `UNIQUE (id, host_id)`; `credits_total > 0`, `price_cents >= 0`, `validity_days > 0`. |
| 20 | `public.class_pass_eligible_series` | Host Tenant | Optional series whitelist per pass product | PK `(pass_product_id, class_series_id)`; dual composite FKs `(pass_product_id, host_id)` & `(class_series_id, host_id)`. |
| 21 | `public.participant_class_passes` | Joint (User + Host) | Participant-owned host-scoped class pass & cached credit balance | `public_id UNIQUE`, `UNIQUE (id, host_id)`; composite FK `(pass_product_id, host_id)`; `credits_remaining_cached BETWEEN 0 AND credits_granted`. |
| 22 | `public.class_credit_ledger_entries` | Joint (User + Host) | Append-only signed ledger of credit grants, redemptions, restores, forfeits & adjustments | `BEFORE UPDATE OR DELETE` calls `private.forbid_row_mutation()`; composite FK `(class_pass_id, host_id)`; `credits_delta <> 0`; `balance_after >= 0`; unique `idempotency_key`. |
| 23 | `public.event_platform_fee_rules` | Joinio Platform | Effective-dated & price-tiered fixed Event platform fee schedules | `fixed_fee_cents >= 0`, `fee_basis`, `min_unit_price_cents` / `max_unit_price_cents`, `zero_net_discount_policy` (`'pending_po_decision' | 'waive_fee' | 'charge_pre_discount_fee'`), overlap trigger `validate_fee_rule_window`. |
| 24 | `public.discount_codes` | Host OR Platform | Host-funded (`owner_host_id NOT NULL`) & Platform-funded (`owner_host_id NULL`) promo codes | Strict funding-source vs. scope trigger `validate_discount_code_scope`; unique `(coalesce(owner_host_id, 0), code)`; `redemptions_count <= max_redemptions`. |
| 25 | `public.discount_redemptions` | Joint (Payer + Owner) | Atomic discount usage tracking & per-user limits | Exclusive arc `booking_id XOR class_pass_id`; partial unique active hold/apply guards + snapshot amounts. |
| 26 | `public.bookings` | Joint (Participant + Host) | Event or Class reservation lifecycle header, hold expiry & attendance | `public_id UNIQUE`, `booking_reference UNIQUE`, `UNIQUE (id, host_id)`, `UNIQUE (id, event_id)`, `UNIQUE (id, class_session_id)`; exclusive arc `event_id XOR class_session_id` + composite host FKs; partial unique active class spot per `(class_session_id, user_id)`. |
| 27 | `public.booking_items` | Joint (via Booking) | Ticket quantities or Class spots + frozen pricing, discount, credit & fee snapshots | Composite FKs to `(booking_id, host_id)`, `(booking_id, event_id)`, `(booking_id, class_session_id)`, `(ticket_type_id, event_id)`, `(class_session_id, host_id)`, `(class_pass_id, host_id)`; exact arithmetic check constraints. |
| 28 | `public.payments` | Joint (Payer + Host) | Stripe Connect & Cash/PayID settlement attempts | `public_id UNIQUE`, `UNIQUE (id, host_id)`, `idempotency_key UNIQUE`, unique Stripe IDs; exclusive arc `booking_id XOR class_pass_id` + composite host FKs; partial unique `succeeded` index per booking/pass. |
| 29 | `public.refunds` | Joint (via Payment) | Full & partial Stripe/manual refunds independent of booking status | `public_id UNIQUE`, `stripe_refund_id UNIQUE`; composite FK `(payment_id, host_id)`; `amount_cents > 0`; nullable `credits_clawback_requested`; locks passes before payments in `record_refund_request` and settles `'refund_clawback'` cleanly. |
| 30 | `public.offline_platform_fee_records` | Joint (Platform + Host) | Fixed Event platform fees accrued on manually confirmed Cash/PayID or zero-net bookings | `fee_source` (`'manual_payment' | 'zero_net_discount'`); nullable `payment_id` for discount-only accruals; composite FK `(booking_id, host_id)` and `(payment_id, host_id)`. |
| 31 | `public.stripe_webhook_events` | Joinio Platform | Idempotent verified Stripe webhook event inbox | `stripe_event_id UNIQUE`; delete blocked by `forbid_webhook_delete()`; zero `anon`/`authenticated` grants (`service_role` only). |
| 32 | `public.host_no_show_policies` | Host + Platform Approval | Host attendance/no-show enforcement rules requiring Joinio approval before activation | `not is_active or (approval_status = 'approved' and approved_at is not null)`; non-overlap trigger `validate_no_show_policy_scope`. |
| 33 | `public.host_participant_restrictions` | Host Tenant | Host-scoped booking/manual-payment/prepayment restrictions | Scoped strictly to `(host_id, user_id)`; partial index `(host_id, user_id) WHERE status = 'active'`; keeps `internal_note` separate from `participant_reason`. |
| 34 | `public.notifications` | User (`recipient_user_id`) | In-app notifications & unread state | `recipient_user_id -> profiles`; optional `host_id -> hosts`; strict recipient-only read/mark-read RLS. |
| 35 | `public.notification_deliveries` | Joinio Platform (Ops) | Outbound email/in-app delivery attempts, provider IDs, retries & failure logs | `notification_id -> notifications`; isolates delivery email PII & errors to `service_role`. |

*Zero-bloat verification (35 tables total):* Every table serves a distinct lifecycle and invariant. There are **no** duplicate `users`, `sessions`, `password_resets`, `daily_revenue_rollups`, or `role_catalog` tables.  
*Optionality note on #20 (`class_pass_eligible_series`):* Exists so passes can target specific class series when needed (`applies_to_all_series = false`). If the PO confirms all passes always apply host-wide, it remains cleanly unused or removable without schema disruption.

---

## 4. Deliverable 2: Entity-Relationship Diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1-to-1 identity"
    PROFILES ||--o| PLATFORM_OPERATORS : "platform role"
    PROFILES ||--o{ HOSTS : "creates"
    PROFILES ||--o{ HOST_MEMBERSHIPS : "joins"
    PROFILES ||--o{ HOST_FOLLOWS : "follows"
    HOSTS ||--o{ HOST_FOLLOWS : "followed by"
    HOSTS ||--o| HOST_PAYMENT_ACCOUNTS : "Connect and PayID"
    HOSTS ||--o{ HOST_MEMBERSHIPS : "team"
    PERMISSIONS ||--o{ HOST_ROLE_DEFAULT_PERMISSIONS : "defaults"
    PERMISSIONS ||--o{ HOST_MEMBERSHIP_PERMISSION_OVERRIDES : "overrides"
    HOST_MEMBERSHIPS ||--o{ HOST_MEMBERSHIP_PERMISSION_OVERRIDES : "customizes"
    HOSTS ||--o{ HOST_INVITATIONS : "invites"
    HOSTS ||--o{ HOST_AUDIT_LOGS : "records"

    CATEGORIES ||--o{ EVENTS : "classifies"
    CATEGORIES ||--o{ CLASS_SERIES : "classifies"
    CATEGORIES ||--o{ EXTERNAL_EVENT_LISTINGS : "classifies"
    HOSTS ||--o{ EVENTS : "runs"
    EVENTS ||--o{ EVENT_TICKET_TYPES : "tiers"
    HOSTS ||--o{ EXTERNAL_EVENT_LISTINGS : "optional link"
    PROFILES ||--o{ EXTERNAL_EVENT_LISTINGS : "submits"
    PLATFORM_OPERATORS ||--o{ EXTERNAL_EVENT_LISTINGS : "moderates"

    HOSTS ||--o{ CLASS_SERIES : "defines"
    CLASS_SERIES ||--o{ CLASS_RECURRENCE_SLOTS : "repeats"
    CLASS_SERIES ||--o{ CLASS_SESSIONS : "materializes"
    HOSTS ||--o{ CLASS_PASS_PRODUCTS : "sells"
    CLASS_PASS_PRODUCTS ||--o{ CLASS_PASS_ELIGIBLE_SERIES : "restricts"
    CLASS_SERIES ||--o{ CLASS_PASS_ELIGIBLE_SERIES : "accepts"
    CLASS_PASS_PRODUCTS ||--o{ PARTICIPANT_CLASS_PASSES : "instantiates"
    PROFILES ||--o{ PARTICIPANT_CLASS_PASSES : "owns"
    HOSTS ||--o{ PARTICIPANT_CLASS_PASSES : "honors"
    PARTICIPANT_CLASS_PASSES ||--o{ CLASS_CREDIT_LEDGER_ENTRIES : "tracks"

    HOSTS ||--o{ BOOKINGS : "tenant"
    PROFILES ||--o{ BOOKINGS : "books"
    EVENTS ||--o{ BOOKINGS : "reserved by"
    CLASS_SESSIONS ||--o{ BOOKINGS : "reserved by"
    BOOKINGS ||--|{ BOOKING_ITEMS : "contains"
    EVENT_TICKET_TYPES ||--o{ BOOKING_ITEMS : "allocates"
    CLASS_SESSIONS ||--o{ BOOKING_ITEMS : "spot line"
    PARTICIPANT_CLASS_PASSES ||--o{ BOOKING_ITEMS : "redeemed via"
    BOOKING_ITEMS ||--o{ CLASS_CREDIT_LEDGER_ENTRIES : "redeem or restore"
    PLATFORM_OPERATORS ||--o{ EVENT_PLATFORM_FEE_RULES : "creates"
    EVENT_PLATFORM_FEE_RULES ||--o{ BOOKING_ITEMS : "snapshots fee"

    DISCOUNT_CODES ||--o{ DISCOUNT_REDEMPTIONS : "redeemed"
    HOSTS ||--o{ DISCOUNT_CODES : "funds host promo"
    BOOKINGS ||--o{ DISCOUNT_REDEMPTIONS : "discounted"
    PARTICIPANT_CLASS_PASSES ||--o{ DISCOUNT_REDEMPTIONS : "discounted"

    HOSTS ||--o{ PAYMENTS : "settles to"
    BOOKINGS ||--o{ PAYMENTS : "paid by"
    PARTICIPANT_CLASS_PASSES ||--o{ PAYMENTS : "purchased by"
    PAYMENTS ||--o{ CLASS_CREDIT_LEDGER_ENTRIES : "grant or clawback"
    PAYMENTS ||--o{ REFUNDS : "refunded via"
    PAYMENTS ||--o| OFFLINE_PLATFORM_FEE_RECORDS : "accrues offline fee"
    EVENT_PLATFORM_FEE_RULES ||--o{ OFFLINE_PLATFORM_FEE_RECORDS : "rule ref"

    PLATFORM_OPERATORS ||--o{ HOST_NO_SHOW_POLICIES : "approves"
    HOSTS ||--o{ HOST_NO_SHOW_POLICIES : "proposes"
    HOST_NO_SHOW_POLICIES ||--o{ HOST_PARTICIPANT_RESTRICTIONS : "triggers"
    HOSTS ||--o{ HOST_PARTICIPANT_RESTRICTIONS : "scopes"
    PROFILES ||--o{ HOST_PARTICIPANT_RESTRICTIONS : "restricted"
    PROFILES ||--o{ NOTIFICATIONS : "receives"
    NOTIFICATIONS ||--o{ NOTIFICATION_DELIVERIES : "dispatches"

    STRIPE_WEBHOOK_EVENTS {
        bigint id PK
        text stripe_event_id UK
        text event_type
        text stripe_account_id
        text processing_status
    }
```

---

## 5. Deliverable 3: Data Dictionary & Formal Normalization Audit

### 5.1 Identity, Platform Governance & Discovery Reference

#### `public.profiles`
- **Columns:** `id` (`uuid PK -> auth.users(id) ON DELETE CASCADE`), `full_name` (`text NOT NULL`, len `2..80`), `avatar_storage_path` (`text`), `default_city` (`text NOT NULL DEFAULT ''`), `created_at` (`timestamptz NOT NULL DEFAULT now()`), `updated_at` (`timestamptz NOT NULL DEFAULT now()`).
- **Normalization:** **BCNF**. Non-key columns depend strictly on `id`; email stays in `auth.users` per Decision F-2.

#### `public.platform_operators`
- **Columns:** `id` (`bigint IDENTITY PK`), `user_id` (`uuid NOT NULL UNIQUE -> profiles(id) ON DELETE CASCADE`), `role` (`public.platform_operator_role NOT NULL` — `'super_admin' | 'ops' | 'finance' | 'moderator'`), `is_active` (`boolean NOT NULL DEFAULT true`), `created_at` (`timestamptz NOT NULL`), `updated_at` (`timestamptz NOT NULL`).
- **Normalization:** **BCNF**. Partial unique `(user_id) WHERE is_active`.

#### `public.categories`
- **Columns:** `id` (`smallint IDENTITY PK`), `slug` (`text NOT NULL UNIQUE`), `name` (`text NOT NULL UNIQUE`), `kind_scope` (`public.activity_category_scope NOT NULL` — `'event' | 'class' | 'both'`), `sort_order` (`integer NOT NULL DEFAULT 0`), `is_active` (`boolean NOT NULL DEFAULT true`), `created_at`, `updated_at`.
- **Normalization:** **BCNF**.

### 5.2 Multi-Tenant Hosts, Follows, Normalized Permissions & Audit

#### `public.hosts`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`), `handle` (`text NOT NULL UNIQUE`), `name` (`text NOT NULL`, len `2..80`), `host_type` (`public.host_type NOT NULL`), `activity_focus` (`public.activity_focus NOT NULL`), `color` (`public.host_color NOT NULL DEFAULT 'ember'`), `logo_storage_path` (`text`), `cover_storage_path` (`text`), `description` (`text NOT NULL DEFAULT ''`, `<= 600`), `city` (`text NOT NULL DEFAULT ''`), `suburb` (`text NOT NULL DEFAULT ''`), `street_address` (`text NOT NULL DEFAULT ''`), `timezone` (`text NOT NULL DEFAULT 'UTC'` — IANA validated by trigger), `website` (`text NOT NULL DEFAULT ''`), `instagram` (`text NOT NULL DEFAULT ''`), `public_email` (`text NOT NULL DEFAULT ''`), `status` (`public.host_status NOT NULL DEFAULT 'active'`), `created_by` (`uuid NOT NULL -> profiles(id) ON DELETE RESTRICT`), `created_at`, `updated_at`.
- **Indexes:** Partial `(city, suburb) WHERE status = 'active'`, `LOWER(city), LOWER(suburb) WHERE status = 'active'`, `(created_by)`.
- **Normalization:** **3NF / BCNF** (`city`/`suburb`/`street_address` are host-specific attributes until a canonical geo lookup table is introduced by PO).

#### `public.host_follows`
- **Columns:** `host_id` (`bigint NOT NULL -> hosts(id) ON DELETE CASCADE`), `user_id` (`uuid NOT NULL -> profiles(id) ON DELETE CASCADE`), `created_at` (`timestamptz NOT NULL DEFAULT now()`).
- **Keys / Indexes:** `PRIMARY KEY (host_id, user_id)`; `(user_id, created_at DESC)`.
- **Normalization:** **BCNF**.

#### `public.permissions` & `public.host_role_default_permissions`
- **Columns (`permissions`):** `key` (`text PK`, regex `^[a-z]+\.[a-z_]+$`), `category` (`text NOT NULL`), `is_grantable` (`boolean NOT NULL`), `is_singleton` (`boolean NOT NULL DEFAULT false`), `description` (`text NOT NULL`), `CHECK (not is_singleton or not is_grantable)`.
- **Columns (`host_role_default_permissions`):** `role` (`public.host_role NOT NULL`), `permission_key` (`text NOT NULL -> permissions(key) ON DELETE CASCADE`), `PRIMARY KEY (role, permission_key)`.
- **Normalization:** **BCNF**.

#### `public.host_memberships`
- **Columns:** `id` (`bigint IDENTITY PK`), `host_id` (`bigint NOT NULL -> hosts(id) ON DELETE CASCADE`), `user_id` (`uuid NOT NULL -> profiles(id) ON DELETE CASCADE`), `role` (`public.host_role NOT NULL`), `status` (`public.membership_status NOT NULL DEFAULT 'active'`), `is_payment_settings_holder` (`boolean NOT NULL DEFAULT false`), `invited_by` (`uuid -> profiles(id) ON DELETE SET NULL`), `joined_at` (`timestamptz NOT NULL DEFAULT now()`), `updated_at`, `removed_at` (`timestamptz`).
- **Key Constraints & Partial Unique Indexes:**
  - `UNIQUE (id, host_id)`
  - `UNIQUE (host_id, user_id) WHERE status <> 'removed'` (one live membership per user per host; retains historical removed records)
  - `UNIQUE (host_id) WHERE role = 'owner' AND status = 'active'` (single active Owner invariant)
  - `UNIQUE (host_id) WHERE is_payment_settings_holder` (singleton `payments.settings` invariant)
  - `CHECK (role <> 'owner' OR status = 'active')`, `CHECK (NOT is_payment_settings_holder OR status <> 'removed')`, `CHECK ((status = 'removed') = (removed_at IS NOT NULL))`.
- **Normalization:** **BCNF**.

#### `public.host_membership_permission_overrides`
- **Columns:** `membership_id` (`bigint NOT NULL -> host_memberships(id) ON DELETE CASCADE`), `permission_key` (`text NOT NULL -> permissions(key) ON DELETE RESTRICT`), `effect` (`public.permission_override_effect NOT NULL` — `'grant' | 'revoke'`), `updated_by` (`uuid NOT NULL -> profiles(id) ON DELETE RESTRICT`), `updated_at`.
- **Constraints:** `PRIMARY KEY (membership_id, permission_key)`; trigger `private.validate_permission_override()` forbids targeting `'owner'` memberships or non-grantable keys (`workspace.view`, `team.permissions`, `payments.settings`).
- **Normalization:** **BCNF**.

#### `public.host_invitations`
- **Columns:** `id` (`bigint IDENTITY PK`), `host_id` (`bigint NOT NULL -> hosts(id) ON DELETE CASCADE`), `email` (`text NOT NULL` — lowercase trimmed check), `role` (`public.invitable_role NOT NULL`), `status` (`public.invitation_status NOT NULL DEFAULT 'pending'`), `token_hash` (`text NOT NULL UNIQUE`), `invited_by` (`uuid NOT NULL -> profiles(id) ON DELETE RESTRICT`), `created_at`, `expires_at` (`> created_at`), `responded_at`, `responded_by` (`uuid -> profiles(id)`).
- **Indexes:** Partial unique `(host_id, email) WHERE status = 'pending'`; lookup `(email, expires_at) WHERE status = 'pending'`.
- **Normalization:** **BCNF**.

#### `public.host_audit_logs`
- **Columns:** `id` (`bigint IDENTITY PK`), `host_id` (`bigint NOT NULL -> hosts(id) ON DELETE RESTRICT`), `actor_type` (`public.audit_actor_type NOT NULL`), `actor_user_id` (`uuid -> profiles(id) ON DELETE RESTRICT`), `action` (`text NOT NULL`), `entity_type` (`text NOT NULL`), `entity_id` (`text NOT NULL`), `summary` (`text NOT NULL`, `1..240`), `metadata` (`jsonb NOT NULL DEFAULT '{}'`), `created_at`.
- **Constraints / Triggers:** `BEFORE UPDATE OR DELETE` trigger calls `private.forbid_row_mutation()`; `CHECK (actor_type <> 'user' OR actor_user_id IS NOT NULL)`; composite index `(host_id, created_at DESC, id DESC)`.
- **Normalization:** **3NF** (`metadata` stores immutable event context snapshot).

### 5.3 Payment Accounts, Events, Ticket Types & External Listings

#### `public.host_payment_accounts`
- **Columns:** `id` (`bigint IDENTITY PK`), `host_id` (`bigint NOT NULL UNIQUE -> hosts(id) ON DELETE CASCADE`), `stripe_account_id` (`text UNIQUE`, `^acct_[A-Za-z0-9]+$`), `stripe_onboarding_status` (`public.stripe_onboarding_status NOT NULL DEFAULT 'not_connected'`), `charges_enabled` (`boolean NOT NULL DEFAULT false`), `payouts_enabled` (`boolean NOT NULL DEFAULT false`), `details_submitted` (`boolean NOT NULL DEFAULT false`), `cash_enabled` (`boolean NOT NULL DEFAULT false`), `payid_enabled` (`boolean NOT NULL DEFAULT false`), `payid_identifier_type` (`public.payid_identifier_type` — `'email' | 'phone' | 'abn'`), `payid_identifier` (`text`), `payid_account_name` (`text`), `manual_payment_instructions` (`text NOT NULL DEFAULT ''`), `manual_payment_auto_expire_enabled` (`boolean NOT NULL DEFAULT false`), `manual_payment_hold_minutes` (`integer`), `default_currency` (`char(3)` — ISO check), `updated_by` (`uuid -> profiles(id)`), `created_at`, `updated_at`.
- **Normalization:** **BCNF**. Kept separate from `hosts` so `anon` discovery never reads Connect IDs or PayID identifiers; accessible strictly via `payments.settings` or `platform_operators` (never `finance.view` or general `owner` bypass).

#### `public.events`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`), `host_id` (`bigint NOT NULL -> hosts(id) ON DELETE CASCADE`), `category_id` (`smallint NOT NULL -> categories(id) ON DELETE RESTRICT`), `title` (`text NOT NULL`, `2..120`), `description` (`text NOT NULL DEFAULT ''`, `<= 4000`), `image_storage_path` (`text`), `starts_at` (`timestamptz NOT NULL`), `ends_at` (`timestamptz NOT NULL > starts_at`), `timezone` (`text NOT NULL DEFAULT 'UTC'`), `city` (`text NOT NULL DEFAULT ''`), `suburb` (`text NOT NULL DEFAULT ''`), `venue_name` (`text NOT NULL DEFAULT ''`), `street_address` (`text NOT NULL DEFAULT ''`), `organizer_name` (`text NOT NULL DEFAULT ''`), `overall_capacity` (`integer CHECK (> 0)`), **`total_allocated`** (`integer NOT NULL DEFAULT 0`), `accepts_stripe` (`boolean NOT NULL DEFAULT false`), `accepts_manual_payment` (`boolean NOT NULL DEFAULT false`), `attendance_tracking_mode` (`public.attendance_tracking_mode NOT NULL DEFAULT 'optional'`), `status` (`public.event_status NOT NULL DEFAULT 'draft'`), `cancellation_reason` (`text`), `cancelled_at` (`timestamptz`), `created_by` (`uuid NOT NULL -> profiles(id) ON DELETE RESTRICT`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (id, host_id)`; `CHECK (total_allocated >= 0 AND (overall_capacity IS NULL OR total_allocated <= overall_capacity))`.
- **Normalization Check:** **Intentional controlled denormalization on `total_allocated`** so venue-wide inventory limits cannot overbook under concurrent `FOR UPDATE` row locks. Everything else is **BCNF**.

#### `public.event_ticket_types`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`), `event_id` (`bigint NOT NULL -> events(id) ON DELETE CASCADE`), `name` (`text NOT NULL`, `1..80`), `description` (`text NOT NULL DEFAULT ''`), `sort_order` (`integer NOT NULL DEFAULT 0`), `price_cents` (`integer NOT NULL CHECK (>= 0)`), `currency` (`char(3)` — required when `price_cents > 0`), `early_bird_price_cents` (`integer CHECK (0 <= val <= price_cents)`), `early_bird_starts_at` (`timestamptz`), `early_bird_ends_at` (`timestamptz`), `early_bird_max_quantity` (`integer CHECK (> 0)`), `capacity` (`integer CHECK (> 0)`), **`quantity_allocated`** (`integer NOT NULL DEFAULT 0`), `min_per_order` (`integer NOT NULL DEFAULT 1 CHECK (>= 1)`), `max_per_order` (`integer >= min_per_order`), `sales_start_at` (`timestamptz`), `sales_end_at` (`timestamptz`), `is_active` (`boolean NOT NULL DEFAULT true`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (id, event_id)`; partial unique index `event_ticket_types_active_name_uidx` on `(event_id, lower(trim(name))) WHERE is_active` (prevents duplicate active tier names per event); `CHECK (quantity_allocated >= 0 AND (capacity IS NULL OR quantity_allocated <= capacity))`; trigger `private.enforce_event_ticket_capacity()` blocks active tier `capacity > events.overall_capacity` and deactivating the last active tier on a published event.
- **Normalization Check:** **Intentional controlled denormalization on `quantity_allocated`** for per-tier atomic locking. Everything else is **BCNF**.

#### `public.external_event_listings`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`), `host_id` (`bigint -> hosts(id) ON DELETE SET NULL`), `submitted_by_user_id` (`uuid NOT NULL -> profiles(id) ON DELETE RESTRICT`), `category_id` (`smallint NOT NULL -> categories(id) ON DELETE RESTRICT`), `title`, `description`, `organizer_name`, `external_url` (`~* '^https://'`), `image_storage_path`, `starts_at`, `ends_at`, `timezone`, `city`, `suburb`, `venue_name`, `is_free` (`boolean`), `price_summary`, `moderation_status` (`public.external_moderation_status NOT NULL DEFAULT 'pending_review'`), `reviewed_by_operator_id` (`bigint -> platform_operators(id)`), `reviewed_at`, `rejection_reason`, `created_at`, `updated_at`.
- **Normalization:** **BCNF**.

### 5.4 Classes, Recurring Schedules & Class Passes / Credit Ledger

#### `public.class_series`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`), `host_id` (`bigint NOT NULL -> hosts(id) ON DELETE CASCADE`), `category_id` (`smallint NOT NULL -> categories(id) ON DELETE RESTRICT`), `title`, `description`, `image_storage_path`, `timezone` (`text NOT NULL DEFAULT 'UTC'`), `default_duration_minutes` (`integer 15..600`), `default_capacity` (`integer 1..1000`), `default_location`, `default_leader`, `city`, `suburb`, `is_recurring`, `recurrence_frequency`, `recurrence_interval`, `series_starts_on`, `series_ends_on`, `drop_in_price_cents` (`integer NOT NULL DEFAULT 0 CHECK (>= 0)`), `currency` (`char(3)` — required when `drop_in_price_cents > 0`), `accepts_class_pass` (`boolean NOT NULL DEFAULT false`), `credits_required` (`integer`), `accepts_stripe`, `accepts_manual_payment`, `attendance_tracking_mode` (`'disabled' | 'optional'`), `late_cancel_cutoff_minutes`, `late_cancel_forfeits_credit`, `cancellation_policy_summary`, `status` (`'active' | 'paused' | 'archived'`), `created_by`, `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (id, host_id)`; `CHECK ((not accepts_class_pass and credits_required is null) or (accepts_class_pass and credits_required > 0))`.
- **Normalization:** **BCNF**.

#### `public.class_recurrence_slots`
- **Columns:** `id` (`bigint IDENTITY PK`), `class_series_id` (`bigint NOT NULL -> class_series(id) ON DELETE CASCADE`), `day_of_week` (`smallint 0..6`), `local_start_time` (`time NOT NULL`), `duration_minutes_override`, `location_override`, `leader_override`, `is_active`, `created_at`, `updated_at`.
- **Constraints:** Partial unique `(class_series_id, day_of_week, local_start_time) WHERE is_active`.
- **Normalization:** **BCNF**.

#### `public.class_sessions`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid NOT NULL UNIQUE DEFAULT gen_random_uuid()`), `class_series_id` (`bigint NOT NULL`), **`host_id`** (`bigint NOT NULL`), `recurrence_slot_id` (`bigint -> class_recurrence_slots(id) ON DELETE SET NULL`), `starts_at`, `duration_minutes` (`15..600`), `ends_at` (kept synced by trigger `sync_class_session_ends_at`), `capacity_override`, `effective_capacity` (synced from `capacity_override` / series `default_capacity` via triggers `sync_class_session_capacity` & `propagate_series_capacity`), **`spots_allocated`** (`integer NOT NULL DEFAULT 0`), `location_override`, `leader_override`, `drop_in_price_override_cents`, `status` (`'scheduled' | 'cancelled' | 'completed'`), `cancellation_reason`, `cancelled_at`, `created_by`, `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (id, host_id)`; composite FK `(class_series_id, host_id) -> class_series(id, host_id) ON DELETE CASCADE`; `UNIQUE (class_series_id, starts_at)`; `CHECK (spots_allocated >= 0 AND (effective_capacity IS NULL OR spots_allocated <= effective_capacity))`.
- **Normalization Check:** **Intentional controlled exceptions (non-3NF):** `host_id` is composite-FK propagated for cross-tenant protection in `bookings`; `spots_allocated` & `effective_capacity` enforce atomic session capacity under concurrency.

#### `public.class_pass_products` & `public.class_pass_eligible_series`
- **Columns (`class_pass_products`):** `id` (`bigint IDENTITY PK`), `public_id`, `host_id` (`-> hosts(id) ON DELETE CASCADE`), `title`, `description`, `credits_total` (`> 0`), `price_cents` (`>= 0`), `currency` (`char(3)` — required if `price_cents > 0`), `validity_days` (`> 0`), `applies_to_all_series` (`boolean`), `allow_refunds`, `allow_partial_use_refund`, host cancellation/refund summary fields, `is_active`, `created_by`, `created_at`, `updated_at`. `UNIQUE (id, host_id)`.
- **Columns (`class_pass_eligible_series`):** `pass_product_id`, `class_series_id`, `host_id`, `PRIMARY KEY (pass_product_id, class_series_id)`, dual composite FKs `(pass_product_id, host_id)` and `(class_series_id, host_id)`.
- **Normalization:** `class_pass_products` is **BCNF**; `class_pass_eligible_series` propagates `host_id` strictly via dual composite FKs to prevent cross-host links.

#### `public.participant_class_passes`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id`, `user_id` (`-> profiles(id)`), **`host_id`** (`-> hosts(id)`), `pass_product_id`, `pass_title_snapshot`, `credits_granted` (`> 0`), **`credits_remaining_cached`** (`0..credits_granted`), `status` (`'pending_payment' | 'active' | 'exhausted' | 'expired' | 'refunded' | 'voided'`), `purchased_at`, `activated_at`, `expires_at`, `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (id, host_id)`; composite FK `(pass_product_id, host_id) -> class_pass_products(id, host_id) ON DELETE RESTRICT`.
- **Normalization Check:** **Intentional controlled exceptions:** `host_id` enforces one-host ownership; `credits_remaining_cached` caches the sum of ledger deltas under row lock so credit deductions cannot race negative.

#### `public.class_credit_ledger_entries`
- **Columns:** `id` (`bigint IDENTITY PK`), `class_pass_id`, **`host_id`**, `user_id` (`-> profiles(id)`), `entry_type` (`public.credit_ledger_entry_type`), `credits_delta` (`<> 0`), **`balance_after`** (`>= 0`), `booking_item_id` (`-> booking_items(id)`), `payment_id` (`-> payments(id)`), `actor_user_id` (`-> profiles(id)`), `idempotency_key` (`UNIQUE`), `reason`, `created_at`.
- **Constraints / Triggers:** `BEFORE UPDATE OR DELETE` trigger calls `private.forbid_row_mutation()`; composite FK `(class_pass_id, host_id)`.
- **Normalization Check:** **Intentional controlled exceptions:** `host_id`, `user_id`, and `balance_after` give direct tenant RLS and point-in-time auditability on an append-only ledger.

### 5.5 Fees, Discounts, Bookings, Payments, Refunds & Webhooks

#### `public.event_platform_fee_rules`
- **Columns:** `id` (`bigint IDENTITY PK`), `applies_to` (`'event' | 'class' | 'class_pass'`), `currency` (`char(3) NOT NULL`), `fee_basis` (`'per_ticket' | 'per_booking'`), `min_unit_price_cents` (`integer >= 0`), `max_unit_price_cents` (`integer >= min_unit_price_cents`), `fixed_fee_cents` (`>= 0`), `applies_to_free_bookings` (`boolean NOT NULL DEFAULT false`), `zero_net_discount_policy` (`public.zero_net_discount_fee_policy NOT NULL DEFAULT 'pending_po_decision'` — `'pending_po_decision' | 'waive_fee' | 'charge_pre_discount_fee'`), `effective_from` (`timestamptz NOT NULL`), `effective_to` (`> effective_from`), `is_active`, `created_by_operator_id` (`-> platform_operators(id)` nullable for seeded PO tiers), `created_at`.
- **Constraints / Triggers:** `BEFORE INSERT OR UPDATE` trigger `private.validate_fee_rule_window()` forbids overlapping `tstzrange` + `int8range` unit-price brackets per `(applies_to, currency)` where `is_active`. **Confirmed `AUD` Event tiers seeded** (`$0.00 -> 0c` (`waive_fee`), `$0.01..$5.00 -> 15c`, `>$5.00 -> 50c` `per_ticket` with `zero_net_discount_policy = 'pending_po_decision'`); unconfirmed currencies and `class` / `class_pass` fee schedules remain empty.
- **Normalization:** **BCNF**.

#### `public.discount_codes` & `public.discount_redemptions`
- **Columns (`discount_codes`):** `id` (`bigint IDENTITY PK`), `funding_source` (`'host' | 'platform'`), `owner_host_id` (`-> hosts(id)`), `code` (trimmed uppercase regex), `discount_type` (`'percent' | 'fixed_amount'`), `percent_bps` (`1..10000`), `amount_off_cents` (`> 0`), `currency`, `scope_type`, `target_host_id`, `target_event_id`, `target_class_series_id`, `max_redemptions`, **`redemptions_count`**, `max_redemptions_per_user`, `starts_at`, `expires_at`, `is_active`, `created_by_user_id`, `created_at`, `updated_at`.
- **Constraints / Triggers:** `CHECK` ties `(funding_source = 'host' AND owner_host_id IS NOT NULL) OR (funding_source = 'platform' AND owner_host_id IS NULL)`; trigger `private.validate_discount_code_scope()` prevents host-funded promos targeting any foreign host, event, or series; unique `(coalesce(owner_host_id, 0), code)`.
- **Columns (`discount_redemptions`):** `id`, `discount_code_id`, `user_id`, `booking_id`, `class_pass_id` (`booking_id XOR class_pass_id`), `funding_source_snapshot`, `code_snapshot`, `discount_applied_cents`, `status` (`'held' | 'applied' | 'reversed'`), `created_at`, `updated_at`.
- **Normalization Check:** `redemptions_count` is lock-maintained under concurrency; `discount_redemptions` stores immutable checkout-time snapshots (**3NF**).

#### `public.bookings`
- **Columns:** `id` (`bigint IDENTITY PK`), `public_id` (`uuid UNIQUE`), `booking_reference` (`text UNIQUE`), `idempotency_key` (`text UNIQUE`), **`host_id`** (`-> hosts(id)`), `user_id` (`-> profiles(id)`), `target_kind` (`'event' | 'class'`), `event_id`, `class_session_id`, `status` (`'pending_payment' | 'awaiting_manual_confirmation' | 'confirmed' | 'cancelled' | 'expired'`), `hold_expires_at`, `attendance_status` (`'not_applicable' | 'unrecorded' | 'checked_in' | 'no_show' | 'excused'`), `checked_in_count` (`>= 0`), `attendance_recorded_at`, `attendance_recorded_by`, `cancelled_at`, `cancelled_by_user_id`, `cancellation_reason`, `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (id, host_id)`, `UNIQUE (id, event_id)`, `UNIQUE (id, class_session_id)`; exclusive target arc `event_id XOR class_session_id`; composite FKs `(event_id, host_id)` & `(class_session_id, host_id)`; partial unique active class spot `(class_session_id, user_id) WHERE class_session_id IS NOT NULL AND status IN ('pending_payment','awaiting_manual_confirmation','confirmed')`.
- **Normalization Check:** **Intentional controlled propagation:** `host_id` creates a transitive dependency locked via composite FKs so downstream items, payments, refunds, and RLS share one unforgeable tenant boundary.

#### `public.booking_items`
- **Columns:** `id` (`bigint IDENTITY PK`), `booking_id`, **`host_id`**, `item_kind` (`'event_ticket' | 'class_spot'`), `event_id`, `ticket_type_id`, `class_session_id`, `settlement_method` (`'stripe_card' | 'cash' | 'payid' | 'class_credit' | 'free'`), `quantity` (`> 0`), `pricing_tier_snapshot` (`'early_bird' | 'standard' | 'free' | 'class_pass'`), `unit_price_cents_snapshot`, `line_gross_cents`, `host_discount_cents`, `platform_discount_cents`, `line_net_due_cents`, `fee_rule_id`, `unit_platform_fee_cents_snapshot`, `line_platform_fee_cents_snapshot`, `credit_cost_snapshot`, `class_pass_id`, `created_at`.
- **Constraints:** Six composite FKs (`booking_id+host_id`, `booking_id+event_id`, `booking_id+class_session_id`, `ticket_type_id+event_id`, `class_session_id+host_id`, `class_pass_id+host_id`) plus strict arithmetic checks (`line_gross_cents = unit_price_cents_snapshot * quantity`, `line_net_due_cents = line_gross_cents - host_discount_cents - platform_discount_cents`).
- **Normalization Check:** Snapshot columns are immutable purchase-time historical facts (**3NF**).

#### `public.payments`, `public.refunds`, `public.offline_platform_fee_records`, `public.stripe_webhook_events`
- **`payments`:** Exclusive arc `booking_id XOR class_pass_id` + composite host FKs `(booking_id, host_id)` and `(class_pass_id, host_id)`; unique `idempotency_key` + unique Stripe IDs (`stripe_checkout_session_id`, `stripe_payment_intent_id`, `stripe_charge_id`); partial unique `succeeded` index per `booking_id` and `class_pass_id`; money bounds check (`amount_captured_cents <= amount_due_cents`).
- **`refunds`:** Composite FK `(payment_id, host_id) -> payments(id, host_id)`; `amount_cents > 0`; `credits_clawback_requested` (`integer >= 0`); `stripe_refund_id UNIQUE`; locks `participant_class_passes` -> `payments` inside `record_refund_request` so total requested/pending/succeeded refunds cannot exceed `amount_captured_cents`, checks host `allow_refunds` / `allow_partial_use_refund` policies, and settles immutable `'refund_clawback'` ledger entries + `'refunded'` pass status on manual or Stripe webhook refund completion.
- **`offline_platform_fee_records`:** `fee_source` (`'manual_payment' | 'zero_net_discount'`); nullable `payment_id` strictly for `'zero_net_discount'` discount accruals (unique per `payment_id` and per zero-net `booking_id`); composite FKs `(booking_id, host_id)` and `(payment_id, host_id)` track accrued offline obligations (`accrued -> invoiced -> settled/waived/voided_refund`).
- **`stripe_webhook_events`:** `stripe_event_id UNIQUE`; delete blocked by `private.forbid_webhook_delete()`; zero `anon`/`authenticated` access (`service_role` only).

### 5.6 Attendance, Dormant No-Show Policies, Restrictions & Notifications

- **`public.host_no_show_policies`:** Proposed by host (`policies.manage`); trigger `private.guard_unapproved_no_show_policy()` keeps `'pending_review'`, `'approved'`, and `is_active = true` blocked (`42501`) until PO approval/activation design is signed off; `validate_no_show_policy_scope()` blocks overlapping scopes. **BCNF**.
- **`public.host_participant_restrictions`:** Strictly scoped to `(host_id, user_id)` — never blocks participants at other hosts; active window enforces `starts_at <= now() AND (ends_at IS NULL OR ends_at > now())` consistently across `create_event_booking`, `create_class_booking`, `purchase_class_pass` (forward migration `0007`), and `MockBackend`; trigger `private.guard_automated_restrictions()` blocks `'no_show_policy'` / `'late_cancellation'` automation (`42501`) while permitting manual host restrictions (`'manual'`). Forward migration `0007` restricts direct `SELECT` to authorized host/operator callers (`restrictions_select_host_or_op`), preventing restricted participants from reading `participant_reason` or `internal_note`. **BCNF**.
- **`public.notifications` & `public.notification_deliveries`:** Clean **BCNF** separation between user-facing inbox rows (`recipient_user_id`, `read_at`) and backend outbound delivery retry/PII logs (`destination_address`, `provider_message_id`, `attempts`, `last_error` restricted to `service_role`).

---

## 6. Deliverable 4: State-Transition Diagrams

### 6.1 Booking Lifecycle (`public.bookings.status`)
```mermaid
stateDiagram-v2
    [*] --> pending_payment : Stripe checkout with hold_expires_at
    [*] --> awaiting_manual_confirmation : Cash or PayID selected
    [*] --> confirmed : Free booking or Class Credit redeemed

    pending_payment --> confirmed : Verified Stripe succeeded webhook
    pending_payment --> expired : Hold TTL elapsed before capture and releases spots
    pending_payment --> cancelled : User aborts checkout and releases spots

    awaiting_manual_confirmation --> confirmed : Host marks Cash or PayID paid
    awaiting_manual_confirmation --> cancelled : User or Host cancels
    awaiting_manual_confirmation --> expired : Only if host enables manual expiry

    confirmed --> cancelled : User cancels pre-start or Host cancels
```

### 6.2 Payment Lifecycle (`public.payments.status`)
Multiple retry attempts are allowed per booking; partial unique indexes enforce at most **one** `succeeded` payment per `booking_id` or `class_pass_id`.
```mermaid
stateDiagram-v2
    [*] --> initiated : Payment record created
    initiated --> pending_customer_action : Stripe Checkout or Intent created
    initiated --> awaiting_manual_confirmation : Cash or PayID instruction issued
    initiated --> failed : Pre-flight provider error

    pending_customer_action --> succeeded : Verified Stripe succeeded webhook
    pending_customer_action --> failed : Webhook payment failed
    pending_customer_action --> expired : Checkout session expired
    pending_customer_action --> cancelled : Booking cancelled before capture

    awaiting_manual_confirmation --> succeeded : Host confirms manual payment
    awaiting_manual_confirmation --> cancelled : Cancelled before host confirmation
    awaiting_manual_confirmation --> expired : Unconfirmed payment window lapsed
```

### 6.3 Refund Lifecycle (`public.refunds.status`)
Multiple partial refunds stay independent of `payments.status = 'succeeded'` and `bookings.status`.
```mermaid
stateDiagram-v2
    [*] --> requested : Refund recorded by Host or late-webhook oversell
    requested --> pending_provider : Stripe refund API submitted
    requested --> succeeded : Manual Cash or PayID refund recorded
    requested --> cancelled : Cancelled prior to submission

    pending_provider --> succeeded : Verified Stripe charge refunded webhook
    pending_provider --> failed : Stripe refund failure
    failed --> requested : Operator retries refund
```

### 6.4 Class Pass & Credit Ledger Lifecycle
`participant_class_passes.status` stays synchronized with immutable rows in `class_credit_ledger_entries`.
```mermaid
stateDiagram-v2
    [*] --> pending_payment : Paid pass checkout started
    [*] --> active : Free or paid pass grants credits

    pending_payment --> active : Payment succeeded grants credits
    pending_payment --> voided : Checkout failed or cancelled

    active --> active : redeem_booking, manual_adjustment (auto restore disabled)
    active --> exhausted : credits_remaining_cached reaches zero
    exhausted --> active : manual_adjustment (auto restore disabled pending PO)

    active --> expired : expires_at passed writes expire entry
    active --> refunded : Refund writes clawback entry
    exhausted --> refunded : Refund adjustment
    active --> voided : Pass voided
```

---

## 7. Deliverable 5: Permission Matrix & Governance (`23` SQL Seeded Keys / `23` Wired in App)

All `23` keys are seeded in `public.permissions` in [20261220000001_foundation_identity_hosts_rbac.sql](./supabase/migrations/20261220000001_foundation_identity_hosts_rbac.sql) (lines 546–568), and all **`23`** keys (`20` grantable, `3` non-grantable/singleton: `workspace.view`, `team.permissions`, `payments.settings`) are now wired in [src/lib/backend/permissions.ts](./src/lib/backend/permissions.ts) (`HOST_ACTIONS`). Non-Owner defaults (`admin`, `manager`, `staff`) remain fail-closed at `workspace.view` + `team.view` until Product Owner approval. `bookings.manage` is wired into the permission model while host-initiated booking cancellation, automatic refunds, and credit restoration remain fail-closed pending PO rules.  
Tags: **`CONFIRMED`** (repo / `2026-12-09` PO decision / `F-2`), **`PROPOSED`** (pending PO default table assignment), **`UNRESOLVED (PO)`** (currently denied by default for Staff/Manager/Admin unless Owner grants an explicit override or PO updates `host_role_default_permissions`).

| Permission Key | Category | Public / Participant | Staff (DB Current) | Manager (DB Current) | Admin (DB Current) | Owner (`CONFIRMED`) | `payments.settings` Holder (`CONFIRMED`) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `workspace.view` | `workspace` | Deny | **Allow (`CONFIRMED`)** | **Allow (`CONFIRMED`)** | **Allow (`CONFIRMED`)** | **Allow** | Inherited (`non-grantable`) |
| `team.permissions` | `team` | Deny | Never (`CONFIRMED`) | Never (`CONFIRMED`) | Never (`CONFIRMED`) | **Exclusive (`CONFIRMED`)** | No |
| `payments.settings` | `finance` | Deny | Only if designated | Only if designated | Only if designated | Initial holder; reassignable | **Singleton Allow (`CONFIRMED`)** |
| `profile.edit` | `workspace` | Deny | Override / **UNRESOLVED** | Override / **UNRESOLVED** | Override / **UNRESOLVED** *(PO)* | **Allow** | No |
| `settings.edit` | `workspace` | Deny | Override / **UNRESOLVED** | Override / **UNRESOLVED** | Override / **UNRESOLVED** *(PO)* | **Allow** | No |
| `team.view` | `team` | Deny | **Allow (`CONFIRMED`)** | **Allow (`CONFIRMED`)** | **Allow (`CONFIRMED`)** | **Allow** | No |
| *(F-2 Team Sign-In Emails)* | `privacy` | Own only | Own only (**`CONFIRMED F-2`**) | Own only (**`CONFIRMED F-2`**) | Own only (**`CONFIRMED F-2`**) | **All teammates (`CONFIRMED F-2`)** | Own only |
| `team.invite` | `team` | Deny | Override | Override | Override / **UNRESOLVED (PO)** | **Allow** | No |
| `team.manage` | `team` | Deny | Override | Override | Override / **UNRESOLVED (PO)** | **Allow** | No |
| `schedule.manage` | `schedule` | Deny | Override | Override / **UNRESOLVED** | Override / **UNRESOLVED (PO)** | **Allow** | No |
| `events.manage` | `events` | Deny | Override | Override / **UNRESOLVED** | Override / **UNRESOLVED** | **Allow** | No |
| `tickets.manage` | `events` | Deny | Override | Override / **UNRESOLVED** | Override / **UNRESOLVED** | **Allow** | No |
| `classes.manage` | `classes` | Deny | Override | Override / **UNRESOLVED** | Override / **UNRESOLVED** | **Allow** | No |
| `bookings.view` | `bookings` | Own bookings | Override / **UNRESOLVED** | Override | Override / **UNRESOLVED** | **Allow** | No |
| `bookings.manage` | `bookings` | Cancel own pre-start | Override | Override | Override / **UNRESOLVED** | **Allow** | No |
| `attendance.record` | `bookings` | Deny | Override / **UNRESOLVED** | Override | Override / **UNRESOLVED** | **Allow** | No |
| `payments.manual_confirm` | `finance` | Deny | Override | Override | Override / **UNRESOLVED** | **Allow** | **Deny (`CONFIRMED` isolated)** |
| `refunds.manage` | `finance` | Deny | Override | Override | Override / **UNRESOLVED** | **Allow** | **Deny (`CONFIRMED` isolated)** |
| `discounts.manage` | `marketing` | Deny | Override | Override | Override / **UNRESOLVED** | **Allow** | No |
| `passes.manage` | `classes` | Own passes | Override | Override | Override / **UNRESOLVED** | **Allow** | No |
| `policies.manage` | `policies` | Deny | Override | Override | Override / **UNRESOLVED** | Propose (`draft` only until PO approval) | No |
| `restrictions.manage` | `policies` | Deny (generic RPC block only) | Override | Override | Override / **UNRESOLVED** | **Allow** (manual only) | No |
| `reports.view` | `reports` | Own receipts | Override | Override | Override / **UNRESOLVED** | **Allow** | **Deny (`CONFIRMED` isolated)** |
| `finance.view` | `finance` | Own receipts | Override | Override | Override / **UNRESOLVED** | **Allow** | **Deny (`CONFIRMED` isolated)** |

---

## 8. Deliverable 6: Transaction Safety, Security & Implemented RPC Reference

### 8.1 Concurrency, Global Lock Order & Webhook Recovery
1. **Topological Global Lock Order:** Mutating RPCs in `0004` acquire `FOR UPDATE` row locks strictly in dependency order:
   `hosts` -> `host_memberships` -> `host_invitations` -> `events` -> `event_ticket_types` (`ORDER BY id ASC`) -> `class_series` -> `class_sessions` -> `participant_class_passes` -> `discount_codes` -> `bookings` -> `booking_items` -> `payments` -> `refunds` -> `offline_platform_fee_records` -> `host_participant_restrictions` -> `host_audit_logs`.
2. **External Payment API Calls Outside Transactions:** Booking/pass RPCs lock inventory/credits, write holds/ledgers, and **commit** quickly before calling Stripe APIs with deterministic `idempotency_key`s.
3. **Late-Webhook Race Handling (`apply_stripe_webhook_event`):**
   - Stores verified event in `stripe_webhook_events` (`stripe_event_id UNIQUE`) for idempotency.
   - If a Stripe payment succeeds after `release_expired_booking_holds` expired the hold: locks inventory and re-promotes `expired -> confirmed` if spots remain; otherwise marks `payment = succeeded`, keeps `booking = expired` (zero overbooking), inserts a `refunds` (`requested`, `'duplicate'`) row, and emits notifications!
4. **Class Credit Serialization:** Locks `participant_class_passes FOR UPDATE`, checks `status = 'active'` and expiry, inserts immutable `class_credit_ledger_entries` with running `balance_after`, and updates `credits_remaining_cached` + status (`active` <-> `exhausted`).
5. **Cancellation Safety (`cancel_booking`):** Self-cancellation strictly blocks cancelling already-started events (`events.starts_at <= now()`) or sessions (`class_sessions.starts_at <= now()`). Per forward migration `0007`, automatic class-pass credit restoration (`restore_cancellation` / `restore_host_cancelled`) and automatic forfeiture ledger writes are disabled/fail-closed pending PO approval; manual credit updates remain explicit via `adjust_class_credits()`.

### 8.2 2026 Supabase Security Posture (`0004`)
- **Explicit Least-Privilege Grants:** `revoke all on all tables in schema public from public, anon, authenticated;` followed by minimal column/table grants. `stripe_webhook_events`, `notification_deliveries`, and `offline_platform_fee_records` grant **zero** access to `anon`. `hosts` hides `created_by` from `anon`/`authenticated` `SELECT` column grants.
- **Role-Separated RLS Policies:** Every policy declares explicit `TO anon` or `TO authenticated`; `TO anon` policies never invoke `private.*` helpers (`REVOKE EXECUTE FROM PUBLIC, anon`). Auth predicates wrap `(select auth.uid())` and `(select private.*)` for per-statement caching.
- **6 Private Security Helpers (`SET search_path = ''`, `SECURITY DEFINER`):** `private.effective_host_permissions`, `private.has_host_permission`, `private.is_host_owner`, `private.is_platform_operator`, `private.current_user_verified_email`, `private.shares_host_with`.
- **5 `SECURITY INVOKER` Discovery Views:** `public.public_hosts`, `public.public_events`, `public.public_class_sessions`, `public.public_external_event_listings`, and unified `public.public_discovery_feed`.

### 8.3 Implemented SQL Transactional RPCs (`0004`–`0008`: `49` Public Functions)

*Note: Module 3 reconciliation migration `0007` replaces `create_event_booking`, `create_class_booking`, `cancel_booking`, and `purchase_class_pass` in place, and Module 5 migration `0008` adds `set_activity_attendance_mode`, `create_host_participant_restriction`, `lift_host_participant_restriction`, `get_host_operational_report`, `mark_notification_read`, `mark_all_notifications_read` (plus `notifications.dedup_key`). Neither `0007` nor `0008` has been executed against live PostgreSQL/Supabase yet. No `public.check_my_host_permission` RPC exists; Edge Function scaffolds call `public.get_host_workspace(p_handle)` instead.*

| Area | RPC Function (Schema `public`) | Caller Grants | Key Behaviour |
| --- | --- | --- | --- |
| **Host & Workspace** | `create_host(p_name, p_handle, p_host_type, p_activity_focus, p_city, p_suburb, p_timezone)` | `authenticated` | Creates host, active `owner` + `is_payment_settings_holder` membership, and audit entry. |
| | `update_host_profile(...)` / `update_host_settings(...)` | `authenticated` | Enforces `profile.edit` / `settings.edit` + IANA timezone validation + audit log. |
| | `get_host_workspace(p_handle)` | `authenticated` | Returns `public_hosts` projection, active membership role/status, and resolved `permissions[]`. |
| | `follow_host(p_handle)` / `unfollow_host(p_handle)` | `authenticated` | Idempotent host follow/unfollow for active hosts. |
| **Team & RBAC** | `get_host_members(p_host_id)` | `authenticated` | Enforces `team.view` + Decision **F-2** (returns teammate emails strictly to Owner or self). |
| | `change_member_access(p_host_id, p_membership_id, p_role, p_wanted_grantables)` | `authenticated` | Owner-only (`team.permissions`); updates role and computes diff rows in `host_membership_permission_overrides`. |
| | `set_member_status(p_host_id, p_membership_id, p_status)` | `authenticated` | Enforces `team.manage`; blocks targeting Owner; transfers `is_payment_settings_holder` back to Owner if removed (holds without auto-transfer on suspension). |
| | `set_payment_settings_holder(p_host_id, p_membership_id)` | `authenticated` | Owner-only; atomically rotates singleton `is_payment_settings_holder`. |
| | `create_invitation`, `revoke_invitation`, `review_invitation`, `accept_invitation`, `decline_invitation` | `authenticated` | Token-hashed invitation lifecycle verifying email match + audit trail. |
| **Events & Tickets (Module 2)** | `upsert_event(...)` | `authenticated` | Enforces `events.manage`; creates/edits draft or published Event, rejects `^data:` image strings, validates category & IANA timezone, audits `event.created` / `event.updated`. |
| | `upsert_event_ticket_type(...)` | `authenticated` | Enforces `tickets.manage`; non-clobbering partial updates (`NULL` defaults + explicit clear flags), integer minor units, duplicate active name check (`23505`), per-tier cap vs. `overall_capacity`, audits `ticket_type.upserted`. |
| | `delete_event_ticket_type(p_host_id, p_event_id, p_ticket_type_id)` | `authenticated` | Enforces `tickets.manage`; draft-only and unallocated-only hard delete, audits `ticket_type.deleted`. |
| | `publish_event(p_host_id, p_event_id)` | `authenticated` | Enforces `events.manage`; validates title, city, venue/address, end > start, and `>= 1` active ticket tier, audits `event.published`. |
| | `unpublish_event(p_host_id, p_event_id)` | `authenticated` | Enforces `events.manage`; moves `published` -> `draft` only when `total_allocated = 0` and no active/pending bookings exist, audits `event.unpublished`. |
| | `cancel_event(p_host_id, p_event_id, p_reason)` | `authenticated` | Enforces `events.manage` / `schedule.manage`; requires non-empty reason (`22023`), blocks already-cancelled and `completed` events (`0006`), preserves record & audits `event.cancelled`. |
| **Classes, Slots & Sessions (Module 2)** | `upsert_class_series(...)` | `authenticated` | Enforces `classes.manage`; non-clobbering partial updates (`NULL` defaults + clear flags for image, capacity, series dates), rejects `^data:` payloads, validates category & IANA timezone, audits `class_series.created` / `class_series.updated`. |
| | `set_class_series_status(p_host_id, p_series_id, p_status)` | `authenticated` | Enforces `classes.manage`; pause/resume/archive (`NULL` rejected, no-op skipped), audits `class_series.status_changed`. |
| | `replace_class_recurrence_slots(p_host_id, p_series_id, p_slots)` | `authenticated` | Enforces `classes.manage`; blocks `archived` and non-recurring series; soft-deactivates old active slots (preserving session FKs) & inserts new slots, audits `class_slots.updated`. |
| | `upsert_class_recurrence_slot(...)` | `authenticated` | Enforces `classes.manage`; adds or edits one active weekday/time slot cleanly without altering siblings or history, blocks `archived`/inactive slots, audits `class_slot.upserted`. |
| | `deactivate_class_recurrence_slot(p_host_id, p_series_id, p_slot_id)` | `authenticated` | Enforces `classes.manage`; soft-deactivates one slot (`is_active = false`), preserving historical sessions referencing it, audits `class_slot.deactivated`. |
| | `generate_class_sessions(p_host_id, p_series_id, p_from_date, p_until_date)` | `authenticated` | Enforces `classes.manage` / `schedule.manage`; locks `class_series FOR UPDATE`, requires `active` + `is_recurring`, per-call batch cap `<= 366` days, DST-safe `AT TIME ZONE`, `ON CONFLICT (class_series_id, starts_at) DO NOTHING` (never duplicates or resurrects cancelled sessions). |
| | `create_class_session(...)` | `authenticated` | Enforces `classes.manage` / `schedule.manage`; adds one-off session on active class series, audits `class_session.created`. |
| | `update_class_session(...)` | `authenticated` | Enforces `classes.manage` / `schedule.manage`; edits individual scheduled session overrides without altering siblings/slots, blocks `cancelled`/`completed`, audits `class_session.updated`. |
| | `cancel_class_session(p_host_id, p_session_id, p_reason)` | `authenticated` | Enforces `classes.manage` / `schedule.manage`; cancels future scheduled session (preserves historical row), audits `class_session.cancelled`. |
| **Bookings & Commerce** | `create_event_booking(p_event_id, p_ticket_lines, p_payment_method, p_discount_code, p_hold_expires_at, p_idempotency_key)` | `authenticated` | Checks host restrictions, locks event + ordered ticket tiers, applies Early Bird quota splits, discounts, fixed Event fee snapshots, creates `bookings` + `booking_items` + `payments`. |
| | `create_class_booking(p_class_session_id, p_settlement, p_class_pass_id, p_hold_expires_at, p_idempotency_key)` | `authenticated` | Enforces active spot uniqueness, locks session (+ class pass if `class_credit`), writes credit ledger entry if applicable. |
| | `cancel_booking(p_booking_id, p_reason, p_forfeit_credit)` | `authenticated` | Participant pre-start cancel or host `bookings.manage` cancel; releases spots & reverses held discounts. Forward migration `0007` disables automatic credit restoration/forfeiture pending PO sign-off (`p_forfeit_credit` retained for signature compatibility only). |
| | `confirm_manual_payment(p_host_id, p_payment_id, p_note)` | `authenticated` | Enforces `payments.manual_confirm`; locks global hierarchy, promotes Cash/PayID booking or activates Class Pass + writes initial grant credit ledger entry, and records idempotent `offline_platform_fee_records` on Event bookings. |
| | `get_booking_manual_payment_instructions(p_booking_id)` | `authenticated` | Participant-only RPC returning manual Cash/PayID payment instructions for their awaiting booking without exposing `host_payment_accounts` RLS. |
| | `purchase_class_pass(p_pass_product_id, p_payment_method, p_expires_at, p_idempotency_key)` | `authenticated` | Instantiates `participant_class_passes` and credits on free/paid purchase. |
| | `adjust_class_credits(p_host_id, p_class_pass_id, p_delta, p_reason, p_idempotency_key)` | `authenticated` | Enforces `passes.manage`; atomic row-locked `manual_adjustment` credit ledger mutation. |
| | `record_refund_request(p_host_id, p_payment_id, p_amount_cents, p_refund_method, p_reason, p_reason_detail, p_fee_refund_cents, p_credits_to_clawback)` | `authenticated` | Enforces `refunds.manage`; locks `participant_class_passes` -> `payments`; checks ceiling & host pass-refund policy; applies `'refund_clawback'` + `'refunded'` status immediately on manual pass refunds or stores target clawback for Stripe webhook completion. |
| **Attendance, Operations & Notifications** | `record_booking_attendance(p_host_id, p_booking_id, p_status, p_checked_in_count)` | `authenticated` | Enforces `attendance.record`; updates attendance columns + audit log without altering booking/payment/credit/restriction state. |
| *(Module 5 · Migration `0008`, pending PG run)* | `set_activity_attendance_mode`, `create_host_participant_restriction`, `lift_host_participant_restriction` | `authenticated` | Enforces `events.manage` / `classes.manage` and `restrictions.manage` (blocks automated `no_show_policy` / `late_cancellation`). |
| | `get_host_operational_report(p_host_id)` | `authenticated` | Enforces `reports.view`; returns non-financial counts, capacity utilisation, and restriction counts without attendee emails. |
| | `mark_notification_read`, `mark_all_notifications_read` | `authenticated` | Updates `notifications.read_at` strictly for `recipient_user_id = auth.uid()`. |
| | `get_host_financial_summary(p_host_id, p_from, p_to)` | `authenticated` | Enforces `finance.view`; aggregates per currency across `payments`, confirmed zero-net discount items, offline fees & succeeded refunds (`payments.settings` excluded). |
| **System Workers** | `apply_stripe_webhook_event(...)` | **`service_role` only** | Verified Stripe webhook processor with global lock order, idempotency inbox, pass activation/expiry, refund clawback on `refund.updated`, discount restore, audit logs & late-webhook oversell refund fallback. |
| | `release_expired_booking_holds(p_limit)` | **`service_role` only** | Locks parent inventory before `bookings FOR UPDATE SKIP LOCKED`; releases lapsed Stripe holds and skips `awaiting_manual_confirmation` unless host enables manual auto-expiry. |

---

## 9. Deliverable 7: Migration Map, App Dependency Impact & Rollback Plan

### 9.1 Delivered SQL & Edge Function File Map
1. [20261220000001_foundation_identity_hosts_rbac.sql](./supabase/migrations/20261220000001_foundation_identity_hosts_rbac.sql) (586 lines) — `private` schema, 12 enums, shared triggers (`host_audit_logs_action_chk` supports underscore entities, `host_audit_logs.host_id` `ON DELETE RESTRICT`), 11 foundation/RBAC tables, 23 permissions + confirmed baseline defaults.
2. [20261220000002_events_classes_passes_discovery.sql](./supabase/migrations/20261220000002_events_classes_passes_discovery.sql) (786 lines) — 10 enums (`attendance_tracking_mode = 'disabled' | 'optional'`, `stripe_onboarding_status = 'not_connected' | 'onboarding' | 'restricted' | 'enabled'`, `payid_identifier_type = 'email' | 'phone' | 'abn'`), timezone/session/currency sync triggers, 11 events/classes/passes/ledger tables + host-configurable cancellation & Cash/PayID hold columns.
3. [20261220000003_bookings_commerce_stripe_fees.sql](./supabase/migrations/20261220000003_bookings_commerce_stripe_fees.sql) (773 lines) — 20 enums (adds `zero_net_discount_fee_policy`), time-window + unit-price-bracket fee validation triggers, 9 bookings/commerce/Stripe/fee tables + confirmed `AUD` Event tiers + `refunds.credits_clawback_requested` + `bookings.idempotency_key`.
4. [20261220000004_policies_notifications_security_rpcs.sql](./supabase/migrations/20261220000004_policies_notifications_security_rpcs.sql) (4,662 lines) — 9 enums, 4 policy/restriction/notification tables + PO-gate triggers, `private` helpers, strict RLS & grants across all 35 tables (`payments.settings` isolated to `host_payment_accounts`), 5 `SECURITY INVOKER` views, and 29 baseline RPCs.
5. [20261221000001_module2_events_classes_rpcs.sql](./supabase/migrations/20261221000001_module2_events_classes_rpcs.sql) (1,069 lines) — Idempotent seed of 11 active `public.categories`, `^data:` storage-path constraints, public cancelled-session hiding, per-tier capacity triggers, and 10 Module 2 Events/Classes RPCs.
6. [20261221000002_module2_audit_corrections.sql](./supabase/migrations/20261221000002_module2_audit_corrections.sql) (774 lines) — Forward audit fixes: `event_ticket_types_active_name_uidx`, `propagate_series_capacity()` restricted to `status = 'scheduled'`, `authenticated` execute revoke on Module 2 private trigger helpers, non-clobbering `upsert_event_ticket_type` and `upsert_class_series`, `unpublish_event`, `cancel_event` `completed` guard, `set_class_series_status` NULL/no-op guards, `replace_class_recurrence_slots` archived guard, `upsert_class_recurrence_slot`, and `deactivate_class_recurrence_slot`.
7. [20261224000001_module3_audit_reconciliation.sql](./supabase/migrations/20261224000001_module3_audit_reconciliation.sql) (1,180 lines) — Forward Module 3 audit reconciliation *(not yet executed against PostgreSQL/Supabase)*: disables automatic `restore_cancellation` / `restore_host_cancelled` credit restoration in `cancel_booking()`, aligns `r.starts_at <= now()` + `(r.ends_at IS NULL OR r.ends_at > now())` restriction windows across `create_event_booking()`, `create_class_booking()`, and `purchase_class_pass()`, and replaces `restrictions_select_subject_or_host` with `restrictions_select_host_or_op` so restricted participants cannot read `participant_reason` or `internal_note`.
8. [20261225000001_module5_host_operations.sql](./supabase/migrations/20261225000001_module5_host_operations.sql) — Additive Module 5 SQL migration *(not yet executed against PostgreSQL/Supabase)*: adds `notifications.dedup_key` + unique partial index plus `set_activity_attendance_mode`, `create_host_participant_restriction`, `lift_host_participant_restriction`, `get_host_operational_report`, `mark_notification_read`, and `mark_all_notifications_read`.
9. [01_architecture_verification.sql](./supabase/tests/01_architecture_verification.sql) (410 lines) — 38 pgTAP assertions (`plan(38)`).
10. [02_module2_events_classes.sql](./supabase/tests/02_module2_events_classes.sql) (353 lines) — Module 2 SQL regression assertions.
11. [03_module3_audit_reconciliation.sql](./supabase/tests/03_module3_audit_reconciliation.sql) (220 lines) — Module 3 audit reconciliation SQL assertions *(not yet executed against PostgreSQL/Supabase)*.
12. **Unwired Deno Edge Function Scaffolds (`supabase/functions/` — NOT deployed or executed):**
    - [_shared/stripe.ts](./supabase/functions/_shared/stripe.ts) (117 lines) — Web Crypto HMAC-SHA256 `verifyStripeSignature`, `Stripe-Account` Standard Connect request helper, `STRIPE_TEST_MODE_ONLY` `sk_test_`/`rk_test_` guard.
    - [stripe-connect-oauth/index.ts](./supabase/functions/stripe-connect-oauth/index.ts) (105 lines) — Standard Connect OAuth start/exchange gated by `get_host_workspace` (`payments.settings`). *Pending: DB-backed OAuth `state` CSRF persistence and enum mapping `'pending'` -> `'onboarding'`.*
    - [stripe-create-checkout/index.ts](./supabase/functions/stripe-create-checkout/index.ts) (95 lines) — Creates Checkout Session on connected account with `payment_intent_data[application_fee_amount]` = fixed `platform_fee_cents`; redirects using `bookings.public_id`.
    - [stripe-create-refund/index.ts](./supabase/functions/stripe-create-refund/index.ts) (86 lines) — Gated by `get_host_workspace` (`refunds.manage`); submits Stripe refund and sets `'pending_provider'` (never `'succeeded'` before webhook).
    - [stripe-webhook/index.ts](./supabase/functions/stripe-webhook/index.ts) (57 lines) — Verifies raw body HMAC-SHA256 signature, rejects `livemode: true` in test mode, calls `public.apply_stripe_webhook_event`.

*Totals across SQL files:* `8` migrations (`0007` and `0008` unexecuted locally), `3` SQL test files, `51` `public.*` enums, `35` `public.*` base tables, `5` `SECURITY INVOKER` discovery views, `48` unique `public.*` RPCs (`42` baseline + `6` in `0008`), `23` seeded permission keys (`23` wired in app), `5` unwired Edge Function files.

### 9.2 Frontend Implementation Layer (`DB_VERSION = 10`, Module 4 Local Models & Migration History)
- **Active Local Adapter:** The React UI runs on `MockBackend` ([index.ts](./src/lib/backend/index.ts), [mockBackend.ts](./src/lib/backend/mockBackend.ts), [seed.ts](./src/lib/backend/seed.ts), `DB_VERSION = 10`). It covers Modules 1 through 4 locally (`Explore`, `EventDetail`, `ClassDetailPublic`, `ExternalEventDetail`, `HostPublicProfile`, `BookingConfirmation`, `EventEditor` Early Bird/payment-method toggles, `/manage/:handle/payments`, `/manage/:handle/discounts`).
- **Pure Shared Pricing Helper ([src/lib/pricing.ts](./src/lib/pricing.ts)):** Integer-cent Early Bird quota splitting (`splitTicketQuantityByTier`), confirmed AUD Event fee lookup (`resolveEventFeeRule`, `computeLinePlatformFeeCents`), percentage/fixed discount calculation (`calculateDiscountTotalCents`), remainder-safe line distribution (`distributeDiscountAcrossLines`), and `STRIPE_FEE_DISCLOSURE`.
- **Module 4 Demo Fixtures (`seed.ts`, `DB_VERSION = 10`):**
  - `hostPaymentAccounts`: `hst_clay` seeded with `acct_ClayTest0001` (`enabled`, `cashEnabled: true`, `payidEnabled: true`, demo PayID `pay@clayandco.example`, `manualPaymentAutoExpireEnabled: false`); `hst_brunswick` and `hst_northside` seeded as `not_connected` with `cashEnabled: true`, `payidEnabled: false`.
  - `eventPlatformFeeRules`: exact confirmed `AUD` Event schedule (`0` -> `0c` `waive_fee`, `1..500` -> `15c` `pending_po_decision`, `501+` -> `50c` `pending_po_decision`); non-`AUD` currencies and `class`/`class_pass` rules remain empty.
  - `discountCodes`: `CLAY10` (host-funded 10%, `specific_event: evt_clay_datenight`) and `JOINIO5` (platform-funded `$5.00` AUD, `events_only`).
  - `tkt_clay_wheel` intentionally keeps `earlyBirdPriceCents: null` so Module 3 pricing assertions (`2 × $65 = $130`) remain valid.
- **Stripe Web Crypto Verification & Test Simulation (`mockBackend.ts`):** Exports `signStripeWebhookPayload` and `verifyStripeWebhookSignature` using `t=<ts>,v1=<hex>` HMAC-SHA256 with constant-time hex compare and 300s timestamp tolerance. `processVerifiedStripeWebhook` validates signatures and `livemode === false`, deduplicates via `stripeWebhookEvents`, confirms pending bookings, handles declines/expiries (including `checkout.session.expired` after a prior `payment_intent.payment_failed`), and queues a `requested` `duplicate` refund on late captures when capacity is full. `simulateTestStripeWebhook` signs synthetic demo payloads with `DEMO_WEBHOOK_SECRET` and runs through the same verifier, gated to the booking participant or host `payments.settings`/`refunds.manage` holder.
- **`localStorage` Migration History (`mockBackend.ts` `load()`):**
  - Current schema: **`DB_VERSION = 10`**.
  - Versions **`4` through `9`** migrate forward in place to `v10`, preserving existing `users`, `profiles`, `hosts`, `hostFollows`, `memberships`, `invitations`, `audit`, `outbox`, `resetTokens`, `categories`, `events`, `eventTicketTypes`, `externalEventListings`, `classSeries`, `classRecurrenceSlots`, `classSessions`, `classPassProducts`, `classPassEligibleSeries`, `participantClassPasses`, `passRefundHolds`, `classCreditLedgerEntries`, `hostParticipantRestrictions`, `bookings`, and `bookingItems`.
  - Migration to `v10` populates missing `hostPaymentAccounts` per host (seeded defaults or `not_connected` with `cashEnabled: true`), seeds `eventPlatformFeeRules` and `discountCodes` when absent, and initializes empty `discountRedemptions`, `payments`, `refunds`, `offlinePlatformFeeRecords`, and `stripeWebhookEvents` arrays.
  - Snapshots with version `< 4` (or corrupt JSON) fall through to `createSeed()`. Historical per-version changelogs for `v1`–`v6` are not recorded separately in code comments and are not assumed here.
  - `localStorage` + best-effort Web Locks (`navigator.locks`) is strictly for local demo usage and does **not** provide ACID concurrency guarantees across separate browsers, devices, or unsupported contexts.

### 9.3 SQL Schema vs. `MockBackend` & Edge Function Discrepancies

| Area | Actual SQL Schema (`0001`–`0007`) | Current App / Scaffold Implementation | Impact for `SupabaseBackend` Swap |
| --- | --- | --- | --- |
| **`stripe_onboarding_status` enum** | `('not_connected', 'onboarding', 'restricted', 'enabled')` (`0002:12`) | `types.ts` uses `'pending'` and `'disconnected'`; `stripe-connect-oauth/index.ts` writes `'pending'` | Edge Function upsert would fail Postgres enum validation until mapped to `'onboarding'` (or enum extended by migration). |
| **`stripe_account_id` regex** | `^acct_[A-Za-z0-9]+$` (`0002:128`, no underscores after `acct_`) | `MockBackend` accepts underscores and generates `acct_test_...` | Synthetic test IDs with underscores fail the SQL `CHECK` constraint; real Stripe Connect IDs are alphanumeric. |
| **Manual payment instructions** | Single `host_payment_accounts.manual_payment_instructions` column (`<= 1000` chars, `0002:116`) | `MockBackend` / `Payments.tsx` split into `cashInstructions` + `payidInstructions` (each `<= 500` chars) | Adapter must combine/split or migrate schema if separate fields are desired. |
| **`bookings.hold_expires_at`** | `CHECK` requires non-null future `hold_expires_at` when `status = 'pending_payment'` (`0003:375`) and `0007:552` requires `p_hold_expires_at` | `MockBackend` keeps `holdExpiresAt: null` on `pending_payment` (default Stripe TTL unresolved) | Live Checkout RPC caller must supply an approved hold TTL timestamp. |
| **`bookings` denormalized fields** | No `payment_status`, `payment_method`, `discount_applied_cents`, `platform_fee_cents`, or `cancellation_credit_outcome` columns on `public.bookings` | `BookingRecord` in `types.ts` stores those convenience fields alongside `payments`, `bookingItems`, `discountRedemptions` | `SupabaseBackend` must derive those view fields from joins across `payments`, `booking_items`, and `discount_redemptions`. |
| **Early Bird price equality** | `early_bird_price_cents <= price_cents` (`0002:275`) | `MockBackend` enforces strict `< priceCents` | Minor validation tightening in `MockBackend`; harmless unless equal prices are requested. |
| **Permissions count** | `23` keys seeded in `public.permissions` (`0001:546`) | All `23` keys wired in `src/lib/backend/permissions.ts` (`HOST_ACTIONS`) | Aligned (`bookings.manage` remains fail-closed against host-initiated cancellation pending PO rules). |
| **Table/store sets** | 4 SQL-only tables remaining: `platform_operators`, `permissions`, `host_role_default_permissions`, `host_membership_permission_overrides`, `notification_deliveries` | 4 `MockBackend`-only stores: `users`, `outbox`, `resetTokens`, `passRefundHolds`; `hostNoShowPolicies` & `notifications` now modeled in `MockBackend` (`DB_VERSION = 11`) | Replaced by Supabase Auth, email delivery provider, and `public.refunds` once swapped. |
| **Host bookings RPC** | No SQL table-valued `get_host_bookings` RPC created yet (client queries join tables under RLS or via a future RPC) | `MockBackend.listHostBookings` / `getHostBookingDetail` mask emails & financial totals for non-Owner / non-`finance.view` callers | Add `public.get_host_bookings` RPC or equivalent view enforcing Decision `F-2` and currency masking before swap. |
| **Late-webhook oversell status** | `apply_stripe_webhook_event` reclaims/queues duplicate refund when `v_booking.status = 'expired'` (`0004:3051`) | `MockBackend` handles both `'expired'` and `'cancelled'` | Reconcile SQL if late captures on user-cancelled checkouts should also auto-queue a duplicate refund. |
| **Cancellation credit metadata** | `cancel_booking` (`0007`) makes zero credit balance or ledger mutations (no outcome column) | `MockBackend` also makes zero balance/ledger mutations, plus stores UI flag `cancellationCreditOutcome` | UI metadata only; neither layer auto-restores, auto-forfeits in the ledger, or auto-refunds. |
| **Booking reference format** | `'JIO-'` + 10 uppercase hex chars (`0004` / `0007`) | `'JN-'` + 6 uppercase hex chars (`mockBackend.ts`) | Cosmetic format difference; standardize on swap if desired. |
| **Stripe OAuth `state` CSRF** | No OAuth state nonce table in `0001`–`0007` | `stripe-connect-oauth` generates `state` UUID without persisting/verifying it yet | Must add server-side nonce storage and validation before enabling real OAuth. |

### 9.4 Rollback Plan
- **Greenfield Rollout & Rollback:** Before external traffic, `supabase db reset` cleanly resets the greenfield schema. Post-launch, ship forward-only compensating migrations or restore PITR snapshots rather than dropping financial/ledger tables.

---

## 10. Deliverable 8: Test Plan & Honest Verification Status

### 10.1 What Was Executed & Verified (Local PG 19.0 + App Test Suite)
1. **Clean PostgreSQL 19.0 Full Audit (`full-technical-audit.mjs` — `62 / 63` Passed, `1` Environment Gap):**
   - Executed `0001`–`0006` cleanly from scratch on PostgreSQL 19.0 (`embedded-postgres`) with an `auth.users` SQL test harness.
   - **TAP Suite (`01_architecture_verification.sql`):** All **38 / 38** assertions passed via a PL/pgSQL TAP shim (`plan(38)`). **Native `pgtap` OS extension was NOT available/run.**
   - **Metadata & Security:** `35` base tables (all RLS enabled), `5` `SECURITY INVOKER` discovery views, zero `SECURITY DEFINER` missing `search_path = ''`, zero `public`/`private` functions executable by `anon` or `PUBLIC`, every FK leftmost column indexed, `0` deadlocks across all concurrent booking/credit/holder races.
   - **Failing Check (`1`):** `Native pgTAP OS extension available` — **FAILED** (not bundled in standalone `embedded-postgres` PG 19.0 binary).
2. **Module 2 SQL & Concurrency Verification (`verify-module2.mjs` — Passed):**
   - Applied `0001`–`0006` cleanly, ran [02_module2_events_classes.sql](./supabase/tests/02_module2_events_classes.sql) (all assertions passed), verified **8x concurrent `generate_class_sessions`** produced `0` deadlocks, `0` errors, strictly `12` created across all workers, `12` stored, and `0` duplicates, and confirmed `42` public RPCs.
3. **PostgreSQL Matrix Verification (`audit-complete-matrix.mjs` — `13 / 13` Passed):**
   - Verified `42` triggers, `192` indexes, `45` RLS policies, 35-table `anon` SELECT/write matrix & column restrictions, all `5` `SECURITY INVOKER` discovery views, suspended host hiding, webhook state branches, append-only immutability triggers (`host_audit_logs`, `class_credit_ledger_entries`, `stripe_webhook_events`), composite FK cross-host block, and `propagate_series_capacity`.
4. **Application Unit Tests & Production Build (Modules 1–5, Local `MockBackend`):**
   - `npm test` (`vitest run`): **103 / 103 passed** across 7 test files (`validation.test.ts`: 4, `timezone.test.ts`: 5, `module2.test.ts`: 12, `module3.test.ts`: 17, `module4.test.ts`: 11, `module5.test.ts`: 7, `mockBackend.test.ts`: 47).
   - `npm run build` (`tsc --noEmit && vite build`): exited `0`, `1,814` modules transformed, `0` TypeScript errors (pre-existing Vite >500 kB chunk warning on the main `index` bundle).
5. **Module 4–5 Headless Browser Smoke Checks (Local `MockBackend` Preview Build):**
   - Earlier Module 4 browser smoke run (`13 / 13 passed`) exercised discount codes, Stripe/PayID checkout, manual confirmation, offline fees, and refunds. Module 5 headless Microsoft Edge CDP verification (`run_module5_smoke.py`: **26 / 26 passed**, `0` console/page/network errors, `0 px` overflow at `360 px` / `390 px` / `768 px`) verified class-pass & free event booking, notifications bell read/unread flow, fail-closed Staff permission denial, host booking rosters, separate status pills, optional attendance marking, Class Pass credit adjustments, manual restrictions create & generic block enforcement without internal-note leaks, and non-financial operational reporting.
6. **Module 3 & 5 SQL Migrations (`0007`, `0008` — Pending Execution):** Added [20261224000001_module3_audit_reconciliation.sql](./supabase/migrations/20261224000001_module3_audit_reconciliation.sql), [03_module3_audit_reconciliation.sql](./supabase/tests/03_module3_audit_reconciliation.sql), and [20261225000001_module5_host_operations.sql](./supabase/migrations/20261225000001_module5_host_operations.sql). **Neither `0007` nor `0008` has been executed against PostgreSQL/Supabase in this environment** (`psql`, `supabase`, and `docker` are absent).
7. **Unwired Edge Function Scaffolds (`supabase/functions/`, Pending Deployment):** All 5 Deno files are static scaffolds only; **not** deployed, type-checked under Deno, or exercised against live Stripe/Supabase APIs.
8. **Real Bugs Caught & Resolved Across Audits (`0004` + `0005` + `0006` + `0007` + Module 4 Alignment):**
   - *Module 4 alignment check:* Removed non-SQL `'org_id'` value from `PayIdIdentifierType` / `Payments.tsx`; replaced non-existent `check_my_host_permission` RPC in `stripe-connect-oauth` and `stripe-create-refund` with `public.get_host_workspace(p_handle)`; switched `stripe-create-checkout` redirect URLs from internal `bigint` `booking_id` to `bookings.public_id`; allowed `checkout.session.expired` in `MockBackend` after a prior `payment_intent.payment_failed`.
   - *Module 2 audit (`0006`):* Silent partial-update clobbering in `upsert_event_ticket_type` and `upsert_class_series`; missing `unpublish_event`, `upsert_class_recurrence_slot`, and `deactivate_class_recurrence_slot` RPCs; missing duplicate active ticket name guard (`event_ticket_types_active_name_uidx`); `propagate_series_capacity()` mutating cancelled/completed future sessions; `cancel_event` allowing cancellation of `completed` events; `replace_class_recurrence_slots` missing `archived` guard; direct `EXECUTE` on Module 2 private trigger helpers not revoked from `authenticated`.
   - *Baseline audit (`0001`–`0004`):* `host_audit_logs.host_id` `ON DELETE CASCADE` -> `RESTRICT`; `100%`-discounted Event ticket `zero_net_discount_policy`; class-pass refund credit clawback & pending-refund spend block; deferred pass `expires_at` activation clock; invitation friendly checks & blank `token_hash` guard; fee-rule `int8range`+`tstzrange` overlap trigger; `host_audit_logs_action_chk` underscore regex; topological lock alignment.

### 10.2 Mandatory Pre-Production Gates (Not Yet Met)
Do **not** treat this system as production-ready until every item below is completed:
1. **Product-Owner Decisions Signed Off (Section 2.3):** Especially Admin/Manager/Staff starting permissions, `zero_net_discount_policy` selection (`waive_fee` vs. `charge_pre_discount_fee`), Decision `F-2` & invitation 7-day/email-binding sign-off, Host closure/archival lifecycle, non-`AUD` currencies, `class`/`class_pass` platform fees, offline fee invoicing/settlement cadence, refund fee retention, Cash/PayID and Stripe hold TTLs, suspension fallback for `payments.settings`, late-cancel credit restore vs. forfeit default (currently fail-closed in `MockBackend` and `0007`), restriction reason visibility (currently generic RPC block only; direct participant table `SELECT` revoked by `0007`), and no-show policy approval criteria.
2. **Real Supabase Execution (including `0007` + `03_module3_audit_reconciliation.sql`):** Run `supabase db push` and native `supabase test db` (real `pgtap` extension + `02`/`03` PL/pgSQL suites) against a live Supabase project:
```powershell
supabase db push
supabase test db
```
3. **End-to-End Integration Verification & Schema Reconciliation:** Resolve the discrepancies listed in Section 9.3 (especially `stripe_onboarding_status` `'pending'` -> `'onboarding'`, server-side OAuth `state` CSRF nonce storage, and `hold_expires_at` requirement on `pending_payment` bookings), replace `MockBackend` with a `@supabase/supabase-js` adapter in `src/lib/backend/index.ts`, configure Stripe test-mode secrets (`STRIPE_SECRET_KEY`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_WEBHOOK_SECRET`, `APP_BASE_URL`, `STRIPE_TEST_MODE_ONLY=true`), deploy all 4 Edge Functions, register the Stripe webhook endpoint, and verify real Supabase Auth JWTs and Storage bucket policies (`*_storage_path`) in staging.
