# ThenTide: Manual Core Flows Verification Checklist

- **Document Version:** 1.0.0
- **Milestone:** M16 (Task 33.6, Requirement 23.49, OD13)
- **Status:** APPROVED MANUAL QA PROTOCOL (Data-backed automated browser tests DEFERRED under Requirement 23.50 / OD13)
- **Scope:** Step-by-step verification checklist for all 7 canonical ThenTide user journeys across authentication, time-locked lifecycles, group consensus, public events, notifications, and demo sandboxes.

---

## 1. Prerequisites and Environment Setup

1. **Host Environment:**
   - Production build running via Node.js (`pnpm build && pnpm start`) or development server (`pnpm dev`).
   - Configured with valid `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.
   - Cloudflare Turnstile keys configured or dummy test widget keys active.
2. **Database State:**
   - Migrations `0001` through `0029` applied to the target database.
   - Showcase and Template seeds applied (`showcase.sql`, `template.sql`).
3. **Identities Required:**
   - **User A (Creator / Organizer):** Verified email, handle `@user_a`.
   - **User B (Invitee / Member):** Verified email, handle `@user_b`.
   - **User C (Second Member):** Verified email, handle `@user_c`.
   - **Visitor (Anonymous):** Signed-out browser session or incognito window.

---

## 2. Checklist for Core User Flows

### Flow 1: Authentication, Registration, and Profile Setup
**Requirements:** 2.1–2.14, 2.21–2.23

- [ ] **1.1 Sign-Up Form:**
  1. Open incognito window and navigate to `/sign-up`.
  2. Enter valid email (e.g. `test-flow1@example.com`) and password (>= 8 characters).
  3. Verify Turnstile CAPTCHA widget renders and succeeds.
  4. Submit form.
  5. **Expected Result:** Confirmation message displays: `"Check your email to confirm your account."` (Req 2.3). The same message displays even if the email already exists (anti-enumeration).
- [ ] **1.2 Sign-In & Redirection:**
  1. Navigate to `/sign-in`.
  2. Enter registered credentials.
  3. **Expected Result:** Successful authentication redirects to `/home` (or the requested `next` route).
- [ ] **1.3 Route Protection:**
  1. In a signed-out window, attempt direct navigation to `/home`, `/timeline`, and `/settings`.
  2. **Expected Result:** Redirects immediately to `/sign-in?next=<path>` (Req 2.20).
- [ ] **1.4 Profile Configuration:**
  1. Navigate to `/settings`.
  2. Update display name (1..50 characters), handle (3..30 lowercase/digits/underscores), bio (<= 280 characters), and theme preference.
  3. **Expected Result:** Changes persist without page reload; handle normalization to lowercase enforced.

---

### Flow 2: Personal Capsule Creation, Contribution, and Sealing
**Requirements:** 3.1–3.11, 4.1–4.6

- [ ] **2.1 Capsule Draft:**
  1. As User A, navigate to `/create/personal`.
  2. Enter title: `"2027 Career Intentions"`.
  3. Choose Opening Horizon: 1 year (P1Y).
  4. Submit form.
  5. **Expected Result:** Capsule created in `FILLING` status at `/capsules/[id]`.
- [ ] **2.2 Adding Contributions:**
  1. In the capsule detail view, click `"Add Entry"`.
  2. Add text prediction: `"Expecting promotion to Principal Systems Architect."`
  3. Toggle public consent (`publish_publicly = false` for private personal capsule).
  4. Submit entry.
  5. **Expected Result:** Entry is listed in contribution list with `StatusLabel kind="filling"`.
- [ ] **2.3 Sealing Confirmation (Two-Step Horizon Preview):**
  1. Click `"Seal Capsule"`.
  2. **Expected Result:** Modal displays exact calculated Opening Timestamp (Server_Time + horizon, Req 3.8).
  3. Confirm seal in the modal.
  4. **Expected Result:**
     - Capsule status transitions to `SEALED`.
     - Countdown timer displays time remaining until unlock day.
     - Payload text becomes unreadable: inspect DOM/network response to ensure payload body is null/omitted (Req 3.11, 27.18).
     - Editing and adding new contributions are disabled.

---

### Flow 3: Group Capsule, Contract Negotiation, and Member Acceptance
**Requirements:** 5.1–5.21, 6.1–6.16

- [ ] **3.1 Group Capsule Creation:**
  1. As User A, navigate to `/create/group`.
  2. Enter title: `"Five-Year Engineering Horizon"`.
  3. Select Sealing Deadline: 7 days.
  4. Select Opening Horizon: 2 years.
  5. Confirm Contract Version 1.
  6. **Expected Result:** Group capsule created at `/groups/[id]` in `FILLING` status.
- [ ] **3.2 Member Invitation:**
  1. In `/groups/[id]/members`, click `"Invite Member"`.
  2. Enter handle of User B (`@user_b`).
  3. Send invitation.
  4. **Expected Result:** Invitation listed as `INVITED` with 7-day expiration timestamp.
- [ ] **3.3 Invitee Privacy Boundary:**
  1. Sign in as User B and navigate to `/invitations/[id]`.
  2. **Expected Result:** User B sees inviter profile, capsule title, and full contract terms.
  3. User B is strictly denied read access to contributions, member identities, or payloads (Req 6.4, 27.21).
- [ ] **3.4 Invitation Acceptance:**
  1. As User B, click `"Accept Invitation and Terms"`.
  2. **Expected Result:** User B becomes an `Accepted_Member` on the roster and can now contribute before the sealing deadline.

---

### Flow 4: Early-Opening Request and Unanimous Voting
**Requirements:** 7.1–7.24

- [ ] **4.1 Create Early-Opening Request:**
  1. On a sealed group capsule (`status = 'SEALED'`), as User A, navigate to the Early Open section.
  2. Propose an earlier date in the future with reason: `"Milestone accomplished ahead of schedule."`
  3. Submit request.
  4. **Expected Result:**
     - Early Open Request created in `PENDING` status.
     - User A's initial vote is automatically recorded as `YES`.
     - User B and User C receive an in-app notification.
- [ ] **4.2 Member Voting:**
  1. Sign in as User B, navigate to `/groups/[id]`, review request, and click `"Vote Yes"`.
  2. **Expected Result:** Vote recorded; progress indicator increments.
  3. Sign in as User C, cast `"Vote No"`.
  4. **Expected Result:**
     - Unanimous requirement fails. Request transitions to `REJECTED`.
     - Scheduled opening date remains strictly unaltered.
- [ ] **4.3 Successful Unanimous Early Open:**
  1. In a capsule with only 2 members (User A and User B), repeat request.
  2. Both User A and User B cast `YES`.
  3. **Expected Result:**
     - Capsule status immediately updates to `OPENED`.
     - Sealed barrier lifts: payloads and media become readable to all accepted members.

---

### Flow 5: Event Room Exploration and Public Participation
**Requirements:** 8.1–8.21, 9.1–9.24, 10.1–10.12

- [ ] **5.1 Public Discovery:**
  1. As an anonymous visitor, navigate to `/explore`.
  2. Filter by category (e.g. `"Science"`).
  3. **Expected Result:** Displays live and upcoming events without sign-in (Req 8.10).
- [ ] **5.2 Public Posting Disclosure:**
  1. Sign in as User A, navigate to `/events/demo-mars-recovery-2026`.
  2. Click `"Add Contribution"`.
  3. **Expected Result:** First-contribution modal displays disclosure: entries are public, may be processed by AI, and private thoughts belong in capsules (Req 27.15).
  4. Acknowledge disclosure to enable submission.
- [ ] **5.3 Phase-Specific Contributions:**
  1. In `BEFORE` phase: submit a prediction before the prediction cutoff.
  2. In `DURING` phase: submit a live experience observation.
  3. In `AFTER` phase: submit an event reflection.
  4. **Expected Result:**
     - Prediction cutoff freezes entries when cutoff timestamp arrives (Req 9.7).
     - Each entry displays author attribution and timestamp.

---

### Flow 6: In-App Notifications and Realtime Alerts
**Requirements:** 16.1–16.14

- [ ] **6.1 Unread Badge Counter:**
  1. When an invitation or early-open vote is received, verify unread badge appears on the TopBar and Sidebar navigation icons.
  2. **Expected Result:** Badge renders count (e.g. `1`, `9+`) matching `formatUnreadBadge` rules.
- [ ] **6.2 Notifications Screen:**
  1. Click the notification bell to navigate to `/notifications`.
  2. **Expected Result:** Displays list of notifications with timestamps, actor attribution, and type icons.
  3. Click an unread notification.
  4. **Expected Result:** Notification marks as read, badge count decrements, and user is routed to the target resource.

---

### Flow 7: Interactive Demo Sandbox Walkthrough
**Requirements:** 20.1–20.34

- [ ] **7.1 Showcase Demonstration (Anonymous):**
  1. As an anonymous visitor, navigate to `/demo/showcase`.
  2. Inspect "Before opening" snapshot: verify payloads are locked.
  3. Inspect "After opening" snapshot: verify Then-vs-Now presentation is visible with 2 perspectives (Req 20.1).
  4. Navigate to `/annual-record/2026`: verify "Demo data" badge is visible above the fold at 360 px and 390 px viewports (Req 22.8).
- [ ] **7.2 Start Interactive Sandbox:**
  1. Navigate to `/demo`, complete Turnstile check, and click `"Start Interactive Demo"`.
  2. **Expected Result:** Redirects to `/demo/session/[id]`. Demo Clock displays initial template timestamp.
- [ ] **7.3 Fast-Forward Simulation:**
  1. In the sandbox dashboard, advance clock past sealing deadline.
  2. **Expected Result:** Group capsule seals synchronously; countdown updates.
  3. Advance clock past Opening Timestamp.
  4. **Expected Result:** Capsule transitions to `OPENED`; Then-vs-Now presentation becomes readable within 5 seconds (Req 20.12).
- [ ] **7.4 Simulated Member Actions:**
  1. Click `"Simulate Accept"` for persona Elena Rostova.
  2. **Expected Result:** Elena's invitation marks as accepted with a visible `"Simulated"` badge.
  3. Click `"Simulate Vote"` on an early-opening request.
  4. **Expected Result:** Vote records with a `"Simulated"` marker; non-demo users cannot simulate actions.
- [ ] **7.5 Sandbox Reset:**
  1. Click `"Reset Sandbox"`.
  2. Confirm reset.
  3. **Expected Result:** Sandbox re-clones from the template snapshot; fast-forwarded changes revert cleanly (Req 20.16).
- [ ] **7.6 Sandbox Isolation:**
  1. Open a second browser session and start a second sandbox.
  2. Fast-forward sandbox 2.
  3. **Expected Result:** Sandbox 1 remains completely unaffected; non-demo database tables and server clock remain unchanged (Req 20.21, 23.37).

---

## 3. Evidence Collection Template

When conducting manual walkthroughs, record the following verification artifact:

```markdown
### Verification Record: Flow [N]
- **Date/Time:** YYYY-MM-DD HH:MM UTC
- **Tester Identity:** [Name/Role]
- **Environment:** [Local Dev / Staging Preview / Production]
- **Browser/OS:** [Chrome 131 / macOS / Windows / Safari iOS]
- **Viewport:** [360x640 / 390x844 / 1024x768 / 1440x900]
- **Checklist Result:** [ALL PASSED / DEFECT IDENTIFIED]
- **Evidence Notes:** [Record IDs, screenshot links, network payload checks]
```
