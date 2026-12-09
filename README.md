# Joinio

Events and classes platform. This build covers **Module 1: Accounts & Host Setup**, running on a **demo data layer** (no database yet).

Stack follows the team's SmartLot project: Vite, React 19, TypeScript, Tailwind CSS v4, React Router, TanStack Query. Supabase is planned for the database and auth.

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

All reads and writes go through `src/lib/backend/mockBackend.ts`, which acts as the server: every host-scoped call checks the session, an **active membership of that exact host**, and the **specific action** (`src/lib/backend/permissions.ts`), denying by default. Data persists in `localStorage`.

To move to Supabase, re-implement the same method signatures against Supabase Auth + tables + RLS policies, and point `src/lib/backend/index.ts` at it. The UI doesn't change. `mockBackend.test.ts` describes the access rules the RLS policies must enforce.

## Routes

| Route | Screen |
| --- | --- |
| `/` | Landing |
| `/signin`, `/signup`, `/forgot-password`, `/reset-password` | Auth |
| `/home`, `/account` | Personal space (participant identity) |
| `/hosts/new` | Create a host (creator becomes Owner) |
| `/manage/:handle` (+ `/profile`, `/team`, `/settings`) | Host workspace |
| `/h/:handle` | Public host page |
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

- **Scheduling: hidden until Module 2 (decision E-1, 2026-12-09).** The schedule code (backend, `schedule.manage`, seeded sessions, `ScheduleBoard`, the Schedule page) stays in the codebase, but `FEATURES.schedule` in `src/lib/features.ts` is `false`. So there is no Schedule tab, `/manage/:handle/schedule` redirects to the workspace overview, the Overview "Coming up" card and the public timetable are hidden, and the schedule queries don't run. The disabled "Book" button was removed. Sample "spots left" figures are never shown.
- **Team email visibility: Owners only (decision F-2, 2026-12-09).** `listMembers` returns teammates' sign-in emails only to the host's Owners. Admins, Managers and Staff get names and roles, plus their own email, and other addresses are left out of the response itself. Inviting is unaffected: it's still governed by `team.invite`, and the server still recognises existing members by email.

## Image credits

Demo cover photos (`public/images/hosts/`) come from [Unsplash](https://unsplash.com) and are used under the [Unsplash License](https://unsplash.com/license). Swap them for the hosts' own photos before launch.
