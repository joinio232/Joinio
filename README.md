# Joinio

Events and classes platform. The React app now covers **Modules 1–5** (Accounts & Host Setup, Events & Classes management, Discovery & Booking, Payments & Pricing test-mode workflows, and Host Bookings, Optional Attendance, Manual Restrictions, Class Pass Adjustments, Non-Financial Operational Reports & Deduplicated In-App Notifications), running on a **local demo data layer (`MockBackend` in `localStorage`)** — **not** live Supabase or real Stripe yet.

Stack follows the team's SmartLot project: Vite, React 19, TypeScript, Tailwind CSS v4, React Router, TanStack Query. PostgreSQL / Supabase migrations live in `supabase/migrations/` (`0001`–`0008`), with `@supabase/supabase-js` not yet installed or connected to the UI.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # access-rule tests (Vitest)
npm run build      # type-check + production build
```

## Demo accounts

Password for all: `joinio-demo`. You can also sign in with one click from the sign-in page.

| Account | What it shows |
| --- | --- |
| maya@example.com | Owner of Northside Pilates, Manager at Brunswick Run Club (multiple hosts, different roles) |
| tom@example.com | Owner of Brunswick Run Club |
| priya@example.com | Participant with a pending invitation |
| sam@example.com | Staff member whose access is suspended |

**Demo inbox** (bottom left) stands in for email. Invitations and password-reset links land there. It also has **Reset demo data**. Set `VITE_DEMO_MODE=false` to hide demo affordances.

## How the data layer works

All reads and writes go through `src/lib/backend/mockBackend.ts` (`DB_VERSION = 11`), which acts as the server in demo mode: every host-scoped call checks the session, an **active membership of that exact host**, and the **specific action** (`src/lib/backend/permissions.ts`), denying by default. Data persists in browser `localStorage`.

**Important demo & boundary limitations (do not confuse with live Supabase / live Stripe):**
- **Not live Supabase:** Authentication, RLS policies, class pass storage, credit ledgers, attendance recording, restrictions, operational reporting, notifications, and booking RPCs run locally in `MockBackend`. SQL migrations `0007` and `0008` (`20261225000001_module5_host_operations.sql`) and Edge Function scaffolds (`supabase/functions/`) have not been executed against live PostgreSQL or Supabase.
- **Not live Stripe:** Card checkout and refunds in the UI are simulated DEMO test-mode flows labelled `DEMO`; zero live card details or real payouts are processed.
- **Cross-tab concurrency:** `localStorage` itself is **not transactional** (no compare-and-swap or row locks). `MockBackend` uses best-effort same-origin serialization via the browser Web Locks API (`navigator.locks`) when available, plus single-event-loop synchronous validation/commit. True multi-user and multi-device oversell protection exists only in PostgreSQL/Supabase RPCs (`SELECT ... FOR UPDATE` + `CHECK` constraints).
- **Module 5 PO boundaries (fail-closed):** Host-initiated booking cancellation, automatic credit restoration/forfeiture on cancellation, automated no-show strikes/restrictions, automatic refunds, and new class-pass checkout remain disabled pending Product Owner rules. Attendance is optional (`disabled` vs `optional`), unrecorded attendance never implies no-show or alters payments/credits/restrictions, `internalNote` on manual restrictions stays hidden from participants and from `bookings.view`-only viewers, and `reports.view` excludes all financial dollar figures and attendee emails.
- **Existing Class Passes & demo fixtures:** `MockBackend` seeds one existing active pass (`5-Class Reformer Pack` for `priya@example.com`, 5 credits, eligible strictly for `cls_n_reformer`) plus `cls_n_reformer` late-cancel demo fixture (`720` min, forfeit flag `true`). Both host credit adjustments (`passes.manage`) and pass redemptions operate on this persisted demo store.

To move to Supabase, re-implement the same method signatures against Supabase Auth + tables + RLS policies + RPCs, and point `src/lib/backend/index.ts` at it. The Vitest suites (`mockBackend.test.ts`, `module2.test.ts`, `module3.test.ts`, `module4.test.ts`, `module5.test.ts`) describe the access, booking, pass, payment, attendance, restriction, reporting, and notification rules the backend must enforce.

## Routes

| Route | Screen |
| --- | --- |
| `/` | Landing |
| `/explore` | Public discovery (city/suburb/category/kind filters, search, approved external listings) |
| `/events/:eventId` | Public Event details & ticket selection/booking |
| `/classes/:seriesId` | Public Class details, recurring schedule, eligible existing class pass selection & session booking |
| `/external/:listingId` | Approved external community Event listing with validated `https://` organiser link |
| `/bookings/:bookingId` | Participant booking confirmation (separate booking & payment status) & cancellation |
| `/signin`, `/signup`, `/forgot-password`, `/reset-password` | Auth |
| `/home`, `/account` | Personal space (participant identity, bookings, followed hosts) |
| `/hosts/new` | Create a host (creator becomes Owner) |
| `/manage/:handle` (+ `/profile`, `/team`, `/settings`, `/events`, `/classes`, `/schedule`, `/bookings`, `/restrictions`, `/reports`, `/payments`, `/discounts`) | Host workspace |
| `/h/:handle` | Public host page (with Follow/Unfollow & upcoming activities) |
| `/invite/:token` | Review and accept or decline an invitation |

## Pending product decisions

These are implemented as the safest minimum and flagged in code:

- **Permissions (product-owner decision, 2026-12-09):** access is controlled by individual permissions (`src/lib/backend/permissions.ts`), checked by the server on every host-scoped call. Roles only set the starting point: the Owner has everything; Admin, Manager and Staff start with "open the workspace" and "see the team". Those defaults are still awaiting the product owner's confirmation. From the Team page the Owner can grant or revoke individual permissions for each member (stored as differences from the role's defaults). Changing roles and permissions stays with the Owner.
- **Stripe payment settings access** (`payments.settings`) is its own permission, held by exactly one member per host (`Host.paymentSettingsHolderId`, a single field, so a second holder can't exist). A new host gives it to its Owner, and the Owner can move it to any active member. If the holder is removed it goes back to the Owner (an assumption pending confirmation). Payments themselves are not built (Module 4).
- **Invitation expiry:** 7 days (`INVITATION_TTL_DAYS`). The duration is not specified in the brief.
- **Invite email matching:** an invitation can only be accepted by an account with the invited email address.
- **Ownership transfer, multiple Owners, host closure:** not available; Owners can't be suspended or removed.
- **Host profile fields:** all optional except name and public address.
- **Visual identity:** palette, type (Bricolage Grotesque + Instrument Sans) and logo mark are a proposal for review.
- **Cover photo:** added at the team's request for a more visual product. It is a new public profile field (`coverUrl`), so it needs product-owner sign-off. Uploads are cropped to 1280×560 in the browser.

- **Scheduling: hidden until Module 2 (decision E-1, 2026-12-09).** Historically disabled during Module 1; Module 2 now provides Events, Classes, recurring slots, and sessions in host workspaces, and Module 3 exposes published items via `/explore`, `/events/:eventId`, `/classes/:seriesId`, and `/h/:handle`.
- **Team email visibility: Owners only (decision F-2, 2026-12-09).** `listMembers` returns teammates' sign-in emails only to the host's Owners. Admins, Managers and Staff get names and roles, plus their own email, and other addresses are left out of the response itself. Inviting is unaffected: it's still governed by `team.invite`, and the server still recognises existing members by email.
- **Cancellation credit return vs. forfeiture (fail-closed pending PO approval):** Both `MockBackend.cancelMyBooking()` and SQL forward migration `supabase/migrations/20261224000001_module3_audit_reconciliation.sql` (`cancel_booking()`) are **fail-closed**: cancelling releases capacity and cancels unpaid pending payments, but **does not automatically restore class-pass credits (`restore_cancellation` / `restore_host_cancelled`), create automatic forfeit ledger rows, or issue refunds**. Manual host credit adjustments remain explicit via `adjust_class_credits()` (`passes.manage`).
- **Host-specific participant restrictions:** Both `MockBackend` and forward SQL migration `0007` enforce `status = 'active' AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now())` strictly scoped to `(host_id, user_id)`. Restricted participants receive only the approved generic message (`Booking with this host is currently restricted.` / `Purchasing with this host is currently restricted.`) and cannot read `internal_note` or `participant_reason` via direct table `SELECT`. Automated restrictions (`no_show_policy`, `late_cancellation`) remain blocked pending PO approval.

## Image credits

Demo cover photos (`public/images/hosts/`) come from [Unsplash](https://unsplash.com) and are used under the [Unsplash License](https://unsplash.com/license). Swap them for the hosts' own photos before launch.
