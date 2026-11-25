# Requirements Document

## Introduction

ThenTide is a time-based social archive. It preserves what people experienced, thought, believed, expected, and felt at a moment in time, then connects the original record to later evidence, different perspectives, and a present-day reflection. The core loop is: Event or Moment, Human Experience, Preservation, Time, Revisit, Then-vs-Now.

This document defines the requirements for the Kiroween 2026 competition MVP (Resurrection category). The first release is a mobile-first Next.js App Router web application built with React, TypeScript (strict), Tailwind CSS, and pnpm, backed by Supabase (PostgreSQL, Auth, Storage, RLS, Realtime, Edge Functions). Most domain code is intended for later reuse by a native Android and iOS client.

Source documents: `THENTIDE_PRODUCT_SPEC.md` (authoritative) and `KIRO_START_PROMPT.md`. Where this document refines the product specification, the refinement was approved by the project owner.

Tagline (exact): "What we thought. What happened. What remains."

### Scope and Priority

- Requirements 1 to 28 are P0 and form the MVP contract, except criteria explicitly marked "(P1)". A P1 criterion is implemented only after the P0 path is stable and is not required for the competition submission.
- The following are P1 or later and are outside the P0 contract: Couples capsules; human identity verification and Personhood Score; following individual Users; topic or category following; automated global news aggregation; fully automated Annual_Record operation (a seeded concept is P0, see Requirement 22); browser and native push notifications; paid tiers; end-to-end encrypted time-locking; native Android and iOS store apps; advanced AI research beyond the MVP provider adapter; search by Event title or category; contextual responses (criterion 10.11); persistent standalone group entities.
- Owner decision (2026-11-17): the native Expo / React Native client is postponed until after the hackathon. It will reuse the framework-independent domain modules (Requirement 1 criterion 5) and the same Supabase backend.
- The Groups tab lists Group_Capsules and Invitations only. No standalone group object exists in the MVP.
- GitHub Actions is the only scheduled mechanism in the MVP. pg_cron and any other database-side scheduler are excluded.
- Event following (Requirement 26) is P0.
- Owner decision (2026-11-18): the project requires no local Supabase, local PostgreSQL, Docker, or Docker Desktop, on the owner machine, in the development workflow, or in CI. The existing hosted Supabase project is the only database, SQL migrations in the repository are reviewed before execution, and every hosted database modification needs the owner's explicit approval. Database integration tests stay DEFERRED until the owner approves an isolated test strategy (Requirement 23 criterion 50); pure unit tests and static checks that need no database remain in scope.
- Open owner decisions: the MIT licence is proposed but not confirmed (Requirement 24), and the hosting provider is not selected (Requirement 24).
- Spike decisions accepted by the owner, with validation deferred: S1 manual metadata entry is the temporary production fallback and `EXTERNAL_FETCH_ENABLED` defaults to false (Requirement 11 criteria 25 and 26); S2 (OD9) native Supabase CAPTCHA with Cloudflare Turnstile covers sign-up, password sign-in, anonymous sign-in, and resend or reset (Requirement 2 criteria 21 to 23), with the test matrix outstanding (it needs an owner-approved isolated test strategy or hosted verification) and the Turnstile keys (OD10) still to be created by the owner; S3 (OD11) client re-encoding plus server-side validation and structural sanitization is the approved direction, and `MEDIA_UPLOADS_ENABLED` defaults to false until hosted validation (Requirement 4 criteria 8, 21, 25, 26); S4 `AI_ENABLED=false` is the temporary MVP configuration, with live model verification and key creation (OD8) outstanding and not blocking the MVP (Requirement 12 criterion 28).

## Glossary

- **ThenTide_App**: The Next.js web application (App Router, server and client components).
- **Backend**: The Supabase services used by ThenTide_App: PostgreSQL, Auth, Storage, Realtime, RLS policies, database functions (RPC), and Edge Functions.
- **Auth_Service**: The Supabase Auth component that registers, verifies, and signs in users.
- **User**: A person with a verified-email account in ThenTide.
- **Profile**: The record holding a User's handle, display name, avatar, bio, and theme preference.
- **Anonymous_Visitor**: A person using ThenTide_App without an authenticated session.
- **Capsule**: A time-bound collection of Contributions with a lifecycle status of DRAFT, FILLING, SEALED, OPENED, or CANCELLED.
- **Personal_Capsule**: A Capsule with a single owner.
- **Group_Capsule**: A Capsule shared by Accepted_Members under a Capsule_Contract.
- **Group_Creator**: The User who created a given Group_Capsule.
- **Capsule_Contract**: The human-readable, versioned set of platform-provided terms for a Group_Capsule: filling period, Sealing_Deadline, opening horizon, visibility, allowed content types, linked Event, early-opening rule, member rights, immutability after sealing, publication consent rule, and AI_Processing_Consent rule.
- **Contract_Version**: A numbered, immutable snapshot of the Capsule_Contract terms. The in-force Contract_Version is the most recent Contract_Version accepted by every Accepted_Member. A proposed Contract_Version is a newer Contract_Version that has not yet been accepted by every Accepted_Member.
- **Invitation**: An offer to join a Group_Capsule with status INVITED, ACCEPTED, DECLINED, or EXPIRED.
- **Invitee**: A User who holds an Invitation with status INVITED for a given Group_Capsule.
- **Accepted_Member**: A User whose Invitation status is ACCEPTED, or the Group_Creator after confirming the Capsule_Contract.
- **Non_Member**: An authenticated User who is neither the owner nor an Accepted_Member of a given Capsule and holds no INVITED Invitation for it.
- **Member_Roster**: The set of Accepted_Members of a Group_Capsule. It is frozen when the Group_Capsule seals.
- **Contribution**: A record created by a User within a Capsule (text, prediction, photo, source link, video link, reflection).
- **Sealing_Deadline**: The UTC timestamp at which a FILLING Capsule seals automatically. For a Personal_Capsule it is the start of filling plus the selected filling window. For a Group_Capsule it is the confirmation of Contract_Version 1 plus the selected filling period.
- **Seal**: The transition of a Capsule from FILLING to SEALED, after which Contributions and Member_Roster are locked.
- **Opening_Timestamp**: The UTC timestamp `opens_at` at which a Capsule becomes accessible to authorized viewers.
- **Server_Time**: The Backend database clock (`now()`), the sole authority for time-based authorization of every record outside a Demo_Sandbox.
- **Effective_Status**: The Capsule status the Backend derives at request time from the persisted status and Server_Time (or the Demo_Clock of the Demo_Sandbox for records in a Demo_Sandbox). Showcase_Demo records have a fixed Effective_Status equal to their persisted status. A FILLING Personal_Capsule at or after its Sealing_Deadline, or a FILLING Group_Capsule at or after its Sealing_Deadline with at least 2 Accepted_Members, is effectively SEALED with `sealed_at` equal to the Sealing_Deadline and the Opening_Timestamp calculated under Requirement 25. A FILLING Group_Capsule at or after its Sealing_Deadline with fewer than 2 Accepted_Members is effectively CANCELLED. A SEALED Capsule at or after its Opening_Timestamp is effectively OPENED. Persisted status written by the Due_Worker always equals the Effective_Status.
- **Early_Open_Request**: A request by an Accepted_Member to move the Opening_Timestamp of a sealed Group_Capsule to an earlier date.
- **Early_Open_Vote**: An Accept or Reject decision by an Accepted_Member on an Early_Open_Request.
- **Event**: A canonical shared reference object (not a Capsule) with `starts_at`, `ends_at`, and `prediction_cutoff_at`.
- **Event_Room**: The public social and historical space attached to an Event, organized into Before, During, and After phases.
- **Event_Record**: A preserved, timestamped entry in an Event_Room with historical integrity. Its kind is exactly one of Prediction, Live_Experience, or Event_Reflection.
- **Prediction**: An Event_Record of kind prediction or expectation created before the Event's `prediction_cutoff_at`.
- **Live_Experience**: An Event_Record created while Server_Time is between `starts_at` and `ends_at` of an Event, inclusive.
- **Event_Reflection**: An Event_Record created while Server_Time is later than `ends_at` of an Event.
- **Event_Post**: An ordinary Event_Room discussion item or reply that is social content and not a preserved record.
- **Event_Contributor**: The author of an Event_Record or Event_Post.
- **Event_Follow**: A stored relationship between one User and one canonical Event, unique per User and Event.
- **Follower**: A User who holds an Event_Follow for a given Event.
- **Explore**: The discovery tab that lists canonical Events and recently opened public Capsules.
- **Source_Card**: A stored reference to an external source holding URL, title, publisher, dates, user commentary, and AI context status.
- **Prohibited_Address**: A network address to which the Backend never connects when fetching source metadata, as listed in Requirement 11.
- **Retrieved_Source_Set**: The sources the Backend actually retrieved for a given AI_Job: user-supplied URLs fetched under Requirement 11 and curated seeded Event sources.
- **AI_Processing_Consent**: The per-Contribution value `ai_processing_consent` that records whether the Contribution's author permits sending the Contribution to the AI provider.
- **AI_Context_Snapshot**: A separately stored AI-generated analysis of a Contribution, Event_Record, or Source_Card, including classification, summary, citations, provider, model, prompt version, and status.
- **AI_Job**: A queued server-side unit of AI work for one target, one job type (capture snapshot or opening presentation), and one prompt version.
- **AI_Service**: The server-side provider adapter that generates AI_Context_Snapshots and Then_vs_Now_Presentation content.
- **Then_vs_Now_Presentation**: The structured opening view showing Then, What was known then, What happened later, Different perspectives, The bigger picture, and Now.
- **Reflection**: A new timestamped record linked to an original Contribution that never overwrites the original.
- **Public_Consent**: Permission to show a Contribution in Public_Output. For a Group_Capsule it is the Contribution's `publish_publicly` value set to true by its author. For a Personal_Capsule it is the owner's explicit selection of Public on opening visibility.
- **Public_Output**: Every view or response available to viewers who are not the owner or Accepted_Members of the source Capsule: Explore, public Profiles, Event_Room views, the Annual_Record, and any response to an Anonymous_Visitor.
- **Timeline**: A chronological view of preserved activity grouped as Past, Now, and Future.
- **Archive_Pulse**: The Home summary of capsules filling, upcoming openings, group activity, followed Event_Rooms, and prompts.
- **Notification**: An in-app message stored for exactly one recipient.
- **Notification_Service**: The component that creates and delivers in-app Notifications.
- **Moderation_Service**: The component handling reports, the admin review queue, quarantine actions, and audit records.
- **Admin**: A User with an Admin role assigned in the Backend database.
- **Showcase_Demo**: The single immutable, read-only seeded demonstration, flagged DEMO, readable by every actor including Anonymous_Visitors. It presents the full demo story as fixed, labelled snapshots of states (for example before and after opening) and has no Demo_Clock.
- **Demo_Template**: The seeded set of records flagged DEMO from which every Demo_Sandbox is cloned. Demo_Template records are not displayed and not accessible through the client API.
- **Demo_Sandbox**: An isolated interactive copy of the Demo_Template, created on demand for one Demo_Session_Identity, identified by a sandbox ID carried by every cloned record, and governed by its own Demo_Clock.
- **Demo_Session_Identity**: The authenticated Auth_Service identity that starts the interactive demo. It is either a User or an anonymous sign-in session created by the Auth_Service for the demo; the mechanism is confirmed in the design. A Demo_Session_Identity that is not a User is neither a User nor an Anonymous_Visitor.
- **Demo_Operator**: The owner of a Demo_Sandbox.
- **Demo_Persona**: A seeded simulated member identity, flagged DEMO, that holds roles such as Accepted_Member or Invitee only inside the Showcase_Demo, the Demo_Template, and Demo_Sandboxes, and that cannot sign in.
- **Demo_Event**: An Event flagged DEMO that belongs to the Showcase_Demo, the Demo_Template, or a Demo_Sandbox.
- **Demo_Capsule**: A Capsule flagged DEMO that belongs to the Showcase_Demo, the Demo_Template, or a Demo_Sandbox.
- **Demo_Clock**: A simulated clock attached to exactly one Demo_Sandbox that drives the time-based rules of every record in that Demo_Sandbox.
- **Due_Worker**: The scheduled process (GitHub Actions calling a secured Backend function) that persists due state transitions, dispatches Notifications, retries AI_Jobs, and deletes expired Demo_Sandboxes.
- **Design_System**: The ThenTide theme tokens, typography, and layout rules defined in Requirement 18.
- **Annual_Record**: A platform-owned Capsule of public opted-in Contributions for exactly one calendar year. Any number of years may each have one Annual_Record.
- **RLS**: PostgreSQL Row Level Security.
- **Capsule_Contract_Serializer**: The shared module that converts a Contract_Version object into its canonical stored representation.
- **Capsule_Contract_Parser**: The shared module that converts a stored representation into a Contract_Version object.
- **Capsule_Contract_Printer**: The shared module that formats a Contract_Version object as human-readable contract text.

## Requirements

### Requirement 1: Application Foundation and Technology Stack

**User Story:** As a developer, I want a Next.js codebase with strict typing and framework-independent domain modules, so that the web MVP ships quickly and its domain logic can later be reused by a native client.

#### Acceptance Criteria

1. THE ThenTide_App SHALL be implemented with Next.js (App Router) and React, and SHALL be styled with Tailwind CSS.
2. THE ThenTide_App SHALL be implemented in TypeScript with strict mode enabled, and the TypeScript compiler SHALL report 0 errors when run in strict mode over the entire source tree.
3. THE ThenTide_App SHALL use pnpm as its package manager, SHALL commit `pnpm-lock.yaml`, and SHALL NOT commit `package-lock.json` or `yarn.lock`.
4. WHEN the project is scaffolded, THE ThenTide_App SHALL pin Next.js and every dependency to an exact version (no `^` or `~` range) after checking the official Next.js documentation, and SHALL record the selected Next.js version in the README.
5. THE ThenTide_App SHALL keep business logic, data access contracts, validation, date calculations, and permission models in framework-independent TypeScript modules that import no React, Next.js, DOM or browser API, or Supabase client code.
6. THE ThenTide_App SHALL include no React Native, Expo, React Native Web, or Expo Router dependency in the MVP.
7. THE ThenTide_App SHALL read the product name and tagline from a single brand configuration module, and no file under `app/` or `src/` other than the brand configuration module and test files SHALL contain the literal product name or tagline string. Configuration files, documentation such as the README, and HTML metadata are outside this restriction, and HTML metadata generated by application code SHALL read the values from the brand configuration module.
8. THE ThenTide_App SHALL display the exact, case-sensitive tagline "What we thought. What happened. What remains." on the landing screen and on Home.
9. WHEN the production build command (`pnpm build`, running `next build`) is run, THE ThenTide_App SHALL complete with exit code 0, and THE ThenTide_App SHALL NOT configure static export (`output: "export"`).
10. THE ThenTide_App SHALL provide `.env.example` containing the variables `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, and `NEXT_PUBLIC_SITE_URL`, each with a placeholder value only and no real credential.
11. IF a required public environment variable is missing or is an empty string at startup, THEN THE ThenTide_App SHALL display a configuration error page that names each missing variable, SHALL NOT render any other application page, and SHALL NOT send any request to the Backend.
12. THE ThenTide_App SHALL pin a Next.js 16.x version exactly, SHALL run on the standard Next.js Node.js server runtime (`next build` followed by `next start`), SHALL refresh Auth_Service sessions in a root Proxy (`proxy.ts`), and SHALL NOT use static export.
13. THE ThenTide_App SHALL provide exactly these approved routes: `/` (landing), `/home`, `/timeline`, `/explore`, `/explore/capsules/[id]`, `/events/[slug]`, `/groups`, `/groups/[id]`, `/demo`, `/demo/session/[id]`, and `/annual-record/[year]`, together with the authentication screens, Profile and settings screens, invitation, notification, and administration screens that the other requirements define.
14. WHEN a browser refreshes the page or a visitor navigates directly by URL to any supported route, THE ThenTide_App SHALL render that route on the Next.js server, without requiring a client-side fallback rewrite.

### Requirement 2: Authentication and Profiles

**User Story:** As a visitor, I want to register and sign in with my email, so that I can create and join capsules under my own identity.

#### Acceptance Criteria

1. WHEN a visitor submits a syntactically valid email address (maximum 254 characters) and a password of at least 8 characters and at most 72 UTF-8 bytes on the sign-up screen, THE Auth_Service SHALL create an account and send a verification email.
2. IF a visitor submits an invalid email format or a password that has fewer than 8 characters or more than 72 UTF-8 bytes on the sign-up screen, THEN THE ThenTide_App SHALL reject the submission, create no account, preserve the entered email value, and display a validation error indicating which field is invalid and the accepted bounds.
3. IF a visitor signs up with an email that already has an account, THEN THE ThenTide_App SHALL display the same confirmation message shown for a new sign-up and SHALL NOT reveal that the email is registered.
4. WHEN a User submits valid credentials for an account whose email is verified on the sign-in screen, THE Auth_Service SHALL establish an authenticated session and THE ThenTide_App SHALL navigate to Home.
5. IF a User submits valid credentials for an account whose email is not verified, THEN THE Auth_Service SHALL NOT establish a session and THE ThenTide_App SHALL display a message indicating that email verification is required, with an action to resend the verification email.
6. IF a User submits invalid credentials, THEN THE Auth_Service SHALL NOT establish a session and THE ThenTide_App SHALL display one error message that is identical whether or not the email exists.
7. IF the Auth_Service rejects a sign-up, sign-in, or verification-email request because a configured rate limit is reached, THEN THE ThenTide_App SHALL display a message indicating that the action is temporarily blocked, and THE Auth_Service SHALL establish no session.
8. WHEN an account is created, THE Backend SHALL create a Profile with a unique handle of 3 to 30 characters containing only lowercase letters a to z, digits 0 to 9, and underscores, compared case-insensitively.
9. IF a User submits a handle already in use, or a handle that violates the length or character rules in criterion 8, THEN THE Backend SHALL reject the change, keep the existing handle, and THE ThenTide_App SHALL display a handle-unavailable message for a duplicate handle or a handle-format message for an invalid one.
10. WHEN a User saves Profile edits, THE Backend SHALL accept a display name of 1 to 50 characters, a bio of 0 to 280 characters, an avatar image in an allowed image type of at most 3 MB, and a theme preference of system, light, or dark.
11. IF a Profile edit contains a value outside the limits in criterion 10, THEN THE Backend SHALL reject the whole edit, leave the stored Profile unchanged, and THE ThenTide_App SHALL display an error identifying each invalid field.
12. WHEN an unauthenticated visitor requests a protected route, THE ThenTide_App SHALL redirect the visitor to the sign-in screen and, after successful sign-in, SHALL navigate to the originally requested route.
13. WHEN a User selects Sign out, THE Auth_Service SHALL end the session and THE ThenTide_App SHALL redirect to the sign-in screen and SHALL deny access to protected routes until the next sign-in.
14. IF the Auth_Service or Backend is unreachable or returns an error during sign-up, sign-in, or Profile save, THEN THE ThenTide_App SHALL display an error message indicating the service is unavailable, preserve entered non-password form values, and allow the User to retry.
15. THE Backend SHALL derive User identity solely from `auth.uid()` for ownership and permission checks.
16. THE Backend SHALL NOT accept client-supplied values for admin, membership, or opened status as authorization inputs, as defined in Requirement 27.
17. THE ThenTide_App SHALL exclude phone-based proof-of-human, government-ID checks, and Personhood Scores from the MVP.
18. THE Auth_Service SHALL apply its configured rate limits to sign-up, sign-in, and verification-email requests.
19. WHEN a visitor starts the interactive demo, THE Auth_Service SHALL provide a Demo_Session_Identity without requiring the visitor to receive a verification email, as defined in Requirement 20.
20. THE ThenTide_App SHALL serve these public routes to Anonymous_Visitors without sign-in: `/`, the sign-in and sign-up screens, `/explore`, `/explore/capsules/[id]`, `/events/[slug]`, `/demo` (the interactive demo start screen and the Showcase_Demo), `/annual-record/[year]`, and public Profiles. THE ThenTide_App SHALL serve `/demo/session/[id]` and every other Demo_Sandbox route only to the owning Demo_Session_Identity under Requirement 20, and SHALL treat every other route, including `/home`, `/timeline`, `/groups`, and `/groups/[id]`, as a protected route under criterion 12.
21. THE Auth_Service SHALL require a valid Cloudflare Turnstile CAPTCHA token, verified by the Auth_Service through native Supabase Auth CAPTCHA protection (owner decision OD9, option A), for every sign-up request, every email-and-password sign-in request, every anonymous demo sign-in request, and every verification-email resend or password-reset request that the ThenTide_App implements.
22. IF the CAPTCHA token of a sign-up, email-and-password sign-in, anonymous demo sign-in, verification-email resend, or password-reset request is missing or invalid, THEN THE Auth_Service SHALL reject the request, SHALL create no account and no session, and THE ThenTide_App SHALL display an error indicating that the CAPTCHA check failed.
23. WHEN a User submits the email-and-password sign-in form, THE ThenTide_App SHALL obtain a Turnstile token and send it as the `captchaToken` of the sign-in request, and THE ThenTide_App SHALL send no CAPTCHA token for a session refresh, which the Auth_Service exempts.

### Requirement 3: Personal Capsule Lifecycle

**User Story:** As a User, I want to create a private capsule, fill it, seal it, and have it open automatically, so that I can preserve my perspective for my future self.

#### Acceptance Criteria

1. WHEN a User creates a Personal_Capsule, THE Backend SHALL set its visibility to Private and its status to DRAFT.
2. THE ThenTide_App SHALL offer exactly two filling windows: 7 days and 30 days.
3. THE ThenTide_App SHALL offer exactly five opening horizons: 30 days, 6 months, 1 year, 3 years, and 5 years.
4. WHEN a User starts filling a DRAFT Personal_Capsule, THE Backend SHALL set the status to FILLING and store the Sealing_Deadline in UTC as the Server_Time of the start plus the selected filling window.
5. WHEN the owner selects Seal on a FILLING Personal_Capsule while Server_Time is earlier than its Sealing_Deadline, THE Backend SHALL set the status to SEALED and record `sealed_at` from Server_Time.
6. WHEN Server_Time reaches the Sealing_Deadline of a FILLING Personal_Capsule, THE Backend SHALL treat the Personal_Capsule as sealed from the Sealing_Deadline and, when the SEALED status is persisted, SHALL record `sealed_at` equal to the Sealing_Deadline regardless of when the Due_Worker runs.
7. WHEN a Personal_Capsule seals, THE Backend SHALL calculate the Opening_Timestamp as `sealed_at` plus the selected opening horizon, using the date arithmetic defined in Requirement 25.
8. WHEN a User reaches the confirmation step for sealing, THE ThenTide_App SHALL display the exact calculated seal date and opening date, each with date, time, and timezone name, in the User's local timezone, and SHALL require an explicit confirm action before sealing.
9. IF the owner requests a change to the opening horizon or the Opening_Timestamp of a Personal_Capsule whose status is SEALED or OPENED, THEN THE Backend SHALL reject the request, leave the opening horizon and Opening_Timestamp unchanged, and THE ThenTide_App SHALL display an error message indicating that opening dates cannot be changed after sealing.
10. THE Backend SHALL enforce a constraint that the Opening_Timestamp is later than `sealed_at`, and IF a write violates the constraint, THEN THE Backend SHALL reject the write and preserve the existing stored values.
11. IF a request attempts an ordinary insert, update, or delete on the Contributions, membership, or terms of a Capsule whose status is SEALED or OPENED, or of a FILLING Capsule at or after its Sealing_Deadline, THEN THE Backend SHALL reject the request, leave the stored data unchanged, and THE ThenTide_App SHALL display an error message indicating that the Capsule is sealed.
12. WHILE a Capsule's Effective_Status is SEALED, THE ThenTide_App SHALL display a countdown to the Opening_Timestamp in days, hours, and minutes, updated at least once every 60 seconds, and a dashed bridge to the future opening point.
13. WHILE a Capsule's Effective_Status is OPENED, THE Backend SHALL authorize the owner or Accepted_Members to read its Contributions, regardless of whether the Due_Worker has persisted the OPENED status.
14. WHEN the Due_Worker runs, THE Backend SHALL set the status OPENED on every SEALED Capsule whose Opening_Timestamp is at or before Server_Time and SHALL create one opening Notification per authorized recipient for each such Capsule.
15. WHEN the owner of a Personal_Capsule or the Group_Creator of a Group_Capsule cancels the Capsule while it is DRAFT, or while it is FILLING and Server_Time is earlier than its Sealing_Deadline, THE Backend SHALL set the status to CANCELLED, retain the existing Contributions without deleting them, and write an audit log entry recording the User, the Capsule, and the cancellation timestamp.
16. IF a User attempts to cancel a Capsule whose status is SEALED, OPENED, or CANCELLED, or a FILLING Capsule at or after its Sealing_Deadline, or a Capsule the User neither owns nor created, THEN THE Backend SHALL reject the request, leave the status unchanged, and THE ThenTide_App SHALL display an error message indicating that the Capsule can no longer be cancelled.
17. THE Backend SHALL store all Capsule timestamps in UTC.
18. THE Backend SHALL index Capsules by `(opens_at, status)` to support due-capsule processing.
19. WHILE a Personal_Capsule is DRAFT or FILLING, THE Backend SHALL allow the owner to change the selected opening horizon to any of the five horizons in criterion 3.
20. WHILE a Capsule's Effective_Status is SEALED, THE Backend SHALL deny every actor, including the owner, the Group_Creator, Accepted_Members, and Contribution authors, read access to Contribution payloads and their media until the authorized Opening_Timestamp, and SHALL deny Admins any ordinary or general read access to them, as defined in Requirement 27. The only exception is the Admin report-review function of Requirement 27 criterion 43.

### Requirement 4: Contributions and Media

**User Story:** As a User, I want to add text, predictions, photos, and source links to a capsule, so that my original perspective is preserved with context.

#### Acceptance Criteria

1. WHILE a Capsule is FILLING, THE Backend SHALL allow its Accepted_Members, or the owner of a Personal_Capsule, to add Contributions whose type is permitted by the Capsule.
2. IF a User who is not an authorized member, or a User adding a Contribution of a type the Capsule does not permit, attempts to add a Contribution, THEN THE Backend SHALL reject the request and SHALL leave the Capsule's existing Contributions unchanged.
3. IF a User attempts to add a Contribution to a Capsule whose status is not FILLING, or to a FILLING Capsule at or after its Sealing_Deadline, THEN THE Backend SHALL reject the request and SHALL leave the Capsule's existing Contributions unchanged.
4. THE Backend SHALL store for every Contribution its author, creation timestamp from Server_Time, content type, `publish_publicly` value (default false), AI_Processing_Consent value (default false), and original payload.
5. WHEN a Capsule seals, THE Backend SHALL lock the original payload of every Contribution against ordinary modification.
6. THE Backend SHALL limit a text Contribution to 1 to 10,000 characters and SHALL reject a text Contribution outside that range.
7. THE ThenTide_App SHALL allow up to 5 photos per Contribution and SHALL prevent the User from attaching a sixth photo, with a message stating the 5-photo limit.
8. WHEN a User selects an image for upload, THE ThenTide_App SHALL re-encode the image on the client before upload as JPEG, WebP, or PNG, rescaled so that the longest side is at most 2048 px, with the EXIF orientation applied by rotating the pixels, and with EXIF, XMP, IPTC, ICC, and comment metadata removed, so that the uploaded file carries orientation 1 or no EXIF. IF the platform cannot perform this client-side re-encoding, THEN THE ThenTide_App SHALL NOT upload the image and SHALL display a message that photos are unavailable on this device.
9. IF an uploaded image exceeds 3 MB (3,145,728 bytes) after compression, THEN THE Backend SHALL reject the upload, THE ThenTide_App SHALL display the 3 MB limit, and the Contribution draft SHALL retain its other content.
10. IF an uploaded file has a MIME type other than image/jpeg, image/png, or image/webp, THEN THE Backend SHALL reject the upload, THE ThenTide_App SHALL display an error listing the allowed image types, and the Contribution draft SHALL retain its other content.
11. THE Backend SHALL store Capsule media in private Storage buckets.
12. WHEN a User requests a media asset, THE Backend SHALL issue a signed URL that expires within 300 seconds only if a server-side check confirms that the User is authorized to read the parent record at Server_Time under Requirement 27.
13. IF an unauthorized User requests a media asset, THEN THE Backend SHALL deny the request and SHALL NOT issue a signed URL.
14. THE ThenTide_App SHALL explain the allowed image types, the 5-photo limit, and the 3 MB limit to the User before upload.
15. THE ThenTide_App SHALL represent video as an external http or https link and SHALL NOT host raw video files.
16. THE Backend SHALL store for each media asset its storage path, MIME type, size in bytes, width and height in pixels, and checksum.
17. THE Backend SHALL store each source reference as a URL of at most 2,048 characters, its metadata, and user commentary of 0 to 2,000 characters, as defined in Requirement 11, and SHALL NOT store full copyrighted article text.
18. WHILE a Capsule is FILLING and Server_Time is earlier than its Sealing_Deadline, THE Backend SHALL allow the author of a Contribution to edit or delete that Contribution.
19. IF a User attempts to edit or delete a Contribution authored by another User, including when the requesting User is the Group_Creator or an Admin, THEN THE Backend SHALL reject the request and leave the Contribution unchanged.
20. THE Backend SHALL accept client image uploads only into a private staging location, and SHALL authorize an upload to that location only to a User who is the owner or an Accepted_Member of a Capsule whose Effective_Status is FILLING and whose Sealing_Deadline has not been reached.
21. WHEN a User finalizes an uploaded image, THE Backend SHALL create the permanent media object and its media record only through a server-side finalization operation that independently decodes, validates, and structurally sanitizes the file the client re-encoded under criterion 8, and that validates: the uploader identity; the membership; the Effective_Status; the MIME type sniffed from the file content (not only the declared type); a size of at most 3 MB (3,145,728 bytes); dimensions read by a bounded header parse with a longest side of at most 2048 px; a decoded pixel count (width times height) of at most 4,194,304 (2048 x 2048), chosen because the S3 measurements showed decode-to-validate of a 2048 x 2048 image at 118 MiB peak memory and 0.16 to 0.66 s CPU against the 256 MB and 2 s Edge Function limits, while a 12-megapixel image already exceeded 256 MiB; header dimensions equal to the decoded dimensions; rejection of malformed or truncated files; for JPEG, a valid End-Of-Image marker; an EXIF orientation that is absent or equal to 1; and removal of EXIF, XMP, IPTC, ICC, and comment metadata and trailing data by structural sanitization. The Backend SHALL NOT re-encode the image on the server.
22. WHEN the finalization of criterion 21 succeeds, THE Backend SHALL move the sanitized object to its permanent private path and create the media record under criterion 16.
23. IF the finalization of criterion 21 fails any validation, THEN THE Backend SHALL delete the staged object, create no media record, and THE ThenTide_App SHALL display the reason.
24. WHEN the Due_Worker runs, THE Due_Worker SHALL delete every staging object that was not finalized within 24 hours of its upload.
25. THE Backend SHALL read the configuration flag `MEDIA_UPLOADS_ENABLED`, which defaults to false, and WHILE `MEDIA_UPLOADS_ENABLED` is false, THE Backend SHALL create no staging object and no media record, THE finalization operation SHALL return the error `TT_MEDIA_UNAVAILABLE`, and THE ThenTide_App SHALL disable photo attachment and display that photos are unavailable, while every other Contribution type keeps working.
26. THE project SHALL set `MEDIA_UPLOADS_ENABLED` to true only after all of these gates are recorded as passed: the client re-encoding and the server validation and sanitization are implemented, the security tests of Requirement 23 criterion 48 pass, and an owner-approved validation in the hosted Edge Runtime confirms the CPU, memory, and codec behaviour. Local Deno benchmarks SHALL NOT count as hosted validation.

### Requirement 5: Group Capsule Creation and Contract

**User Story:** As a User, I want to create a group capsule governed by a contract chosen from platform-provided options, so that every member knows the rules before joining.

#### Acceptance Criteria

1. WHEN a User creates a Group_Capsule, THE ThenTide_App SHALL let the Group_Creator select only platform-provided options for filling period (7 or 30 days), opening horizon (30 days, 6 months, 1 year, 3 years, 5 years), visibility (Group-private or Public on opening), allowed contribution types, and an optional linked Event.
2. THE ThenTide_App SHALL limit the Capsule_Contract terms to the platform-provided options listed in criterion 1 and SHALL offer no field for custom contract rules.
3. WHEN the Group_Creator confirms Contract_Version 1 of a DRAFT Group_Capsule, THE Backend SHALL set the status to FILLING and set the Sealing_Deadline to the Server_Time of the confirmation plus the selected filling period.
4. THE Backend SHALL calculate the Sealing_Deadline of a Group_Capsule from Server_Time and the selected filling period only, disregarding any client-supplied sealing deadline value.
5. IF the Group_Creator submits a selection outside the platform-provided options, or submits no allowed contribution type, THEN THE Backend SHALL reject the creation, create no Group_Capsule, and THE ThenTide_App SHALL display an error identifying the invalid field.
6. THE Backend SHALL generate a human-readable Capsule_Contract showing the filling period, the Sealing_Deadline as an exact date and time, the opening horizon, the opening date rule ("sealing timestamp plus opening horizon") and, once sealed, the exact Opening_Timestamp, the visibility, the allowed contribution types, the linked Event, the early-opening rule, the member rights, the immutability of the Capsule after sealing, the publication consent rule of Requirement 14, the AI_Processing_Consent rule of Requirement 28, and the minimum of 2 Accepted_Members required at the Sealing_Deadline.
7. THE Capsule_Contract SHALL state that early opening requires unanimous approval from every Accepted_Member.
8. WHEN the Group_Creator confirms the Capsule_Contract, THE Backend SHALL record the Group_Creator as an Accepted_Member with the accepted Contract_Version number and a confirmation timestamp from Server_Time.
9. WHEN a Group_Capsule seals, THE Backend SHALL calculate and store the Opening_Timestamp as `sealed_at` plus the opening horizon of the in-force Contract_Version, using the date arithmetic defined in Requirement 25.
10. WHEN a Group_Capsule seals, THE ThenTide_App SHALL show the exact Opening_Timestamp, in the User's local timezone, to all Accepted_Members in the final contract view.
11. WHEN Server_Time reaches the Sealing_Deadline of a FILLING Group_Capsule that has at least 2 Accepted_Members, THE Backend SHALL treat the Group_Capsule as sealed from the Sealing_Deadline and, when the SEALED status is persisted, SHALL record `sealed_at` equal to the Sealing_Deadline regardless of when the Due_Worker runs.
12. IF any User, including the Group_Creator or an Admin, requests a manual seal of a Group_Capsule, THEN THE Backend SHALL reject the request, leave the status unchanged, and THE ThenTide_App SHALL display an error stating that a Group_Capsule seals only at its Sealing_Deadline.
13. WHEN the Group_Creator proposes a change to a changeable term (opening horizon, visibility, allowed contribution types, or linked Event) of a FILLING Group_Capsule, THE Backend SHALL create a proposed Contract_Version with the next sequential number, record the Group_Creator's acceptance of the proposed Contract_Version, and require every other Accepted_Member to accept the proposed Contract_Version.
14. IF a proposed Contract_Version is not accepted by every Accepted_Member before the Sealing_Deadline, THEN THE Backend SHALL keep the previous in-force Contract_Version in force at sealing, and THE Backend SHALL allow the Group_Creator to cancel the Group_Capsule before the Sealing_Deadline under Requirement 3.
15. THE Backend SHALL store each Contract_Version as an immutable snapshot and SHALL reject any update or deletion of a stored Contract_Version.
16. IF a proposed Contract_Version changes the filling period or the Sealing_Deadline, THEN THE Backend SHALL reject the proposal, create no Contract_Version, and THE ThenTide_App SHALL display an error stating that the Sealing_Deadline cannot be changed after Contract_Version 1 is confirmed.
17. IF the Group_Creator proposes a Contract_Version while another proposed Contract_Version for the same Group_Capsule is awaiting acceptance, THEN THE Backend SHALL reject the new proposal and leave the existing proposed Contract_Version unchanged.
18. WHEN every Accepted_Member has accepted a proposed Contract_Version before the Sealing_Deadline, THE Backend SHALL make that Contract_Version the in-force Contract_Version and write an audit log entry for the terms change.
19. IF Server_Time reaches the Sealing_Deadline of a FILLING Group_Capsule that has fewer than 2 Accepted_Members, THEN THE Backend SHALL set the status to CANCELLED, write an audit log entry, notify the Group_Creator and every Accepted_Member through the Notification_Service, and retain each existing Contribution as read-only for its author.
20. IF a Contribution, Invitation, Invitation acceptance, Contract_Version acceptance, or Member_Roster change is requested for a Group_Capsule at or after its Sealing_Deadline, THEN THE Backend SHALL reject the request and leave the stored data unchanged, even if the Due_Worker has not yet persisted the SEALED or CANCELLED status.
21. WHEN the Group_Creator cancels a Group_Capsule under Requirement 3 criterion 15, THE Backend SHALL, in the same transaction, have the Notification_Service create one capsule cancelled Notification for every Accepted_Member other than the Group_Creator and for every Invitee holding an INVITED Invitation immediately before the cancellation, set every such INVITED Invitation to EXPIRED under Requirement 6 criterion 14, and write an audit log entry for the cancellation.

### Requirement 6: Invitations, Acceptance, and Membership

**User Story:** As an invitee, I want to see the full contract before accepting, so that I only become a member by explicit consent.

#### Acceptance Criteria

1. WHEN the Group_Creator invites a User to a FILLING Group_Capsule while Server_Time is earlier than its Sealing_Deadline, THE Backend SHALL create an Invitation with status INVITED and an expiry timestamp set to the earlier of 14 days after creation and the Sealing_Deadline, and THE Notification_Service SHALL create an in-app Notification for the Invitee.
2. IF the Group_Creator invites a User who already has an Invitation with status INVITED or ACCEPTED for the same Group_Capsule, THEN THE Backend SHALL reject the new Invitation, create no second Invitation, and THE ThenTide_App SHALL display an error indicating the User is already invited or a member.
3. IF a User who is not the Group_Creator attempts to invite a User, or the Group_Capsule status is DRAFT, SEALED, OPENED, or CANCELLED, or Server_Time is at or after the Sealing_Deadline, THEN THE Backend SHALL reject the Invitation and create no Invitation record.
4. WHILE an Invitation has status INVITED, THE Backend SHALL limit the Invitee's read access to the data listed in Requirement 27 and SHALL reject any Contribution, Early_Open_Request, or Early_Open_Vote from the Invitee.
5. WHEN an Invitee views an Invitation, THE ThenTide_App SHALL display the complete in-force Capsule_Contract, including the opening horizon and the Sealing_Deadline as exact dates in the Invitee's local timezone, before enabling the Accept and Decline actions.
6. WHEN an Invitee with an INVITED Invitation selects Accept before the Invitation expiry and before the Sealing_Deadline, THE Backend SHALL set the Invitation status to ACCEPTED, record the accepted Contract_Version and `accepted_at` from Server_Time, add the Invitee to the Member_Roster, and THE Notification_Service SHALL notify the Group_Creator.
7. IF an Invitee selects Accept on a Contract_Version that is no longer the in-force Contract_Version, THEN THE Backend SHALL reject the acceptance, leave the Invitation status INVITED, and THE ThenTide_App SHALL prompt the Invitee to review the in-force Contract_Version.
8. IF an Invitee selects Accept at or after the Invitation expiry, at or after the Sealing_Deadline, or when the Invitation status is not INVITED, THEN THE Backend SHALL reject the acceptance, leave the Member_Roster unchanged, and THE ThenTide_App SHALL display an error indicating the reason.
9. WHEN an Invitee with an INVITED Invitation selects Decline, THE Backend SHALL set the Invitation status to DECLINED, leave the Member_Roster unchanged, and THE Notification_Service SHALL notify the Group_Creator.
10. WHEN Server_Time reaches the expiry of an Invitation with status INVITED, THE Backend SHALL set its status to EXPIRED, and THE Backend SHALL apply this status when the Invitation is read even if the Due_Worker has not yet run.
11. THE Backend SHALL enforce at most one membership record per User per Capsule.
12. THE Backend SHALL grant every Accepted_Member, including the Group_Creator, the same rights to read Contributions under Requirement 27, add Contributions, create an Early_Open_Request, and cast an Early_Open_Vote, regardless of whether that member has contributed.
13. WHEN a Group_Capsule seals, THE Backend SHALL freeze the Member_Roster to the Accepted_Members at the Sealing_Deadline and SHALL record the frozen Member_Roster count and `sealed_at` in the audit log.
14. WHEN a Group_Capsule seals or is cancelled, THE Backend SHALL set every Invitation still in status INVITED to EXPIRED and SHALL leave those Users outside the Member_Roster.
15. WHILE a Group_Capsule is SEALED or OPENED, or Server_Time is at or after its Sealing_Deadline, THE Backend SHALL reject any addition to or removal from its Member_Roster and any change to an Invitation status other than expiry under criterion 14, leaving the Member_Roster unchanged.
16. WHEN an Accepted_Member accepts, an Invitee declines, or a new Contribution is added, THE Notification_Service SHALL notify the Group_Creator or Accepted_Members as defined in Requirement 16.

### Requirement 7: Unanimous Early-Opening Requests

**User Story:** As an accepted member, I want to request an earlier opening that needs every member's approval, so that no single person can force it and no one is overruled.

#### Acceptance Criteria

1. WHILE a Group_Capsule's Effective_Status is SEALED, THE Backend SHALL allow any Accepted_Member on the frozen Member_Roster to create an Early_Open_Request, whether or not the Due_Worker has persisted the SEALED status.
2. IF a User who is not on the frozen Member_Roster attempts to create an Early_Open_Request, THEN THE Backend SHALL reject the request, SHALL create no Early_Open_Request, and THE ThenTide_App SHALL display an error indicating the User is not a member of the Group_Capsule.
3. IF the proposed date is not later than Server_Time, THEN THE Backend SHALL reject the Early_Open_Request, SHALL create no Early_Open_Request, and THE ThenTide_App SHALL display an error indicating the date must be in the future.
4. IF the proposed date is not earlier than the current Opening_Timestamp derived for the Effective_Status, THEN THE Backend SHALL reject the Early_Open_Request, SHALL create no Early_Open_Request, and THE ThenTide_App SHALL display an error indicating the date must be earlier than the current opening date.
5. IF a pending Early_Open_Request already exists for the Group_Capsule, THEN THE Backend SHALL reject a new Early_Open_Request, SHALL leave the existing request unchanged, and THE ThenTide_App SHALL display an error indicating a request is already pending.
6. WHEN an Early_Open_Request is created, THE Backend SHALL set its status to PENDING and SHALL set its expiry to the earlier of 7 days (168 hours) after creation and the proposed opening date.
7. WHEN an Early_Open_Request is created, THE Notification_Service SHALL create one in-app Notification for every Accepted_Member on the frozen Member_Roster, including the requester and members who have not contributed.
8. WHEN the requester opens the Early_Open_Request form, THE ThenTide_App SHALL display, before the request can be submitted, text stating that every Accepted_Member must approve for the Opening_Timestamp to change.
9. WHEN an Accepted_Member submits an Early_Open_Vote on a pending Early_Open_Request, THE Backend SHALL record the decision (Accept or Reject) with a Server_Time timestamp.
10. IF a User who is not on the frozen Member_Roster attempts to vote, THEN THE Backend SHALL reject the vote, SHALL record no vote, and THE ThenTide_App SHALL display an error indicating the User is not eligible to vote.
11. IF an Accepted_Member submits a second vote on the same Early_Open_Request, THEN THE Backend SHALL reject the duplicate vote and SHALL keep the first recorded vote unchanged.
12. IF an Early_Open_Vote targets a request that is not PENDING or that belongs to a different Capsule, THEN THE Backend SHALL reject the vote and SHALL record no vote.
13. WHEN any Accepted_Member votes Reject on a pending Early_Open_Request, THE Backend SHALL set the Early_Open_Request status to REJECTED within the same transaction as the vote and SHALL leave the Opening_Timestamp unchanged.
14. WHEN every Accepted_Member on the frozen Member_Roster has voted Accept on a pending Early_Open_Request before its expiry, THE Backend SHALL set the Early_Open_Request status to APPROVED and update the Opening_Timestamp to the proposed date within the same transaction as the final vote.
15. WHEN an Early_Open_Request becomes APPROVED, REJECTED, or EXPIRED, THE Notification_Service SHALL create one in-app Notification stating the outcome for every Accepted_Member on the frozen Member_Roster.
16. WHEN an Early_Open_Request reaches its expiry without every Accepted_Member voting Accept and without a Reject vote, THE Backend SHALL set its status to EXPIRED and SHALL leave the Opening_Timestamp unchanged.
17. THE Backend SHALL treat a missing vote as not accepted.
18. WHEN the Effective_Status of a Group_Capsule becomes OPENED at the current Opening_Timestamp, THE Backend SHALL make the Group_Capsule readable to its Accepted_Members and SHALL persist the OPENED status, even if an Early_Open_Request was rejected or expired.
19. THE Backend SHALL NOT require a Guardian, Key Holder, Group_Creator action, or Admin action to open a Group_Capsule on schedule.
20. THE Backend SHALL store every Early_Open_Request (requester, proposed date, status, creation timestamp, expiry) and every Early_Open_Vote (voter, decision, timestamp) as a retained audit record that ordinary operations cannot update or delete.
21. WHILE an Early_Open_Request exists for a Group_Capsule, THE ThenTide_App SHALL display its status, the proposed date in the User's local timezone, and the list of Accepted_Members who have not yet voted.
22. WHEN the Due_Worker runs, THE Backend SHALL set to EXPIRED every PENDING Early_Open_Request whose expiry is at or before Server_Time.
23. IF an Early_Open_Request is read while PENDING and its expiry is at or before Server_Time, THEN THE Backend SHALL evaluate it as EXPIRED and SHALL reject any new vote on it, even if the Due_Worker has not yet run.
24. WHEN an Early_Open_Request is created, THE Backend SHALL record no Early_Open_Vote on behalf of the requester and SHALL count the requester's approval only from an explicit Early_Open_Vote cast by the requester.
25. WHEN an Early_Open_Vote is submitted, THE Backend SHALL lock the Early_Open_Request row and record the vote and evaluate the resolution rules of criteria 13, 14, and 23 in one database transaction.
26. WHEN two or more Early_Open_Votes on the same Early_Open_Request are submitted concurrently, THE Backend SHALL serialize them so that the Early_Open_Request reaches exactly one terminal status (APPROVED, REJECTED, or EXPIRED) and SHALL update the Opening_Timestamp at most once.
27. IF an Early_Open_Vote arrives after the Early_Open_Request has left PENDING status, THEN THE Backend SHALL reject the vote, record no vote, and leave the request status and the Opening_Timestamp unchanged.
28. THE Backend SHALL change the Opening_Timestamp of a sealed Group_Capsule only when an Early_Open_Request becomes APPROVED under criterion 14.
29. IF the Group_Creator or an Admin attempts to approve, reject, expire, or cancel an Early_Open_Request, or to change the Opening_Timestamp, other than by casting an own Early_Open_Vote as an Accepted_Member on the frozen Member_Roster, THEN THE Backend SHALL reject the request and leave the Early_Open_Request and the Opening_Timestamp unchanged.

### Requirement 8: Canonical Events and Seed Data

**User Story:** As a User, I want curated canonical events, so that all perspectives about the same moment attach to one shared reference.

#### Acceptance Criteria

1. THE Backend SHALL store each Event with a slug, a title of 1 to 200 characters, a category, `starts_at`, `ends_at`, `prediction_cutoff_at`, and a status, where the slug is unique across all Events, contains 1 to 100 characters, and consists only of lowercase letters, digits, and hyphens.
2. THE Backend SHALL support Event categories: World and international affairs, Politics and public policy, Local and community, Sports, Science and research, Technology and innovation, Business and economy, Entertainment, Movies television and music, Culture and society, Gaming, Education, Environment and climate, Personal milestones, and Other.
3. IF a request creates or updates an Event with a category outside the supported list, THEN THE Backend SHALL reject the request and leave the stored Event unchanged.
4. THE Backend SHALL support a parent-child relationship between Events for subject, edition, and specific occurrence, with a maximum nesting depth of 3 levels.
5. IF a request sets an Event as its own parent or creates a cycle in the parent-child relationship, THEN THE Backend SHALL reject the request and leave the stored relationship unchanged.
6. THE Backend SHALL ship a curated seed set of at least 5 canonical Events, plus at least one Demo_Event in the Showcase_Demo with Before, During, and After content and at least one Demo_Event in the Demo_Template whose Before, During, and After phases can each be reached by fast-forwarding a Demo_Sandbox under Requirement 20.
7. WHEN a User saves a Source_Card from an Event_Room, THE Backend SHALL associate the Source_Card with the canonical Event of that Event_Room.
8. WHEN a User adds a source-link Contribution to a Capsule, THE ThenTide_App SHALL let the User associate the Contribution with zero or one existing canonical Event, and THE Backend SHALL save the Contribution without an Event association when none is selected.
9. THE Backend SHALL set `prediction_cutoff_at` equal to `starts_at` unless the curated Event defines a `prediction_cutoff_at` earlier than `starts_at`.
10. IF a request creates or updates an Event with `prediction_cutoff_at` later than `starts_at`, THEN THE Backend SHALL reject the request and leave the stored Event unchanged.
11. IF a request creates or updates an Event with `ends_at` earlier than or equal to `starts_at`, THEN THE Backend SHALL reject the request and leave the stored Event unchanged.
12. THE ThenTide_App SHALL treat a tournament edition and a match within it as separate Events, with the match Event linked to the edition Event as its child.
13. THE Backend SHALL store `starts_at`, `ends_at`, and `prediction_cutoff_at` of every Event in UTC.
14. WHEN a source URL is submitted from an Event_Room or a Capsule, THE Backend SHALL create no Event as a result of the submission.
15. WHEN an Anonymous_Visitor or a User opens Explore, THE ThenTide_App SHALL list canonical Events with each Event's title, category, and current phase as defined in Requirement 9, and SHALL let the viewer filter the list by one Event category.
16. WHEN an Anonymous_Visitor or a User opens Explore, THE ThenTide_App SHALL display a section of recently opened public Capsules limited to Public_Output under Requirement 14.
17. THE Backend SHALL return Explore lists in pages of 20 items and SHALL return the next page on request until all items are returned.
18. WHEN an Anonymous_Visitor opens Explore, THE ThenTide_App SHALL display Explore without requiring sign-in.
19. IF the selected Event category has no Events, THEN THE ThenTide_App SHALL display an empty state naming the selected category.

### Requirement 9: Event Room Phases, Predictions, and Live Experiences

**User Story:** As a User, I want to add predictions before an event and live experiences during it, so that each is preserved with its own timestamp.

#### Acceptance Criteria

1. WHEN a viewer opens an Event_Room, THE ThenTide_App SHALL display Before, During, and After navigation and SHALL mark exactly one phase as current: Before while Server_Time is earlier than `starts_at`, During while Server_Time is at or after `starts_at` and at or before `ends_at`, and After while Server_Time is later than `ends_at`.
2. WHILE the Before phase is current and Server_Time is at or after `prediction_cutoff_at`, THE ThenTide_App SHALL display the text label "Predictions frozen" as a sub-state of the Before phase.
3. WHEN a viewer opens an Event_Room, THE ThenTide_App SHALL display the `prediction_cutoff_at` timestamp in the viewer's local timezone together with the timezone name.
4. WHILE Server_Time is earlier than `prediction_cutoff_at`, THE Backend SHALL allow an authenticated User to add Predictions of kind prediction or expectation and to edit and delete that User's own Predictions, with each Prediction text limited to 1 to 2,000 characters.
5. WHEN Server_Time reaches `prediction_cutoff_at`, THE Backend SHALL treat all Predictions for that Event as frozen.
6. IF a User attempts to add a Prediction at or after `prediction_cutoff_at`, THEN THE Backend SHALL reject the operation, THE ThenTide_App SHALL display an error indicating that the prediction cutoff has passed, and THE Backend SHALL create no Prediction.
7. IF a User attempts to edit or delete a frozen Prediction through normal operations, THEN THE Backend SHALL reject the operation, THE ThenTide_App SHALL display an error indicating that the Prediction is frozen, and THE Backend SHALL leave the Prediction unchanged.
8. WHEN a viewer views a frozen Prediction, THE ThenTide_App SHALL display the Prediction with its `prediction_cutoff_at` timestamp and a text label indicating that it is frozen.
9. WHILE the During phase is current, THE Backend SHALL allow an authenticated User to add Live_Experiences, with each Live_Experience text limited to 1 to 2,000 characters.
10. WHEN a User adds a Live_Experience, THE Backend SHALL store it with a creation timestamp taken from Server_Time, separate from the timestamp of any Prediction by the same User.
11. IF a User attempts to add a Live_Experience while the During phase is not current, THEN THE Backend SHALL reject the operation, THE ThenTide_App SHALL display an error indicating that the Event window is closed or not yet open, and THE Backend SHALL create no Live_Experience.
12. WHILE the After phase is current, THE Backend SHALL allow an authenticated User to add Event_Reflections, with each Event_Reflection text limited to 1 to 2,000 characters.
13. IF a User attempts to add an Event_Reflection while the After phase is not current, THEN THE Backend SHALL reject the operation, create no Event_Reflection, and THE ThenTide_App SHALL display an error indicating that reflections open after the Event ends.
14. WHEN an Event_Record is created, THE Backend SHALL assign its kind (Prediction, Live_Experience, or Event_Reflection) from the phase rules of criteria 4, 9, and 12 evaluated at Server_Time, and SHALL reject a request whose requested kind is not permitted at Server_Time.
15. IF a request attempts to change the kind of an existing Event_Record, THEN THE Backend SHALL reject the request and leave the Event_Record unchanged.
16. WHILE any phase is current, THE Backend SHALL allow an authenticated User to add Event_Posts of 1 to 2,000 characters to the Event_Room.
17. THE ThenTide_App SHALL label each Live_Experience with the text "Live experience", each Prediction with the text "Prediction", and each Event_Reflection with the text "Reflection", and SHALL NOT display a Live_Experience or Event_Reflection under the Prediction label.
18. WHILE the After phase is current, THE ThenTide_App SHALL display the signed-in User's original Prediction beside the outcome shown in the Event_Room for each Event where the User has at least one Prediction.
19. IF the After phase is current and the signed-in User has no Prediction for the Event, THEN THE ThenTide_App SHALL display a message indicating that no Prediction was recorded for the Event.
20. THE Backend SHALL index Event_Records by `(event_id, created_at)`.
21. THE Backend SHALL paginate Event_Room lists with a page size of 20 items and SHALL return the next page on request until all items are returned.
22. WHERE an Event is a Demo_Event in a Demo_Sandbox, THE Backend SHALL evaluate the phase rules of this requirement against that Demo_Sandbox's Demo_Clock instead of Server_Time.
23. WHERE an Event is a Demo_Event in the Showcase_Demo, THE ThenTide_App SHALL display the fixed snapshot phase stored for each Showcase_Demo snapshot, and THE Backend SHALL evaluate no clock for that Demo_Event.

### Requirement 10: Event Discussions vs Preserved Records

**User Story:** As a User, I want ordinary discussion to stay separate from preserved records, so that only what I explicitly save becomes historical.

#### Acceptance Criteria

1. THE Backend SHALL store Event_Posts in a table separate from Event_Records.
2. THE Backend SHALL allow the author of an Event_Post to edit and delete that Event_Post, and SHALL allow Admins to restrict it through the Moderation_Service.
3. THE Backend SHALL NOT convert an Event_Post into an Event_Record unless the Event_Post author performs the Save to Event Record action.
4. WHEN a User selects Save to Event Record on that User's own Event_Post, THE Backend SHALL create a new Event_Record containing a copy of the Event_Post content, with its own creation timestamp taken from Server_Time, and SHALL leave the Event_Post unchanged.
5. IF a User selects Save to Event Record on an Event_Post authored by another User, THEN THE Backend SHALL reject the action and leave all records unchanged.
6. IF Save to Event Record would create an Event_Record that the Event phase rules of Requirement 9 do not permit at Server_Time, THEN THE Backend SHALL reject the action, SHALL create no Event_Record, and THE ThenTide_App SHALL display an error indicating that the Event_Room phase does not allow the record.
7. WHEN an Event_Post has been saved as an Event_Record, THE Backend SHALL keep the Event_Record unchanged by later edits or deletion of the Event_Post.
8. WHEN a User selects Add to capsule on that User's own Event_Post or Event_Record and chooses a Capsule, THE Backend SHALL create a Contribution in that Capsule containing a copy of the selected content, linked to its source item, with `publish_publicly` and AI_Processing_Consent set to false.
9. IF the chosen Capsule is not in FILLING status, is not owned or joined by the User as an Accepted_Member, or does not permit the content type, THEN THE Backend SHALL reject the Add to capsule action, SHALL create no Contribution, and THE ThenTide_App SHALL display an error indicating the reason.
10. THE ThenTide_App SHALL display discussion replies and preserved Event_Records in separate sections of the Event_Room, with each Event_Record marked by a text label "Preserved record" and its creation timestamp.
11. (P1) WHERE contextual responses are enabled, THE ThenTide_App SHALL offer exactly these four responses: "I was there too", "I experienced it differently", "I remember this", and "This changed my perspective".
12. THE ThenTide_App SHALL NOT display public prediction leaderboards, accuracy rankings, or like counts, and SHALL NOT order Event_Room items by any like or reaction count.

### Requirement 11: Source Cards and Context Capture

**User Story:** As a User, I want to save a news link with my own commentary, so that the source and my reason for saving it are preserved without republishing the article.

#### Acceptance Criteria

1. WHEN a User submits a valid source URL under criterion 5 and `EXTERNAL_FETCH_ENABLED` is true under criterion 25, THE Backend SHALL fetch the title, publisher, published date, and thumbnail URL through a server-side function that applies criteria 10 to 22.
2. THE Backend SHALL store each Source_Card with URL, title, publisher domain, publication date when available, the saved-at timestamp in UTC, category, canonical Event association (required for a Source_Card saved in an Event_Room and optional for a source-link Contribution in a Capsule, as defined in Requirement 8), user commentary of 0 to 2,000 characters, metadata status, and AI context status.
3. IF metadata retrieval fails, is refused under criteria 10 to 22, or does not complete within 10 seconds, THEN THE Backend SHALL store the Source_Card with the original URL and user commentary, SHALL set the metadata status to metadata-unavailable, and THE ThenTide_App SHALL show the User that metadata could not be retrieved and offer manual metadata entry under criterion 14.
4. WHEN a User opens the Source_Card save form, THE ThenTide_App SHALL display a prompt asking why the source is being saved and SHALL allow the User to save the Source_Card with the commentary field empty.
5. IF a submitted source URL is empty, exceeds 2,048 characters, is not a well-formed absolute URL, uses a scheme other than http or https, or contains embedded user credentials, THEN THE Backend SHALL reject the submission, SHALL NOT create a Source_Card, and THE ThenTide_App SHALL display an error indicating the URL is invalid and SHALL retain the User's entered commentary.
6. IF the submitted user commentary exceeds 2,000 characters, THEN THE Backend SHALL reject the submission, SHALL NOT create a Source_Card, and THE ThenTide_App SHALL display the character limit and SHALL retain the User's entered text.
7. THE Backend SHALL perform metadata fetching without exposing the service-role key or any AI key to the client.
8. WHERE a thumbnail is available and the source terms permit display, THE ThenTide_App SHALL display the Source_Card thumbnail.
9. IF a thumbnail is unavailable or its display is not permitted under the source terms, THEN THE ThenTide_App SHALL display the Source_Card without a thumbnail and SHALL NOT show a broken-image indicator.
10. IF a source URL specifies a port other than 80 for http or 443 for https, THEN THE Backend SHALL make no network connection for that URL and SHALL set the metadata status to metadata-unavailable.
11. WHEN the Backend fetches metadata for a source URL, THE Backend SHALL resolve the hostname through server-side DNS and SHALL validate every resolved address before opening any connection.
12. IF the hostname is `localhost` or any resolved address is a Prohibited_Address, THEN THE Backend SHALL make no connection to any address of that hostname and SHALL set the metadata status to metadata-unavailable. Prohibited_Addresses are: IPv4 loopback 127.0.0.0/8; IPv4 unspecified and "this network" 0.0.0.0/8; private 10.0.0.0/8, 172.16.0.0/12, and 192.168.0.0/16; shared address space 100.64.0.0/10; link-local 169.254.0.0/16; IETF protocol assignments 192.0.0.0/24; documentation 192.0.2.0/24, 198.51.100.0/24, and 203.0.113.0/24; benchmarking 198.18.0.0/15; multicast 224.0.0.0/4; reserved 240.0.0.0/4; broadcast 255.255.255.255; IPv6 unspecified `::`; IPv6 loopback `::1`; IPv6 unique-local fc00::/7; IPv6 link-local fe80::/10; IPv6 multicast ff00::/8; IPv6 documentation 2001:db8::/32; and any IPv4-mapped (::ffff:0:0/96), IPv4-compatible (::/96), or NAT64 (64:ff9b::/96) IPv6 form of a prohibited IPv4 address.
13. WHEN the Backend connects to fetch metadata, THE Backend SHALL connect only to the address validated under criterion 11, so that a second DNS resolution cannot redirect the connection to a Prohibited_Address.
14. IF the server-side runtime cannot bind the connection to the validated address, THEN THE Backend SHALL make no connection, SHALL set the metadata status to metadata-unavailable, and THE ThenTide_App SHALL offer manual metadata entry in which the User types a title of 1 to 300 characters, a publisher of 0 to 200 characters, and an optional publication date, stored with a marker indicating User-entered metadata.
15. WHEN a metadata response is a redirect, THE Backend SHALL validate the redirect target under criteria 5 and 10 to 13 before following it, and SHALL follow at most 3 redirects per source URL.
16. IF a metadata fetch requires a fourth redirect or a redirect target fails validation, THEN THE Backend SHALL stop the fetch and SHALL set the metadata status to metadata-unavailable.
17. THE Backend SHALL abort every metadata fetch that has not completed within 10 seconds measured from the first connection attempt across all redirects.
18. IF a metadata response body exceeds 2 MB (2,097,152 bytes), THEN THE Backend SHALL abort reading at that limit, discard the body, and set the metadata status to metadata-unavailable.
19. IF a metadata response has a content type other than `text/html` or `application/xhtml+xml`, THEN THE Backend SHALL extract no metadata from the response and SHALL set the metadata status to metadata-unavailable.
20. THE Backend SHALL extract metadata from the response markup only, without executing JavaScript, without browser automation, and without downloading files or resources referenced by the page, including the thumbnail image.
21. THE Backend SHALL send metadata requests without cookies, authorization headers, API keys, or other secrets, and SHALL store no cookies returned by the source.
22. IF a metadata fetch fails, THEN THE Backend SHALL return to the client a generic metadata-unavailable error that contains no resolved addresses, internal hostnames, ports, or network error details.
23. IF a metadata fetch fails with an error other than a validation refusal, timeout, size limit, or content-type mismatch, THEN THE Backend SHALL write an audit log entry containing the error category, the source URL scheme and hostname, and a Server_Time timestamp, and SHALL exclude credentials, URL query strings, and response bodies from the entry.
24. THE Backend SHALL apply to each Source_Card the access rules of its parent record as defined in Requirement 27.
25. THE Backend SHALL read the configuration flag `EXTERNAL_FETCH_ENABLED`, which defaults to false, and WHILE `EXTERNAL_FETCH_ENABLED` is false, THE Backend SHALL make no external metadata fetch and no DNS resolution for a source URL, SHALL set the metadata status to metadata-unavailable, and SHALL store the Source_Card with the user-entered metadata of criterion 14 only. Manual metadata entry is the owner-accepted temporary production fallback.
26. THE project SHALL set `EXTERNAL_FETCH_ENABLED` to true only after a hosted Edge Runtime validation of address-pinned connections (spike S1) has been run with owner approval and its result recorded, and the Backend SHALL NOT enable external fetching without address pinning under criterion 13. Local Deno results SHALL NOT count as hosted validation.

### Requirement 12: AI-Assisted Context and Capture-Time Snapshot

**User Story:** As a User, I want contextual analysis stored separately from my words, so that my original record is never altered.

#### Acceptance Criteria

1. THE Backend SHALL store each AI_Context_Snapshot in a table separate from the original Contribution, Event_Record, or Source_Card.
2. THE Backend SHALL NOT modify, overwrite, or replace the original Contribution, Event_Record, or Source_Card payload when creating or updating an AI_Context_Snapshot.
3. WHEN a Source_Card in an Event_Room or an Event_Record is added, or a Contribution of type text, prediction, or source link whose AI_Processing_Consent is true is added to a Capsule whose provider allows private content, the AI provider is configured and enabled, and processing is permitted under Requirement 28, THE Backend SHALL queue an AI_Job in the background and SHALL return control to the User without waiting for job completion.
4. THE AI_Service SHALL classify each target content as exactly one of: factual claim, opinion, prediction, personal experience, or insufficient evidence.
5. WHEN the AI_Service classifies content as a factual claim, THE AI_Service SHALL assign exactly one evidence label from: SUPPORTED_BY_AVAILABLE_SOURCES, CONTRADICTED_BY_AVAILABLE_SOURCES, DISPUTED_OR_CONTESTED, UNVERIFIED, or INSUFFICIENT_EVIDENCE.
6. THE AI_Service SHALL assign CONTRADICTED_BY_AVAILABLE_SOURCES only when at least one source in the Retrieved_Source_Set contradicts the claim and no source in it supports the claim; DISPUTED_OR_CONTESTED when sources in the Retrieved_Source_Set both support and contradict the claim; UNVERIFIED when no source in the Retrieved_Source_Set addresses the claim; and INSUFFICIENT_EVIDENCE when sources address the claim without establishing support or contradiction.
7. THE ThenTide_App SHALL present UNVERIFIED and INSUFFICIENT_EVIDENCE as an absence of supporting evidence, using wording distinct from the wording used for CONTRADICTED_BY_AVAILABLE_SOURCES.
8. THE Backend SHALL store for each AI_Context_Snapshot the classification, summary, citations, provider, model, prompt version, generation timestamp, and status, where status is exactly one of: pending (queued or in progress), ready, unavailable (provider not configured or unreachable), failed (retries exhausted), or not_requested (processing not permitted under Requirement 28).
9. THE AI_Service SHALL cite only sources contained in the Retrieved_Source_Set for the AI_Job, where the MVP Retrieved_Source_Set is limited to user-supplied URLs fetched under Requirement 11 and curated seeded Event sources.
10. WHEN the AI_Service returns a result, THE Backend SHALL validate every citation against the Retrieved_Source_Set and SHALL drop, or mark with the text label "unsourced", every citation that is not in the Retrieved_Source_Set.
11. THE Backend SHALL store for each citation the source title, URL, publisher when available, publication date when available, and retrieval timestamp.
12. THE AI_Service SHALL include at least one validated citation for each claim in an AI-generated summary, and IF no source in the Retrieved_Source_Set supports a claim, THEN THE AI_Service SHALL omit the claim or label it as unsourced.
13. WHEN sources disagree on a claim, THE AI_Service SHALL include each differing position as a separate position with its citation and SHALL NOT present a single verdict as final.
14. IF the Retrieved_Source_Set contains no evidence for a section or claim, THEN THE AI_Service SHALL state explicitly that evidence is missing.
15. THE ThenTide_App SHALL display an "AI-generated" label adjacent to every AI-generated summary, classification, and evidence label, and SHALL render AI-generated content in a container visually distinct from original human content and from external source cards.
16. IF the AI provider is unreachable or not configured, THEN THE Backend SHALL preserve the original record unchanged, SHALL save the record successfully, and SHALL set the snapshot status to unavailable.
17. WHILE an AI_Context_Snapshot has status pending, unavailable, failed, or not_requested, THE ThenTide_App SHALL display that status as text and SHALL NOT display a classification, summary, or evidence label for it.
18. WHERE seeded demo output is displayed, THE ThenTide_App SHALL label it as demo data.
19. THE Backend SHALL track each AI_Job with target, job type, prompt version, status, retry count, error summary, created timestamp, and updated timestamp.
20. IF an AI_Job attempt fails, THEN THE Backend SHALL retry the AI_Job up to 3 times with at least 60 seconds between attempts, and IF all 3 retries fail, THEN THE Backend SHALL set the AI_Job and the related snapshot or presentation status to failed and retain the error summary.
21. THE Backend SHALL execute AI provider calls only in server-side functions and SHALL keep the provider key out of the client bundle.
22. THE Backend SHALL keep at most one AI_Job per combination of target, job type, and prompt version, and IF a ready snapshot already exists for the same target and prompt version, THEN THE Backend SHALL return the existing snapshot and SHALL NOT call the AI provider again.
23. THE AI_Service SHALL be implemented behind a single provider-adapter interface.
24. THE Backend SHALL apply to each AI_Context_Snapshot the access rules of its target record as defined in Requirement 27.
25. THE Backend SHALL use Google Gemini on its free tier as the initial AI provider behind the provider adapter, SHALL read the model name from an environment variable, and SHALL operate with a budget of 0 USD and no paid billing enabled.
26. THE Backend SHALL enforce a global daily AI request limit and a per-User daily AI request limit, each configurable by environment variable.
27. IF the global or the per-User daily AI request limit is reached, THEN THE Backend SHALL leave the AI_Job waiting or set it to a status that shows the snapshot or presentation as unavailable, SHALL NOT call the AI provider, and SHALL complete the creation of the User's content normally.
28. WHERE AI is disabled by configuration, THE Backend SHALL queue no AI_Job, SHALL set the affected snapshot status to unavailable, and THE ThenTide_App SHALL continue to provide every non-AI function.
29. THE ThenTide_App SHALL NOT claim live web fact-checking, web search, or search grounding, and THE AI_Service SHALL limit its analysis to the Retrieved_Source_Set; WHEN the Retrieved_Source_Set does not establish support or contradiction, THE AI_Service SHALL label the result INSUFFICIENT_EVIDENCE or UNVERIFIED under criterion 6.

### Requirement 13: Then-vs-Now Opening Presentation

**User Story:** As a User, I want an opening presentation that sets my original record beside later evidence, so that I can see what changed.

#### Acceptance Criteria

1. WHEN an authorized viewer opens a Capsule whose Effective_Status is OPENED, THE ThenTide_App SHALL display the Then_vs_Now_Presentation with, for each Contribution of type text, prediction, or source link, the six sections Then, What was known then, What happened later, Different perspectives, The bigger picture, and Now, in that order.
2. THE ThenTide_App SHALL display the Then section using the unmodified original text, media, source link, and creation timestamp of the Contribution.
3. THE ThenTide_App SHALL fill the six sections as follows: Then shows the original expectations and records; What was known then shows the capture-time AI_Context_Snapshot; What happened later shows later evidence and developments; Different perspectives shows viewpoints of other contributors and of cited sources; The bigger picture shows missing information and remaining uncertainty; Now shows present-day Reflections.
4. WHEN a Capsule opens, no Then_vs_Now_Presentation content exists for a Contribution, and AI processing of that Contribution is permitted under Requirement 28, THE Backend SHALL queue an AI_Job that generates the content asynchronously in a server-side function and SHALL store the result separately from the original Contributions.
5. WHILE Then_vs_Now_Presentation content is pending, THE ThenTide_App SHALL display the Then and Now sections immediately and a pending label on each AI-generated section.
6. IF Then_vs_Now_Presentation generation fails, THEN THE Backend SHALL keep the original Contribution unchanged and SHALL retry under the retry rule of Requirement 12 (at most 3 retries at least 60 seconds apart, then status failed).
7. IF the AI provider is unreachable or not configured when a Capsule opens, THEN THE ThenTide_App SHALL display the original record and an unavailable label on each AI-generated section.
8. THE ThenTide_App SHALL label each presented outcome as exactly one of measurable, subjective, or unresolved and SHALL NOT display a right-or-wrong verdict.
9. IF no later evidence exists for a section, THEN THE ThenTide_App SHALL display a missing-evidence label in that section instead of generated content.
10. THE ThenTide_App SHALL show source title, publisher, URL, and publication date (or retrieval date when no publication date exists) for each cited source.
11. WHEN a User submits a Reflection of 1 to 5,000 characters on an opened Capsule, THE Backend SHALL store it as a new record with its own creation timestamp, linked to the original Contribution.
12. IF a User submits an empty Reflection or one longer than 5,000 characters, THEN THE Backend SHALL reject it, THE ThenTide_App SHALL display an error indicating the allowed length, and THE ThenTide_App SHALL keep the entered text in the form.
13. WHEN a Reflection is stored, THE Backend SHALL leave the original Contribution payload and timestamp unchanged.
14. WHEN the Then_vs_Now_Presentation is displayed at viewport widths from 360 px to 599 px, THE ThenTide_App SHALL render the six sections stacked in a single column without horizontal page overflow.
15. THE ThenTide_App SHALL include at least one seeded demo Then-vs-Now example containing a Source_Card, capture-time context, at least 1 later-evidence source, and at least 2 different perspectives, labeled as demo data.
16. WHEN a Capsule opens, THE ThenTide_App SHALL show the dashed bridge on the Timeline as a completed solid connection.
17. IF a User who is not an authorized viewer requests the Then_vs_Now_Presentation of a Capsule, THEN THE Backend SHALL deny access and THE ThenTide_App SHALL display an access-denied message without revealing Capsule content.
18. WHILE a Contribution of a Personal_Capsule or Group_Capsule is not processed by the AI provider, THE ThenTide_App SHALL display in that Contribution's AI-generated sections the text "AI context not available for private content" when the configured provider does not allow private content, and the text "AI context not requested" when the provider allows private content and AI_Processing_Consent is false, and SHALL display the Then and Now sections and the User's Reflections normally.
19. THE Backend SHALL build the Different perspectives section only from Contributions and Event_Records that the viewer is authorized to read under Requirement 27 and from cited sources in the Retrieved_Source_Set.
20. THE ThenTide_App SHALL display the Then_vs_Now_Presentation of the opened Showcase_Demo Group_Capsule using seeded demonstration content labelled as demo data.

### Requirement 14: Privacy, Visibility, and Per-Contribution Consent

**User Story:** As a User, I want my private content to stay private and public sharing to be an explicit choice, so that nothing is published without my consent.

#### Acceptance Criteria

1. THE Backend SHALL support exactly three visibility modes for a Capsule: Private, Group-private, and Public on opening, where Private applies only to Personal_Capsules and Group-private applies only to Group_Capsules.
2. WHEN a Personal_Capsule is created, THE Backend SHALL set its visibility to Private.
3. WHILE a Personal_Capsule is DRAFT or FILLING, THE Backend SHALL allow its owner to change its visibility between Private and Public on opening after an explicit confirmation step, and SHALL record that selection as the owner's Public_Consent for every Contribution of that Personal_Capsule.
4. THE Backend SHALL exclude Capsules and Contributions with visibility Private or Group-private, and Contributions without Public_Consent, from Public_Output and public Timelines for every viewer who is not the owner or an Accepted_Member.
5. WHERE a Group_Capsule visibility is Public on opening, THE Backend SHALL store a `publish_publicly` value of true or false for each Contribution, set to false when the Contribution is created.
6. WHILE a Group_Capsule with visibility Public on opening has Server_Time at or later than its Opening_Timestamp, THE Backend SHALL include in Public_Output only Contributions whose `publish_publicly` value is true.
7. WHILE a Personal_Capsule with visibility Public on opening has Server_Time at or later than its Opening_Timestamp, THE Backend SHALL include its Contributions in Public_Output, subject to the content checks of Requirement 19.
8. IF a User other than the Contribution's author, including the Group_Creator or an Admin, attempts to set `publish_publicly` on a Contribution, THEN THE Backend SHALL reject the request and leave the `publish_publicly` value unchanged.
9. WHILE a Contribution is editable under Requirement 4, THE Backend SHALL allow its author to set `publish_publicly` to true or false.
10. WHEN the author of a Contribution in a SEALED or OPENED Group_Capsule withdraws Public_Consent, THE Backend SHALL set `publish_publicly` to false and remove the Contribution from Public_Output within 5 seconds.
11. IF a viewer who is not the owner or an Accepted_Member requests a Capsule while Server_Time is earlier than its Opening_Timestamp, THEN THE Backend SHALL deny access and return no Contribution content.
12. THE Backend SHALL enforce the read and write rules of this requirement through the authorization model, RLS policies, and server-side functions defined in Requirement 27.
13. WHEN a terms change, sealing, membership freeze, vote, opening, moderation action, publication, or consent change occurs, THE Backend SHALL write an audit log entry containing the acting User or system actor, the action type, the target, and a Server_Time timestamp.
14. THE ThenTide_App SHALL NOT display any statement claiming that the platform operator cannot read stored content.
15. THE Backend SHALL NOT include the service-role key, AI provider key, or keepalive secret in the client bundle or in any file committed to version control.
16. WHEN a Capsule Contribution is linked to a public Event, THE Backend SHALL apply the Capsule's visibility and Public_Consent rules to the Contribution and SHALL exclude it from the Event_Room and from Public_Output unless those rules permit public display.
17. IF the author of a Contribution attempts to change `publish_publicly` from false to true after the Capsule has sealed, THEN THE Backend SHALL reject the change and leave the value false.

### Requirement 15: Home and Archive Pulse

**User Story:** As a User, I want a Home that shows what is happening in my archive, so that the product is useful between capsule openings.

#### Acceptance Criteria

1. WHEN a signed-in User opens Home, THE ThenTide_App SHALL display the Archive_Pulse containing these sections: capsules currently filling, upcoming openings, group activity and invitations, followed Event_Rooms, and recently opened public capsules.
2. WHEN a signed-in User opens Home, THE ThenTide_App SHALL display the exact tagline "What we thought. What happened. What remains." and a brand header.
3. WHEN a signed-in User opens Home, THE ThenTide_App SHALL display one reflective prompt of at most 200 characters, and THE ThenTide_App SHALL let the User dismiss it.
4. WHEN a signed-in User opens Home, THE ThenTide_App SHALL display upcoming openings ordered by Opening_Timestamp from earliest to latest, limited to Capsules the User is authorized to see.
5. WHEN a signed-in User opens Home, THE ThenTide_App SHALL display recently opened public capsules ordered by Opening_Timestamp from latest to earliest, limited to Public_Output from Capsules that opened within the previous 30 days.
6. THE ThenTide_App SHALL paginate each Archive_Pulse list at 20 items per page and SHALL load the next page when the User selects Load more or scrolls to the end of the list.
7. IF an Archive_Pulse section has no items, THEN THE ThenTide_App SHALL display a text empty state for that section and SHALL still display the other sections.
8. IF a User has no Capsules, Invitations, or followed Event_Rooms, THEN THE ThenTide_App SHALL display a guided empty state with a Create action instead of the Archive_Pulse sections.
9. IF loading an Archive_Pulse section fails, THEN THE ThenTide_App SHALL display an error indication with a Retry action for that section, SHALL keep the other sections displayed, and SHALL NOT display an invented or stale result as current.
10. THE ThenTide_App SHALL NOT display vanity metrics (follower counts, view counts, like counts) or a dashboard consisting only of countdowns on Home.
11. WHEN a signed-in User opens Home, THE Backend SHALL populate the followed Event_Rooms section of the Archive_Pulse from that User's Event_Follows as defined in Requirement 26.

### Requirement 16: Notifications

**User Story:** As a member, I want in-app notifications for important capsule and event activity, so that I can respond in time.

#### Acceptance Criteria

1. WHEN a notifiable activity occurs, THE Notification_Service SHALL create one in-app Notification for each intended recipient, using one of these types: capsule invitation, contract acceptance, contract decline, proposed Contract_Version, new group Contributions, early-opening request, early-opening outcome, capsule sealed, capsule cancelled, capsule opened, Event_Room activity for followed Events, Then-vs-Now Reflection, and content check notice.
2. THE Backend SHALL store each Notification with exactly one recipient, type, payload, idempotency key, `read_at` (null until read), and `created_at` in UTC.
3. THE Backend SHALL enforce a unique idempotency key per combination of triggering activity and recipient, so that repeated Due_Worker runs or retried requests create no duplicate Notification.
4. THE Notification_Service SHALL exclude the User who performed the triggering activity from the recipients, except that the requester of an Early_Open_Request is included as defined in Requirement 7.
5. THE Notification_Service SHALL limit each Notification payload to record identifiers and data that the recipient is already authorized to read under Requirement 27, and SHALL include no Contribution payload text, media, or AI-generated content in any payload.
6. THE Backend SHALL permit a User to read and update only that User's own Notifications, and SHALL reject any request to read or update another User's Notification.
7. THE Backend SHALL restrict updates by a User to the `read_at` field of a Notification, so that read state is stored per recipient.
8. THE Backend SHALL paginate Notification lists in pages of at most 20 items, ordered by `created_at` descending.
9. WHEN a User opens a Notification, THE ThenTide_App SHALL set `read_at` from Server_Time if `read_at` is null and SHALL navigate to the related item only if the User is authorized to read the related item at Server_Time.
10. IF the related item of an opened Notification no longer exists or is no longer accessible to the User, THEN THE ThenTide_App SHALL keep the Notification marked as read and SHALL display a message indicating the item is unavailable.
11. IF setting `read_at` fails, THEN THE ThenTide_App SHALL leave the Notification displayed as unread and SHALL display an error message indicating the update failed.
12. THE ThenTide_App SHALL display the count of unread Notifications, showing the exact number from 1 to 99 and "99+" for 100 or more, and SHALL hide the count when it is 0.
13. WHERE Realtime is available, THE ThenTide_App SHALL update group vote status and the unread Notification count within 5 seconds of the change, without a manual refresh.
14. IF Realtime is unavailable, THEN THE ThenTide_App SHALL refresh the unread Notification count and the Notification list when the User opens the Notification view.
15. THE ThenTide_App SHALL exclude browser push and native push from the MVP.
16. WHEN a Contribution is added to a FILLING Group_Capsule, THE Notification_Service SHALL create a new group Contributions Notification for each other Accepted_Member, subject to criterion 17.
17. IF an Accepted_Member already has an unread new group Contributions Notification for the same Group_Capsule, THEN THE Notification_Service SHALL create no additional new group Contributions Notification for that member and that Group_Capsule.
18. WHEN a Reflection is stored on an opened Group_Capsule, THE Notification_Service SHALL create a Then-vs-Now Reflection Notification for each other Accepted_Member of that Group_Capsule.
19. WHEN Event_Room activity occurs in an Event, THE Notification_Service SHALL create Event-activity Notifications only under the rules of Requirement 26.
20. WHEN a Group_Capsule becomes CANCELLED, THE Notification_Service SHALL create capsule cancelled Notifications for the recipients defined in Requirement 5: criterion 19 for cancellation at the Sealing_Deadline and criterion 21 for cancellation by the Group_Creator.

### Requirement 17: Timeline

**User Story:** As a User, I want a vertical photographic timeline of past, present, and future, so that I can see my preserved moments and sealed capsules in time.

#### Acceptance Criteria

1. WHEN a signed-in User opens the Timeline, THE ThenTide_App SHALL display the personal Timeline as a vertical spine with three groups and no overlap between them. Past holds items whose timestamp is earlier than the start of the current calendar day in the User's local timezone. Now holds items whose timestamp falls within the current local calendar day, together with a present marker. Future holds the opening points of SEALED Capsules whose Opening_Timestamp is later than the end of the current local day and the Sealing_Deadlines of FILLING Capsules that are later than the end of the current local day.
2. WHEN the Timeline renders a node that has an associated photo, THE ThenTide_App SHALL display the photo card above or beside the node and SHALL keep the timeline spine, the node connector, and the image visible at viewport widths of 360 px and above, without replacing the timeline with a list of stacked cards.
3. WHILE a Capsule's Effective_Status is SEALED, THE ThenTide_App SHALL connect the sealed Capsule node to its future opening point with a dashed bridge.
4. WHEN a User selects one of the Timeline filters All, Mine, Groups, or Events, THE ThenTide_App SHALL display only items matching that filter within 1 second, and SHALL indicate the selected filter with text or an icon in addition to color. All shows every authorized item. Mine shows items the User created. Groups shows items from Group_Capsules where the User is an Accepted_Member. Events shows Event_Records and Source_Cards linked to an Event.
5. THE ThenTide_App SHALL select the All filter by default when the Timeline opens.
6. THE ThenTide_App SHALL display a Create Capsule action on the Timeline that remains reachable without hover.
7. WHERE a shared moment has at least 2 distinct contributor Reflections or Event continuations, THE ThenTide_App SHALL display a branch from that node with one branch entry per Reflection or continuation, and SHALL display no branch for a node with fewer than 2.
8. THE Backend SHALL return Timeline query results in pages of at most 20 items, ordered by timestamp. Each page SHALL include a cursor for requesting the next page, and the last page SHALL indicate that no further items exist.
9. THE Backend SHALL index Timeline queries by author, capsule, event, and timestamp.
10. THE ThenTide_App SHALL show on a User's personal Timeline the Personal_Capsules the User owns, the Group_Capsules where the User is an Accepted_Member, and the Event_Records and Source_Cards the User authored, and SHALL exclude Capsules where the User is neither owner nor Accepted_Member, all Invitation content, and Contribution payloads of SEALED Capsules before their Opening_Timestamp, under the rules of Requirement 27.
11. THE ThenTide_App SHALL provide alt text for each Timeline image. The alt text SHALL be the User-supplied description when present, and otherwise a text stating the item type and its date.
12. IF the Timeline query fails, THEN THE ThenTide_App SHALL display an error indicating the Timeline could not be loaded with a Retry action, and SHALL retain the items already displayed.
13. IF the selected filter has no matching items, THEN THE ThenTide_App SHALL display an empty state naming the selected filter and offering the Create Capsule action.
14. WHILE the next Timeline page is loading, THE ThenTide_App SHALL display a loading indicator at the end of the list.
15. WHEN a Capsule on the Timeline opens, THE ThenTide_App SHALL replace its dashed bridge with a solid connection to the opening point.

### Requirement 18: Design System, Responsiveness, and Accessibility

**User Story:** As a User, I want a warm, editorial, mobile-first interface in light and dark themes, so that the product feels human and works on my phone.

#### Acceptance Criteria

1. THE ThenTide_App SHALL define the Design_System colors, typography, spacing, and radii in one central theme module using the exact ThenTide tokens, and SHALL NOT use hard-coded color, font, or radius values in screen or component modules.
2. THE ThenTide_App SHALL use the light theme tokens: background `#F3F0E8`, surface `#FFFEFB`, muted surface `#EAE6DC`, ink `#26302F`, secondary text `#6D746F`, teal `#55796E`, accessible teal text `#405F56`, ember `#B96D52`, accessible ember `#9F533D`, brass `#B5965D`, border `#DCD7CB`, success `#55796E`, warning `#A56E37`, and danger `#A84E43`.
3. THE ThenTide_App SHALL use the dark theme tokens: background `#172629`, surface `#203538`, raised surface `#263F42`, text `#F3F0E8`, secondary text `#C5C9BF`, sage `#638A81`, accessible sage text `#91B2A7`, coral `#C97962`, stone `#B7BAA7`, brass `#B7A47B`, and border `#3A5050`.
4. WHEN a User selects system, light, or dark theme preference, THE ThenTide_App SHALL apply the selected theme to all P0 screens within 300 ms without a page reload. WHERE the preference is system, THE ThenTide_App SHALL follow the operating system color scheme.
5. THE ThenTide_App SHALL render text in the accessible teal, accessible ember, and accessible sage tokens with a contrast ratio of at least 4.5:1 against the background or surface token it is displayed on.
6. THE ThenTide_App SHALL use Newsreader for display headings, Source Sans 3 for UI and body text, and IBM Plex Mono for dates and metadata.
7. THE ThenTide_App SHALL load fonts from local assets and SHALL include the font licence files in the repository.
8. IF a font fails to load, THEN THE ThenTide_App SHALL render text using the fallbacks Georgia or serif for headings, system sans-serif for UI and body text, and system monospace for dates and metadata, and SHALL keep all content readable and visible.
9. THE ThenTide_App SHALL use a single consistent line icon family with one stroke width across all screens.
10. THE ThenTide_App SHALL use card corner radii of 10 to 14 px, borders of 1 px, and shadows with a blur radius of at most 12 px and opacity of at most 0.12.
11. THE ThenTide_App SHALL NOT use generic SaaS component kits, glassmorphism (background blur or translucent frosted panels), random gradient fills, 3D blob graphics, or vanity metric dashboards.
12. WHILE the viewport width is 0 to 1023 px, THE ThenTide_App SHALL display bottom navigation with exactly the items Home, Timeline, Explore, Groups, and Create, in that order, and SHALL indicate the active item with text or icon change as well as color.
13. WHERE the viewport width is 1024 px or greater, THE ThenTide_App SHALL display an expanded sidebar containing the same five navigation items and a central content column, using the same theme tokens and icon family.
14. THE ThenTide_App SHALL use the breakpoints sm 0 to 599 px, md 600 to 1023 px, and lg 1024 px and above.
15. THE ThenTide_App SHALL render all P0 screens at 360 px and 390 px viewport widths with no horizontal page scrolling, meaning document scroll width equals viewport width.
16. THE ThenTide_App SHALL provide interactive targets of at least 44 by 44 px for all buttons, links, inputs, and navigation items, except inline text links within a paragraph.
17. THE ThenTide_App SHALL make every action reachable through tap, click, or keyboard focus without requiring hover.
18. THE ThenTide_App SHALL use body text of at least 16 px and horizontal gutters of 16 to 20 px on viewports of 0 to 599 px.
19. WHILE the mobile keyboard is open, THE ThenTide_App SHALL keep the focused form field fully visible and SHALL apply device safe-area insets so that no content or navigation is obscured by device notches or system bars.
20. THE ThenTide_App SHALL convey every status (including success, warning, danger, sealed, opened, pending, and unavailable) with a text label or icon in addition to color.
21. WHERE the User's operating system or browser has reduced motion enabled, THE ThenTide_App SHALL disable all animation other than state changes shown without movement.
22. THE ThenTide_App SHALL limit animation to the following transitions, each lasting 150 to 600 ms: timeline node draw-in, seal closure, bridge completion on opening, and opening presentation unfold.
23. WHEN a Then_vs_Now_Presentation is opened and the User's explicit theme preference is system or dark, THE ThenTide_App SHALL display the Then_vs_Now_Presentation in the dark theme.
24. WHEN a Then_vs_Now_Presentation is opened and the User's explicit theme preference is light, THE ThenTide_App SHALL display the Then_vs_Now_Presentation in the light theme.
25. WHEN an interactive element receives keyboard focus, THE ThenTide_App SHALL display a visible focus indicator with a contrast ratio of at least 3:1 against the adjacent colors, in both light and dark themes.

### Requirement 19: Moderation and Reporting

**User Story:** As a User, I want to report unsafe content and have admins review it, so that scheduled publication cannot be used to harm others.

#### Acceptance Criteria

1. THE ThenTide_App SHALL provide a report action on every item of content that the signed-in User is authorized to read and did not author, including public content and Capsule content readable by that User, with a required selection of exactly one category from: harassment or abuse, hate or discrimination, privacy violation, illegal content, spam, and other.
2. WHEN a signed-in User submits a report, THE Moderation_Service SHALL store the reporter, target, category, status OPEN, and Server_Time timestamp, and THE ThenTide_App SHALL display a confirmation that the report was received.
3. IF a report is submitted without a category, or the optional report comment exceeds 1,000 characters, THEN THE Moderation_Service SHALL reject the report, THE ThenTide_App SHALL display an error indicating the invalid field, and THE ThenTide_App SHALL retain the entered data.
4. IF a User submits a report on a target that the same User has already reported with status OPEN, THEN THE Moderation_Service SHALL reject the duplicate report and THE ThenTide_App SHALL display a message that the report already exists.
5. THE Moderation_Service SHALL provide a review queue that lists reports in OPEN status, ordered by timestamp from oldest to newest and paginated at 20 reports per page, accessible only to Admins.
6. IF a non-Admin or an unauthenticated requester requests the review queue or any moderation action, THEN THE Backend SHALL deny access, change no data, and return an authorization error.
7. WHEN an Admin restricts or quarantines content, THE Moderation_Service SHALL require a reason of 1 to 500 characters, apply the visibility change, set the related report status to RESOLVED, and write an audit log entry recording the Admin, target, action, reason, Server_Time timestamp, and resulting visibility change.
8. WHEN an Admin dismisses a report, THE Moderation_Service SHALL set the report status to DISMISSED, leave the target's visibility unchanged, and write an audit log entry recording the Admin, report, and timestamp.
9. WHEN content is quarantined, THE Backend SHALL exclude the content from all views except Admin views within 5 seconds of the action, while retaining the original payload unmodified.
10. THE Moderation_Service SHALL treat quarantine of sealed content as an exceptional Admin-only operation that changes only visibility, SHALL reject any edit of the sealed original payload, and SHALL permit an Admin to inspect a sealed Contribution only through the report-review function of Requirement 27 criterion 43.
11. WHEN a Contribution, Event_Record, or Event_Post is submitted, and again for a Contribution before public release at or after the Opening_Timestamp of a Capsule with public visibility, THE Backend SHALL run content checks that detect disallowed URL schemes (any scheme other than http or https), content exceeding the allowed length limits, and content matching an Admin-maintained blocklist.
12. IF a content check on a Contribution fails before public release, THEN THE Backend SHALL withhold the failing Contribution from Public_Output, retain it unmodified for its author and Admin review, create a report with status OPEN, and notify the author through the Notification_Service with a content check notice.
13. IF a User submits a report on a target that the User is not authorized to read, THEN THE Moderation_Service SHALL reject the report and create no report record.
14. THE Backend SHALL grant an Admin read access to private or Group-private content only when that content is the target of a report, as defined in Requirement 27. While a Capsule's Effective_Status is SEALED, Admins have no ordinary or general read access to its Contribution payloads or media; the only exception is that an Admin may inspect the exact reported Contribution through the dedicated report-review function of Requirement 27 criterion 43, which requires an OPEN report on that exact Contribution and a mandatory review reason, and which writes an audit log entry for every access. A Contribution reported after a content check failure at submission under criterion 12 is reviewable by Admins while the Capsule is still FILLING and, while the report is OPEN, through that function after sealing.
15. THE Moderation_Service SHALL limit every quarantine or restriction action to a change of visibility and SHALL leave Opening_Timestamps, Early_Open_Votes, Early_Open_Request statuses, and Member_Rosters unchanged.
16. IF a content check fails at submission of an Event_Record or Event_Post, THEN THE Backend SHALL reject the submission and create no record, and THE ThenTide_App SHALL display an error indicating which check failed and retain the entered text.

### Requirement 20: Demo Modes (Showcase_Demo and Demo_Sandbox)

**User Story:** As a judge, I want a complete read-only demonstration and an isolated interactive copy of my own, so that I can evaluate the full Then-vs-Now flow without waiting and without other judges changing what I see.

#### Acceptance Criteria

1. THE Backend SHALL provide exactly one Showcase_Demo, flagged DEMO, containing: 1 Group_Capsule with a frozen Capsule_Contract and at least 3 Accepted_Members; 1 Demo_Event with Predictions, Live_Experiences, and Event_Reflections; 1 Early_Open_Request with at least 1 Early_Open_Vote recorded; a snapshot of the Group_Capsule in the SEALED state; a snapshot of the same Group_Capsule in the OPENED state with a Then_vs_Now_Presentation; AI-generated context labelled as demo data; and at least 2 different perspectives.
2. THE Backend SHALL store each Showcase_Demo record with a fixed status or Event phase and a snapshot label naming the state the record shows (for example "Before opening" or "After opening"), and SHALL evaluate no clock for Showcase_Demo records.
3. THE Backend SHALL allow every actor, including Anonymous_Visitors, to read the Showcase_Demo, and SHALL apply the sealed-content rule of Requirement 27 criterion 18 to every Showcase_Demo snapshot whose status is SEALED.
4. IF any actor, including an Admin through the client API, attempts to create, update, delete, fast-forward, or reset a Showcase_Demo record, THEN THE Backend SHALL reject the request and leave the Showcase_Demo unchanged.
5. WHILE a Showcase_Demo record, a Demo_Sandbox record, or a Demo_Clock is displayed, THE ThenTide_App SHALL show a text label containing the word "Demo" or "Simulation" on every screen that shows that record, and SHALL show the snapshot label of each displayed Showcase_Demo record.
6. THE Backend SHALL ship a Demo_Template containing: 1 FILLING Group_Capsule in which at least 1 Demo_Persona holds an INVITED Invitation; 1 SEALED Group_Capsule with a frozen Capsule_Contract and at least 3 Accepted_Members whose opening can be reached by fast-forward; 1 Demo_Event whose Before, During, and After phases can each be reached by fast-forward; AI-generated context labelled as demo data; at least 2 different perspectives; and Then_vs_Now_Presentation content for the SEALED Group_Capsule.
7. WHEN a visitor starts the interactive demo, THE Backend SHALL create a Demo_Sandbox cloned from the Demo_Template, owned by exactly one Demo_Session_Identity, with its Demo_Clock set to the Demo_Template's initial clock time, and SHALL associate every cloned record with the Demo_Sandbox ID.
8. WHEN a Demo_Sandbox is created, THE Backend SHALL assign the Demo_Operator the role that the Demo_Template defines for the operator in each cloned Capsule (owner, Group_Creator, or Accepted_Member) and SHALL assign every other member role to a Demo_Persona.
9. IF any actor other than the Demo_Operator of a Demo_Sandbox, including an Admin or the Demo_Operator of another Demo_Sandbox, requests to read, create, update, or delete a record of that Demo_Sandbox, THEN THE Backend SHALL reject the request and leave the Demo_Sandbox unchanged.
10. WHILE a request acts on a record in a Demo_Sandbox, THE Backend SHALL apply every role, membership, record-state, and sealed-content check of Requirement 27 to the Demo_Operator and the Demo_Personas as for records outside Demo_Sandboxes, so that a Demo_Clock grants no access beyond the role and membership held in the Demo_Sandbox.
11. WHERE a record belongs to a Demo_Sandbox, THE Backend SHALL evaluate that record's time-based rules (sealing, opening, Invitation expiry, Early_Open_Request expiry, and Event phases) against that Demo_Sandbox's Demo_Clock.
12. WHEN the Demo_Operator selects fast-forward with a target time that is later than the current Demo_Clock time and at most the latest of the Opening_Timestamps of the Capsules in the Demo_Sandbox and 24 hours after the `ends_at` of each Demo_Event in the Demo_Sandbox, THE Backend SHALL advance only the Demo_Clock of the Demo_Operator's own Demo_Sandbox to the target time.
13. IF a fast-forward request supplies a target time that is not later than the current Demo_Clock time or is later than the limit of criterion 12, THEN THE Backend SHALL reject the request, leave the Demo_Clock unchanged, and THE ThenTide_App SHALL display an error indicating the target time is invalid.
14. IF a fast-forward or reset request targets a record outside the caller's own Demo_Sandbox, including a Showcase_Demo record, a record of another Demo_Sandbox, or a record not flagged DEMO, THEN THE Backend SHALL reject the request, leave all timestamps and every Demo_Clock unchanged, and THE ThenTide_App SHALL display an error indicating that fast-forward and reset are available only in the caller's own Demo_Sandbox.
15. WHEN a fast-forward brings a Demo_Sandbox's Demo_Clock to or past the Opening_Timestamp of a Capsule in that Demo_Sandbox, THE ThenTide_App SHALL display the Then_vs_Now_Presentation for that Capsule to the Demo_Operator within 5 seconds of the fast-forward completing, subject to the Demo_Operator's role under criterion 10.
16. WHEN the Demo_Operator selects reset, THE Backend SHALL restore the records and the Demo_Clock of the Demo_Operator's own Demo_Sandbox to the Demo_Template's initial state, removing data added to that Demo_Sandbox after creation, without modifying any other Demo_Sandbox, the Showcase_Demo, the Demo_Template, or any record not flagged DEMO.
17. WHEN the Demo_Operator selects a "Simulate member accept" or "Simulate member vote" action for a Demo_Persona in the Demo_Operator's own Demo_Sandbox, THE Backend SHALL record the Invitation acceptance or Early_Open_Vote of that Demo_Persona, marked as simulated, applying the validation rules of Requirements 6 and 7 evaluated against the Demo_Sandbox's Demo_Clock.
18. IF a simulated member action targets an identity that is not a Demo_Persona, or a Demo_Persona or record outside the caller's own Demo_Sandbox, THEN THE Backend SHALL reject the request and leave all records unchanged.
19. THE ThenTide_App SHALL display a text label "Simulated" on every Invitation acceptance and Early_Open_Vote recorded under criterion 17.
20. THE Backend SHALL leave Server_Time unaltered by every Demo_Clock and SHALL evaluate RLS and every access control using Server_Time for every record outside a Demo_Sandbox.
21. THE Backend SHALL NOT change any timestamp, status, or Opening_Timestamp of a Capsule or Event that is not flagged DEMO as a result of any demo operation (sandbox creation, fast-forward, reset, simulated member action, or sandbox expiry).
22. IF a Demo_Session_Identity that already owns an active Demo_Sandbox starts the interactive demo, THEN THE Backend SHALL return the existing Demo_Sandbox and SHALL create no second Demo_Sandbox, so that each Demo_Session_Identity owns at most 1 active Demo_Sandbox.
23. IF 200 Demo_Sandboxes are active when a visitor starts the interactive demo, THEN THE Backend SHALL create no Demo_Sandbox, and THE ThenTide_App SHALL display a message stating that the interactive demo is at capacity and that the Showcase_Demo remains available, with a link to the Showcase_Demo.
24. WHEN Demo_Sandbox creation requests arrive concurrently, THE Backend SHALL count active Demo_Sandboxes and create the Demo_Sandbox in one serialized transaction, so that the number of active Demo_Sandboxes never exceeds 200.
25. WHEN Server_Time reaches 24 hours after a Demo_Sandbox's creation, THE Backend SHALL treat that Demo_Sandbox as expired and SHALL deny every request on its records, even before the Due_Worker deletes the Demo_Sandbox.
26. WHEN the Due_Worker runs, THE Backend SHALL delete every expired Demo_Sandbox together with all records carrying its Demo_Sandbox ID, without modifying any other Demo_Sandbox, the Showcase_Demo, the Demo_Template, or any record not flagged DEMO.
27. THE Backend SHALL exclude Demo_Sandbox records from Explore, public Profiles, Event_Room views of Events outside the Demo_Sandbox, the Annual_Record, the Timelines and Notifications of every User other than the Demo_Operator, and all Public_Output.
28. THE Notification_Service SHALL create Notifications for activity in a Demo_Sandbox only for the Demo_Operator of that Demo_Sandbox.
29. THE Backend SHALL let Demo_Sandbox records reference seeded demo media assets read-only, and IF the Demo_Operator attempts to upload media in a Demo_Sandbox, THEN THE Backend SHALL reject the upload and THE ThenTide_App SHALL display a message stating that uploads are unavailable in the demo.
30. WHILE a record belongs to a Demo_Sandbox, THE Backend SHALL use the AI-generated content cloned from the Demo_Template, SHALL queue no AI_Job and make no source metadata fetch for that record, and SHALL set the AI_Context_Snapshot status of every record added in the Demo_Sandbox to unavailable.
31. IF a Demo_Session_Identity that is not a User requests any operation outside its own Demo_Sandbox, THEN THE Backend SHALL grant only the read access granted to an Anonymous_Visitor and SHALL reject every create, update, and delete request.
32. THE Backend SHALL include Showcase_Demo records in Public_Output only with the demo label of criterion 5, and SHALL include no other record flagged DEMO in Public_Output.
33. THE README SHALL document both demo modes: how to open the Showcase_Demo without sign-in; how to start a Demo_Sandbox; how to use fast-forward, reset, and the simulated member actions; the 24-hour expiry and automatic deletion; the limit of 1 active Demo_Sandbox per Demo_Session_Identity; and the cap of 200 active Demo_Sandboxes.
34. WHEN the Due_Worker runs, THE Due_Worker SHALL delete every anonymous Demo_Session_Identity Auth account whose Demo_Sandbox has expired, together with that expired Demo_Sandbox, and SHALL delete only accounts flagged anonymous that hold no data outside a Demo_Sandbox.

### Requirement 21: Scheduled Workflows and Operations

**User Story:** As the project owner, I want scheduled helpers for keepalive and due actions, so that the prototype stays available and transitions are persisted.

#### Acceptance Criteria

1. THE repository SHALL contain a GitHub Actions workflow that, once every 24 hours, calls a Backend keepalive function authenticated by its own keepalive secret. The keepalive function SHALL perform one read-only database query and SHALL modify no data.
2. THE repository SHALL contain a GitHub Actions workflow that calls the Due_Worker function on a schedule with an interval of 5 to 15 minutes.
3. WHEN the Due_Worker endpoint or the keepalive endpoint receives a request without its secret or with an incorrect secret, THE Backend SHALL reject the request, SHALL perform no state change, and SHALL return an authorization failure to the caller.
4. THE repository SHALL NOT contain the Due_Worker secret or the keepalive secret in source control. THE secrets SHALL be stored in GitHub Actions secrets.
5. THE Backend SHALL evaluate every time-based access and write rule (sealing, opening, Invitation expiry, Early_Open_Request expiry, and Event phases) against Server_Time at the moment of each request, regardless of when the Due_Worker last ran.
6. WHEN the Due_Worker runs, THE Due_Worker SHALL perform these tasks in a single invocation, in this order: persist SEALED, with `sealed_at` equal to the Sealing_Deadline and the Opening_Timestamp calculated under Requirement 25, for every FILLING Personal_Capsule and every FILLING Group_Capsule with at least 2 Accepted_Members whose Sealing_Deadline is at or before Server_Time; persist CANCELLED for every FILLING Group_Capsule whose Sealing_Deadline is at or before Server_Time and that has fewer than 2 Accepted_Members; set EXPIRED on every INVITED Invitation whose expiry is at or before Server_Time; set EXPIRED on every PENDING Early_Open_Request whose expiry is at or before Server_Time; set OPENED on every SEALED Capsule whose Opening_Timestamp is at or before Server_Time; retry each AI_Job eligible under Requirement 12 (status pending or awaiting retry, retry count below 3, and at least 60 seconds since the previous attempt); delete every expired Demo_Sandbox under Requirement 20 criterion 26; delete expired anonymous Demo_Session_Identity Auth accounts under Requirement 20 criterion 34; and delete unfinalized staging objects under Requirement 4 criterion 24.
7. IF one task in a Due_Worker run fails for a Capsule, Invitation, Early_Open_Request, AI_Job, or Demo_Sandbox, THEN THE Due_Worker SHALL record an error summary for that item, SHALL continue with the remaining items, and SHALL return a response that reports the number of failed items.
8. IF an AI_Job reaches 3 failed retries, THEN THE Due_Worker SHALL set the AI_Job status to failed and SHALL NOT retry it again.
9. WHEN the Due_Worker runs two or more times for the same due item, THE Backend SHALL apply the state transition once and SHALL create exactly one Notification per recipient per event.
10. WHEN the Due_Worker finishes a run, THE Due_Worker SHALL return a response stating the number of Capsules sealed, Group_Capsules cancelled, Invitations expired, Early_Open_Requests expired, Capsules opened, AI_Jobs retried, and Demo_Sandboxes deleted.
11. THE README SHALL state that the keepalive workflow is a prototype mitigation and not an availability guarantee.
12. WHEN the Due_Worker evaluates a record in a Demo_Sandbox, THE Due_Worker SHALL use that Demo_Sandbox's Demo_Clock instead of Server_Time for the record's state transitions, SHALL use Server_Time for Demo_Sandbox expiry, and SHALL perform no state transition on Showcase_Demo or Demo_Template records.
13. THE Backend SHALL evaluate all authorization and write rules against Effective_Status, so that a delayed or failed Due_Worker run never changes what a User may read or write.

### Requirement 22: Annual Record (Seeded Concept)

**User Story:** As a visitor, I want to see the Annual Record concept, so that I understand the long-term archive vision.

#### Acceptance Criteria

1. THE Backend SHALL include an `annual_records` table that associates exactly one calendar year (a four-digit integer) with exactly one platform-owned Capsule, SHALL support any number of calendar years, and SHALL reject a second record for the same year.
2. WHEN a visitor requests the Annual_Record page for a calendar year given in the page route, THE ThenTide_App SHALL display the Annual_Record for that year, showing the year, the Annual_Record title, and a list of its public opted-in Contributions.
3. THE Backend SHALL seed at least 1 platform-owned Annual_Record for at least 1 calendar year, each seeded Annual_Record containing at least 3 eligible Contributions with Public_Consent, and SHALL seed those records as part of the Showcase_Demo.
4. THE Backend SHALL include in the Annual_Record only Contributions that belong to a Capsule with visibility Public on opening, that have Public_Consent, and whose Capsule Opening_Timestamp is at or before Server_Time.
5. IF a Contribution lacks Public_Consent, THEN THE Backend SHALL exclude it from the Annual_Record.
6. THE Backend SHALL NOT include any Private or Group-private Capsule content in the Annual_Record automatically.
7. IF a visitor or User who is not an Admin attempts to add a Contribution to the Annual_Record, THEN THE Backend SHALL reject the operation and leave the Annual_Record unchanged.
8. THE ThenTide_App SHALL display a "demo data" label on the page of every seeded Annual_Record year, visible without scrolling at 360 px and 390 px viewport widths.
9. IF the Annual_Record for the requested year does not exist or contains 0 eligible Contributions, THEN THE ThenTide_App SHALL display an empty-state message indicating that no public records are available for that year and SHALL NOT display private content.
10. THE Backend SHALL seed the Annual_Record as a concept demonstration, and automated yearly collection, sealing, and opening of Annual_Records are outside the P0 contract.
11. IF the year in the Annual_Record page route is not a four-digit integer, THEN THE ThenTide_App SHALL display the empty-state message of criterion 9 and SHALL send no query for an Annual_Record.

### Requirement 23: Required Test Coverage

**User Story:** As the project owner, I want automated tests for every critical rule, so that security and integrity claims are verified.

#### Acceptance Criteria

1. THE project SHALL include an automated test that, for a Group_Capsule with an Invitation in status INVITED, verifies the Invitee is denied read access to the Group-private Capsule content and is denied the ability to submit an Early_Open_Vote.
2. THE project SHALL include an automated test that verifies an Accepted_Member on the frozen Member_Roster with zero Contributions can submit an Early_Open_Vote and that the vote is recorded.
3. THE project SHALL include an automated test that verifies a User who is not on the frozen Member_Roster is rejected when submitting an Early_Open_Vote, including a User who accepted an Invitation after the Group_Capsule sealed or whose Invitation remained INVITED at sealing.
4. THE project SHALL include an automated test that verifies a second Early_Open_Vote by the same Accepted_Member on the same Early_Open_Request is rejected and that the stored vote count for that member remains 1.
5. THE project SHALL include an automated test that, for a Group_Capsule with at least 3 Accepted_Members where one member votes Reject after the others voted Accept, verifies the Early_Open_Request status becomes REJECTED immediately and `opens_at` equals its value before the request.
6. THE project SHALL include an automated test that, for a Group_Capsule with at least 3 Accepted_Members, verifies that when all members vote Accept before expiry the Early_Open_Request status becomes APPROVED and `opens_at` equals the proposed date.
7. THE project SHALL include an automated test that verifies an Early_Open_Request with fewer than all Accepted_Members voting Accept at its expiry becomes EXPIRED and `opens_at` equals its value before the request.
8. THE project SHALL include an automated test that verifies the owner or an Accepted_Member can read the Contributions of a SEALED Capsule whose Opening_Timestamp is at or before Server_Time while the persisted status is still SEALED (Due_Worker not run), and that no User, including the Contribution's author and the owner, can read Contribution payloads when the Opening_Timestamp is later than Server_Time.
9. THE project SHALL include an automated test that verifies a newly created Personal_Capsule has visibility Private without the client supplying a visibility value.
10. THE project SHALL include an automated test that verifies, for an opened public Group_Capsule, Contributions with `publish_publicly` equal to false are absent from Public_Output and Contributions with `publish_publicly` equal to true are present, and that an opened Personal_Capsule with visibility Private is absent from Public_Output.
11. THE project SHALL include automated tests that verify a Prediction add is rejected at Server_Time equal to `prediction_cutoff_at` and after it, that edit and delete of an existing Prediction are rejected after `prediction_cutoff_at`, and that add succeeds before `prediction_cutoff_at`.
12. THE project SHALL include an automated test that verifies a Live_Experience is accepted at `starts_at`, at `ends_at`, and between them, is rejected before `starts_at` and after `ends_at`, and that its creation timestamp is the Backend-assigned value and differs from any Prediction timestamp.
13. THE project SHALL include an automated test that verifies an AI_Context_Snapshot is stored in a record separate from the original Contribution, that the original Contribution payload is byte-identical before and after snapshot creation, and that the snapshot contains non-empty citation URLs, citation titles, retrieval timestamps, provider, model, and prompt version.
14. THE project SHALL include an automated test that verifies fast-forward and reset are rejected when they target a Capsule or Event not flagged DEMO, a Showcase_Demo record, or a record of another Demo_Sandbox, and that the timestamps of all non-DEMO Capsules and Events are unchanged after fast-forward and reset are executed on the caller's own Demo_Sandbox.
15. THE project SHALL include an automated viewport test that verifies the Timeline screen has no horizontal page overflow (document scroll width not greater than viewport width) at 360 px and 390 px widths.
16. THE project SHALL include RLS policy tests using at least 2 authorized Users and 1 unauthorized User, and for each of Capsule, Contribution, Invitation, Notification, and media Storage objects, SHALL verify that the authorized Users can read and the unauthorized User is denied read and write, in addition to the authorization matrix tests of criterion 23. These tests need a database and are DEFERRED under criterion 50 until the owner approves an isolated test strategy.
17. THE project SHALL include a property-based test running at least 100 generated cases that verifies, FOR ALL valid sets of 2 to 20 Accepted_Members and all Accept or Reject or missing vote assignments, the Early_Open_Request resolves to APPROVED if and only if every Accepted_Member voted Accept before expiry.
18. THE project SHALL include a property-based test running at least 100 generated cases that verifies, FOR ALL supported opening horizons (30 days, 6 months, 1 year, 3 years, 5 years) and generated `sealed_at` timestamps, the computed Opening_Timestamp is later than `sealed_at` and equals `sealed_at` plus the horizon under the date arithmetic of Requirement 25.
19. THE project SHALL include a round-trip property test running at least 100 generated cases that verifies parsing the serialized form of a valid Contract_Version produces an object equal to the original, and that serializing the parsed result produces a representation equal to the first serialization.
20. WHEN a project milestone is completed, THE project SHALL run lint, typecheck, the automated tests in this requirement, and the production build (`next build`), and SHALL report each as passed or failed, except that database tests SHALL be reported as DEFERRED under criterion 50.
21. IF any of lint, typecheck, an automated test, or the production build (`next build`) fails at a milestone, THEN THE project SHALL report the milestone as not complete and SHALL list each failing check.
22. THE project SHALL include automated Event_Follow tests that verify: following an already-followed Event leaves exactly one Event_Follow row; unfollowing a not-followed Event succeeds with no change; the unique (user_id, event_id) constraint rejects a duplicate insert; an Event_Follow grants no read access to any Capsule, Contribution, or AI_Context_Snapshot; an Event-activity Notification is created only for Followers; the author of the triggering Event_Record receives no Notification; after unfollowing, no new Event-activity Notification is created for that Event; and no second Event-activity Notification is created while an unread one exists for the same Follower and Event.
23. THE project SHALL include authorization matrix tests that, for each table exposed through the Supabase client and for media Storage objects, verify the read and write outcomes defined in Requirement 27 for each of these actors: Personal_Capsule owner, Accepted_Member, Accepted_Member with zero Contributions, Invitee, Non_Member, Anonymous_Visitor, and Admin.
24. THE project SHALL include an automated test that verifies an AI_Context_Snapshot of a private or Group-private Contribution is absent from Event_Room views, public Profiles, other Users' Timelines, Explore, and Notification payloads.
25. THE project SHALL include automated metadata-fetch tests that verify no connection is made and the metadata status is metadata-unavailable for: a loopback address; a private IPv4 address; an IPv6 unique-local address; an IPv6 link-local address; an IPv4-mapped IPv6 form of a private address; a redirect to a private address; a fourth redirect; a response body larger than 2 MB; a non-HTML content type; a response exceeding 10 seconds; and a URL with embedded credentials (rejected at submission).
26. THE project SHALL include automated AI_Processing_Consent tests that verify, using a recording test double of the provider adapter, that no part of a Contribution with AI_Processing_Consent false is passed to the adapter, and that capsule-level synthesis input excludes every non-consented Contribution.
27. THE project SHALL include an automated test that verifies a citation returned by the AI_Service that is not in the Retrieved_Source_Set is dropped or marked "unsourced" before storage.
28. THE project SHALL include automated concurrency tests that verify: simultaneous final Accept votes produce exactly one APPROVED status and exactly one Opening_Timestamp update; a simultaneous Reject and final Accept produce exactly one terminal status and change the Opening_Timestamp only if that status is APPROVED; duplicate concurrent votes by one Accepted_Member store exactly one vote; and a vote submitted after expiry is rejected.
29. THE project SHALL include an automated test that verifies a Group_Capsule with fewer than 2 Accepted_Members at its Sealing_Deadline becomes CANCELLED and its Contributions remain unchanged and readable by their authors.
30. THE project SHALL include an automated test that verifies every manual seal request on a Group_Capsule is rejected, including a request by the Group_Creator before any Invitation is accepted.
31. THE project SHALL include an automated test that verifies a Contribution submitted to a Capsule at or after its Sealing_Deadline is rejected before the Due_Worker has persisted the SEALED status, and that the persisted `sealed_at` equals the Sealing_Deadline.
32. THE project SHALL include a property-based test running at least 100 generated cases that verifies the date arithmetic of Requirement 25, including generated `sealed_at` values on the 29th, 30th, and 31st day of a month and on 29 February, the month-end clamping rule, Gregorian leap-year rules, preserved UTC time-of-day, and that 30 days equals exactly 720 hours.
33. THE project SHALL include an automated test that verifies a request to create an Event_Record of kind Prediction at or after `prediction_cutoff_at` is rejected, and that no request can change the kind of an existing Event_Record.
34. THE project SHALL include an automated test that verifies an Accepted_Member on the frozen Member_Roster can create an Early_Open_Request for a Group_Capsule after its Sealing_Deadline and before the Due_Worker has persisted the SEALED status.
35. THE project SHALL include an automated test that verifies a FILLING Group_Capsule with fewer than 2 Accepted_Members, after its Sealing_Deadline and before the Due_Worker has run, has Effective_Status CANCELLED and rejects Contribution, Invitation, Invitation acceptance, and Contract_Version acceptance requests with the stored data unchanged.
36. THE project SHALL include an automated test that verifies every create, update, delete, fast-forward, and reset request on a Showcase_Demo record is rejected and leaves the Showcase_Demo unchanged for each of these actors: Anonymous_Visitor, User, Demo_Operator, Demo_Session_Identity that is not a User, and Admin through the client API.
37. THE project SHALL include an automated test that, with two concurrently active Demo_Sandboxes owned by different Demo_Session_Identities, verifies that Contributions, simulated member actions, fast-forward, and reset in one Demo_Sandbox leave every record and the Demo_Clock of the other Demo_Sandbox unchanged, and that neither Demo_Operator can read any record of the other Demo_Sandbox.
38. THE project SHALL include an automated test that verifies fast-forward and reset change only the Demo_Clock and records of the caller's own Demo_Sandbox.
39. THE project SHALL include an automated test that verifies a Demo_Sandbox is denied all access at 24 hours after creation before the Due_Worker runs, and that the Due_Worker run deletes only the records carrying that Demo_Sandbox ID, leaving other Demo_Sandboxes, the Showcase_Demo, the Demo_Template, and non-DEMO records unchanged.
40. THE project SHALL include an automated test that verifies every demo operation (sandbox creation, fast-forward, reset, simulated member action, and sandbox expiry and deletion) leaves the timestamps, statuses, and Opening_Timestamps of all non-DEMO Capsules and Events unchanged.
41. THE project SHALL include an automated test that verifies Demo_Sandbox records are absent from Explore, public Profiles, the Annual_Record, Event_Room views of Events outside the Demo_Sandbox, other Users' Timelines and Notifications, and all Public_Output, and that Showcase_Demo records are the only records flagged DEMO present in Public_Output.
42. THE project SHALL include an automated test that verifies a second interactive demo start by the same Demo_Session_Identity returns the existing active Demo_Sandbox, and that a creation request is refused when 200 Demo_Sandboxes are active, including under concurrent creation requests.
43. THE project SHALL include an automated test that verifies a Demo_Session_Identity that is not a User is rejected when creating, updating, or deleting any record outside its own Demo_Sandbox.
44. THE project SHALL include automated tests that verify, for sealed Contributions: an Admin cannot read an unreported sealed Contribution or any other sealed Contribution of the same Capsule through any path; an Admin reading the exact reported sealed Contribution through the report-review function succeeds only with a review reason of 1 to 500 characters, an OPEN report on that exact Contribution, and the Admin role, and creates an audit log entry recording the Admin, Contribution, report, reason, and Server_Time; an Admin is denied after the report is RESOLVED or DISMISSED; an Admin cannot modify the Contribution, the Opening_Timestamp, the membership, or any Early_Open_Request or Early_Open_Vote; no Admin holds a SELECT privilege or RLS read policy on the Contribution payload table; and the owner, the Group_Creator, Contribution authors, and Accepted_Members remain denied sealed payloads.
45. THE project SHALL include automated tests that verify, using a recording test double of the provider adapter flagged `allows_private_content` false, that no Personal_Capsule content, Group_Capsule content, or private Reflection reaches the provider even when AI_Processing_Consent is true and the snapshot status is not_requested with the text "AI context not available for private content"; that public Event_Room material is sent; that the global and per-User daily request limits are enforced with content creation still succeeding and the snapshot unavailable; and that with AI disabled by configuration no AI_Job is queued and every non-AI function still works.
46. THE project SHALL include automated tests, run with the anon key (the service-role key bypasses CAPTCHA and the Auth_Service exempts session refresh), that verify a sign-up request, an email-and-password sign-in request, an anonymous demo sign-in request, and a verification-email resend request without a valid CAPTCHA token create no account and no session, and that the same requests with a valid token succeed. This matrix cannot run without a database environment, so it stays an outstanding gate (spike S2) that can only be satisfied by an owner-approved isolated test strategy (criterion 50) or an owner-approved hosted verification, and it SHALL NOT be reported as passed until it has run.
47. THE project SHALL include an automated test that verifies the Due_Worker deletes an expired anonymous Demo_Session_Identity Auth account together with its expired Demo_Sandbox, and does not delete a non-anonymous account or an anonymous account that holds data outside a Demo_Sandbox.
48. THE project SHALL include automated tests that verify the staging upload policy denies uploads after the Sealing_Deadline or sealing and denies uploads by Users who are not the owner or an Accepted_Member; that finalization rejects a file whose content MIME type is not allowed (including a mismatched declared type), a file over 3 MB, and an image whose longest side exceeds 2048 px, an image whose decoded pixel count exceeds 4,194,304, an image whose header dimensions differ from its decoded dimensions, a malformed or truncated file, a JPEG without a valid End-Of-Image marker, and an image with an EXIF orientation other than 1, and deletes the staged object in each case; that finalization removes EXIF, XMP, IPTC, ICC, and comment metadata and trailing data by structural sanitization without server-side re-encoding; that with `MEDIA_UPLOADS_ENABLED` false finalization returns `TT_MEDIA_UNAVAILABLE` and creates no media record; and that staging objects not finalized within 24 hours are deleted by the Due_Worker.
49. THE project SHALL include end-to-end tests that verify a browser refresh and direct navigation load the application for every approved route of Requirement 1 criterion 13, and that `/demo/session/[id]` is denied to every actor other than the owning Demo_Session_Identity.
50. THE project SHALL NOT run automated database tests against the development or production Supabase project, and SHALL NOT require local Supabase, local PostgreSQL, Docker, or Docker Desktop on the owner machine, in the development workflow, or in CI. Database integration tests (policy, RLS, security, concurrency, and sealed-content tests that need a database) SHALL remain DEFERRED until the owner approves an isolated test strategy; WHILE no approved strategy exists, THE project SHALL report such tests as DEFERRED (not run) and SHALL NOT report them as passed. Pure unit tests and static checks that need no database are unaffected.

### Requirement 24: Competition Deliverables

**User Story:** As the project owner, I want the repository to meet the Kiroween submission rules, so that the project is eligible.

#### Acceptance Criteria

1. THE repository SHALL contain the complete source code, all assets used by ThenTide_App, and a `README.md` with setup instructions covering prerequisites, dependency installation with pnpm, environment configuration from `.env.example`, running the app locally, running tests, and producing the production build (`next build`).
2. WHERE the project owner has confirmed the licence choice (MIT is proposed and not yet confirmed), THE repository SHALL contain the confirmed open-source licence file at the repository root.
3. IF the project owner has not confirmed the licence choice, THEN THE repository SHALL NOT contain a licence file, and THE README SHALL NOT state a licence.
4. THE repository SHALL keep the `.kiro` directory at the repository root and SHALL NOT list `.kiro` in `.gitignore`, so that the `.kiro/specs` and `.kiro/steering` directories are tracked in version control.
5. THE `README.md` SHALL document how Kiro was used, naming each spec, each steering file, and each hook that is actually present in `.kiro`, and SHALL NOT describe a hook that does not exist.
6. WHEN the project is submitted, THE project SHALL provide a deployed application URL that returns the landing page over HTTPS without authentication, and THE `README.md` SHALL give demo access instructions consistent with Requirement 20.
7. THE repository SHALL contain `.env.example` with placeholder values only, as defined in Requirement 1.
8. THE repository SHALL NOT contain committed `.env` or `.env.local` files, service-role keys, AI provider keys, or workflow secrets, and `.gitignore` SHALL list `.env` and `.env.local`.
9. WHERE the project owner selects a hosting provider, THE project SHALL record in the `README.md`, before the first public deployment, the provider name, the date on which its plan terms were checked, and a statement that the terms permit the intended public competition use.
10. IF the selected hosting provider's current plan terms do not permit the intended public competition use, THEN THE project SHALL NOT deploy to that provider.
11. THE repository SHALL keep SQL migrations in version control as the source of truth for the database schema.
12. WHEN the project owner has not approved a migration for a named development project, THE Backend tooling SHALL NOT apply that migration to any Supabase project.
13. IF a migration target is not the development project explicitly selected by the project owner, THEN THE Backend tooling SHALL NOT apply the migration and SHALL report the mismatch.

### Requirement 25: Parsing and Serialization of Contract and Dates

**User Story:** As a developer, I want contract and date handling to be verifiable, so that every member sees identical terms and dates.

#### Acceptance Criteria

1. WHEN a Contract_Version object is passed to the Capsule_Contract_Serializer, THE Capsule_Contract_Serializer SHALL produce a canonical stored representation containing the filling period, Sealing_Deadline, opening horizon, visibility, allowed contribution types, linked Event, early-opening rule, and version number. The same Contract_Version object SHALL always produce a byte-identical representation.
2. WHEN a stored Contract_Version is read, THE Capsule_Contract_Parser SHALL parse it into a Contract_Version object whose fields equal the fields that were serialized.
3. IF a stored Contract_Version is invalid, THEN THE Capsule_Contract_Parser SHALL return an error that identifies the first invalid or missing field by name and the reason it is invalid. THE Capsule_Contract_Parser SHALL NOT return a partial Contract_Version object, and the stored representation SHALL remain unmodified. A stored Contract_Version is invalid if it is not well-formed, lacks a required field, contains a field value outside the platform-provided options (filling period 7 or 30 days; opening horizon 30 days, 6 months, 1 year, 3 years, or 5 years; visibility Group-private or Public on opening), or contains a timestamp that is not a valid UTC timestamp.
4. WHEN a Contract_Version object is passed to the Capsule_Contract_Printer, THE Capsule_Contract_Printer SHALL produce human-readable contract text that states every field listed in criterion 1, the opening date rule, the statement that early opening requires unanimous approval from every Accepted_Member, the member rights, the immutability of the Capsule after sealing, the publication consent rule, the AI_Processing_Consent rule, and the minimum of 2 Accepted_Members at the Sealing_Deadline.
5. FOR ALL valid Contract_Version objects, serializing then parsing then serializing SHALL produce a representation identical to the first serialization.
6. WHEN the ThenTide_App displays a stored UTC timestamp, THE ThenTide_App SHALL display it in the User's local timezone and SHALL include the timezone abbreviation or UTC offset next to the displayed time.
7. WHEN the ThenTide_App displays the starts_at, ends_at, or prediction_cutoff_at of an Event, THE ThenTide_App SHALL display the time in the User's local timezone together with the timezone abbreviation or UTC offset, and SHALL mark the time as timezone-sensitive.
8. IF the ThenTide_App cannot determine the User's local timezone, THEN THE ThenTide_App SHALL display the timestamp in UTC and SHALL label it as UTC.
9. WHEN the Backend adds the 30 days horizon to a timestamp, THE Backend SHALL add exactly 720 hours.
10. WHEN the Backend adds the 6 months, 1 year, 3 years, or 5 years horizon to a timestamp, THE Backend SHALL add the corresponding number of calendar months or years in UTC and SHALL keep the UTC time-of-day unchanged.
11. IF the day-of-month of the source timestamp does not exist in the target month, THEN THE Backend SHALL use the last day of the target month (for example, 31 January plus 1 month gives 28 or 29 February, 31 August plus 6 months gives 28 or 29 February, and 29 February plus 1 year gives 28 February).
12. THE Backend SHALL determine leap years by the Gregorian calendar rules: a year divisible by 4 is a leap year, except a year divisible by 100, which is a leap year only when also divisible by 400.
13. THE Backend SHALL perform the date arithmetic of criteria 9 to 12 in one shared server-side calculation, so that every Accepted_Member of a Capsule receives the same UTC instant for the Sealing_Deadline and the Opening_Timestamp.
14. WHEN different Accepted_Members view the same Sealing_Deadline or Opening_Timestamp, THE ThenTide_App SHALL render the same UTC instant in each viewer's local timezone with its UTC offset.

### Requirement 26: Event Following

**User Story:** As a User, I want to follow canonical Events, so that Home shows the Event_Rooms I care about and I learn when others add new perspectives.

#### Acceptance Criteria

1. WHEN an authenticated User selects Follow on a canonical Event, THE Backend SHALL create an Event_Follow for that User and Event in the `event_follows` table.
2. WHEN an authenticated User selects Unfollow on a followed Event, THE Backend SHALL delete that User's Event_Follow for the Event.
3. THE Backend SHALL enforce a unique constraint on `(user_id, event_id)` in the `event_follows` table.
4. IF a User follows an Event that the User already follows, THEN THE Backend SHALL return success, keep exactly one Event_Follow row for that User and Event, and change no other data.
5. IF a User unfollows an Event that the User does not follow, THEN THE Backend SHALL return success and change no data.
6. IF an Anonymous_Visitor attempts to follow an Event, THEN THE Backend SHALL reject the request and create no Event_Follow, and THE ThenTide_App SHALL display a prompt to sign in.
7. THE Backend SHALL grant no read or write access to any Capsule, Contribution, AI_Context_Snapshot, or other private content on the basis of an Event_Follow.
8. THE Backend SHALL allow only the owning User and server-side functions to read or delete an Event_Follow, and IF any other User requests to read or delete it, THEN THE Backend SHALL reject the request and leave the Event_Follow unchanged.
9. THE ThenTide_App SHALL display no follower count for any Event, User, or Capsule.
10. WHEN a User opens an Event_Room, THE ThenTide_App SHALL display the User's follow state with the text "Follow" or "Following".
11. THE Backend SHALL use each User's Event_Follows to populate the followed Event_Rooms section of the Archive_Pulse as defined in Requirement 15.
12. WHEN a User creates a public Event_Record (Prediction, Live_Experience, or Event_Reflection) in an Event, THE Notification_Service SHALL create one Event-activity Notification for each Follower of that Event other than the author, subject to criteria 13 to 15.
13. IF a Follower already has an unread Event-activity Notification for the same Event, THEN THE Notification_Service SHALL create no additional Event-activity Notification for that Follower and Event.
14. THE Notification_Service SHALL create no Event-activity Notification for the author of the triggering Event_Record.
15. WHEN an Event_Post or a reply is created, THE Notification_Service SHALL create no Event-activity Notification for Followers.
16. WHEN a User unfollows an Event, THE Notification_Service SHALL create no further Event-activity Notifications for that User and Event, and THE Backend SHALL retain the Event-activity Notifications already created for that User.

### Requirement 27: Authorization Model and Row Level Security

**User Story:** As a User, I want every read and write checked on the server against my role and the record's state, so that private content stays private regardless of what the client sends.

#### Acceptance Criteria

1. THE Backend SHALL enable RLS on every table exposed through the Supabase client.
2. THE Backend SHALL grant the `anon` and `authenticated` database roles only the table privileges required by the criteria of this requirement and SHALL grant no privilege on a table that has no client-facing criterion.
3. THE Backend SHALL derive the acting User solely from `auth.uid()`.
4. THE Backend SHALL set owner IDs, author IDs, member IDs, Admin roles, opened or approved status, server timestamps, DEMO flags, Demo_Sandbox IDs, Demo_Sandbox owners, and permission flags on the server and SHALL disregard client-supplied values for those fields as authorization inputs.
5. THE Backend SHALL perform every change to a lifecycle column (Capsule status, `sealed_at`, `opens_at`, Sealing_Deadline, Member_Roster membership, Invitation status, Early_Open_Request status, vote resolution, server-assigned timestamps, Admin role, DEMO flag, Demo_Sandbox ID, and Demo_Clock) only through security-definer functions or Edge Functions.
6. IF a client request attempts a direct INSERT, UPDATE, or DELETE on a lifecycle column listed in criterion 5, THEN THE Backend SHALL reject the request and leave the stored data unchanged.
7. WHEN a sensitive operation (seal, cancel, Invitation acceptance, Contract_Version acceptance, Early_Open_Request creation, Early_Open_Vote, opening, consent change, moderation action, Demo_Sandbox creation, fast-forward, reset, or simulated member action) is executed, THE Backend SHALL execute the operation in one database transaction and validate the actor's role, the record state, the Contract_Version, and all dates against Server_Time, or against the Demo_Sandbox's Demo_Clock for records in a Demo_Sandbox.
8. IF any validation of criterion 7 fails, THEN THE Backend SHALL reject the operation with an error indication and leave all stored data unchanged.
9. IF a client request violates a read or write rule of this requirement, THEN THE Backend SHALL reject the request through RLS policies or server-side functions, regardless of whether the ThenTide_App UI offered the action.
10. THE Backend SHALL allow every actor, including Anonymous_Visitors, to read Event metadata, Event categories, and the public Profile fields handle, display name, avatar, and bio.
11. IF a User who is not an Admin attempts to create, update, or delete an Event, THEN THE Backend SHALL reject the request and leave the Events unchanged.
12. IF a User attempts to update a Profile other than the User's own, THEN THE Backend SHALL reject the request and leave the Profile unchanged.
13. THE Backend SHALL allow every actor, including Anonymous_Visitors, to read Event_Records, Event_Posts, and the Source_Cards attached to them that are not quarantined or restricted.
14. IF an Anonymous_Visitor attempts to create an Event_Record, an Event_Post, an Event_Follow, or a report, THEN THE Backend SHALL reject the request and create no record.
15. WHEN a User opens an Event_Room composer before that User's first Event_Room submission, THE ThenTide_App SHALL display a notice that Event_Room entries are public, that they may be processed by the AI_Service, and that a private perspective belongs in a Capsule, and SHALL enable submission only after the User acknowledges the notice.
16. WHILE an Event_Room composer is displayed, THE ThenTide_App SHALL display adjacent to the composer a short text stating that Event_Room entries are public and may be processed by the AI_Service.
17. WHILE a Capsule's Effective_Status is DRAFT or FILLING, THE Backend SHALL allow only the owner of a Personal_Capsule, or the Accepted_Members of a Group_Capsule, to read its Contributions.
18. WHILE a Capsule's Effective_Status is SEALED, THE Backend SHALL deny every actor, including the owner, the Group_Creator, Accepted_Members, and Contribution authors, read access to Contribution payloads and their media until the authorized Opening_Timestamp, and SHALL grant Admins no ordinary or general read access to them. The only exception is the Admin report-review function of criterion 43.
19. WHILE a Capsule's Effective_Status is SEALED, THE Backend SHALL allow the owner or Accepted_Members to read the Capsule metadata, the Capsule_Contract, the Member_Roster, the Capsule dates and the countdown data derived from them, Contribution metadata limited to content type, author, and `created_at`, and the status of every Early_Open_Request and Early_Open_Vote of that Capsule.
20. WHILE a Capsule's Effective_Status is OPENED, THE Backend SHALL allow the owner or Accepted_Members to read all Contributions of that Capsule and SHALL allow other actors to read only the Public_Output permitted by Requirement 14.
21. WHILE an Invitation has status INVITED, THE Backend SHALL allow the Invitee to read only the Invitation, the inviter's public Profile fields, the Capsule title, the in-force Capsule_Contract, and the count of Accepted_Members, and SHALL deny the Invitee read access to Contributions, Contribution metadata, and Member_Roster identities.
22. IF a Non_Member or an Anonymous_Visitor requests a Capsule or Contribution that is not in Public_Output, THEN THE Backend SHALL deny the request and return no Capsule content.
23. THE Backend SHALL keep a Contribution private when the Contribution references a public Event, applying only the Capsule visibility and Public_Consent rules of Requirement 14.
24. THE Backend SHALL apply to each Source_Card the read rules of its parent: the Event_Record rules of criterion 13 for a Source_Card in an Event_Room, and the Capsule rules of criteria 17 to 22 for a Source_Card in a Contribution.
25. THE Backend SHALL allow an actor to read an AI_Context_Snapshot or Then_vs_Now_Presentation content only when that actor can read its target record.
26. THE Backend SHALL exclude AI_Context_Snapshots and Then_vs_Now_Presentation content from Event_Room views, public Profiles, Timelines, Explore, search results, and Notification payloads for every viewer outside the target record's audience.
27. THE Backend SHALL store media in private Storage buckets, SHALL apply to each media object the read rules of its parent record, and SHALL issue signed URLs that expire within 300 seconds only after a server-side authorization check.
28. THE Backend SHALL allow only the recipient to read a Notification, as defined in Requirement 16.
29. THE Backend SHALL allow only the owning User to read an Event_Follow, as defined in Requirement 26.
30. THE Backend SHALL allow a reporter to read the reports that reporter submitted and SHALL allow an Admin to read all reports.
31. IF a User who is neither the reporter nor an Admin requests a report, THEN THE Backend SHALL deny the request and return no report data.
32. THE Backend SHALL allow only Admins to read `moderation_actions` and `audit_log` entries and SHALL write those entries only from security-definer functions or Edge Functions.
33. IF a client request attempts to insert, update, or delete a `moderation_actions` or `audit_log` entry, THEN THE Backend SHALL reject the request and leave the entries unchanged.
34. THE Backend SHALL assign the Admin role only through a database-side administrative operation outside the client API.
35. IF a client request attempts to set or change an Admin role, THEN THE Backend SHALL reject the request and leave all roles unchanged.
36. THE Backend SHALL allow an Admin to read the review queue and the targets of reports, except that a target that is a sealed Contribution is readable only through the function of criterion 43.
37. IF an Admin requests private or Group-private Capsule content that is not the target of a report, or requests sealed Contribution content by any path other than the function of criterion 43, THEN THE Backend SHALL deny the request in the same way as for a Non_Member.
38. IF an Admin attempts to change an Opening_Timestamp, an Early_Open_Vote, an Early_Open_Request status, or a Member_Roster, THEN THE Backend SHALL reject the request and leave the stored data unchanged.
39. THE Backend SHALL grant the Group_Creator the rights of an Accepted_Member plus only these additional rights: inviting Users, proposing a Contract_Version, and cancelling the Group_Capsule while it is DRAFT or FILLING and Server_Time is earlier than the Sealing_Deadline.
40. THE Backend SHALL allow an Event_Contributor to edit or delete only that Event_Contributor's own Event_Posts and, before `prediction_cutoff_at`, that Event_Contributor's own Predictions.
41. IF a User attempts to edit or delete an Event_Record or Event_Post authored by another User, THEN THE Backend SHALL reject the request and leave the record unchanged, except for Admin restriction or quarantine under Requirement 19.
42. THE ThenTide_App SHALL offer no private posting mode in Event_Rooms in the MVP, and the disclosure of criterion 15 SHALL direct Users to Personal_Capsules or Group_Capsules for private experiences.
43. WHEN an Admin requests inspection of one sealed Contribution through the dedicated server-side report-review function, THE Backend SHALL (a) verify the Admin role, (b) verify that an OPEN report references that exact Contribution, (c) require a review reason of 1 to 500 characters, (d) write an audit log entry for every access recording the Admin, the Contribution, the report, the reason, and the Server_Time timestamp, (e) return only that Contribution and no other Contribution and no other Capsule data, and (f) leave unchanged the original content, the Opening_Timestamp, the membership, and every Early_Open_Request and Early_Open_Vote.
44. IF the Admin role, the OPEN report on the exact Contribution, or the review reason is missing or invalid, including when the report is RESOLVED or DISMISSED, THEN THE Backend SHALL reject the request, return no content, and leave all stored data unchanged.
45. THE Backend SHALL grant Admins no general SELECT privilege and no RLS read policy on the table that stores Contribution payloads, so that the function of criterion 43 is the only Admin read path to sealed Contribution payloads and their media.

### Requirement 28: AI Processing Consent

**User Story:** As a contributor, I want to decide whether my capsule content is sent to an AI provider, so that private words are analysed only with my permission.

#### Acceptance Criteria

1. THE Backend SHALL store an AI_Processing_Consent value for every Capsule Contribution, set to false when the Contribution is created.
2. WHILE a Contribution is editable under Requirement 4, THE Backend SHALL allow its author to set AI_Processing_Consent to true or false.
3. IF a User other than the Contribution's author, including the Group_Creator or an Admin, attempts to set AI_Processing_Consent, THEN THE Backend SHALL reject the request and leave the value unchanged.
4. IF an AI_Processing_Consent change is requested after the Contribution is no longer editable under Requirement 4, THEN THE Backend SHALL reject the request and leave the value unchanged.
5. WHILE a Contribution has AI_Processing_Consent set to false, or the configured AI provider has `allows_private_content` set to false, THE Backend SHALL send no part of the Contribution (text, source URL, media, or metadata) to the AI provider and SHALL set the Contribution's AI_Context_Snapshot status to not_requested, which THE ThenTide_App SHALL display as "AI context not available for private content" when the provider does not allow private content and as "AI context not requested" otherwise.
6. WHEN the Backend builds capsule-level Then_vs_Now_Presentation content, THE Backend SHALL include only Contributions whose AI_Processing_Consent is true and only where the configured AI provider has `allows_private_content` set to true, and SHALL otherwise build no AI-generated capsule-level content.
7. WHEN a Contribution is added and the configured AI provider has `allows_private_content` set to true, THE ThenTide_App SHALL display the AI_Processing_Consent control unselected, with text stating that selecting the control sends the Contribution to an external AI provider. WHEN a Contribution is added and the provider has `allows_private_content` set to false, THE ThenTide_App SHALL display the text "AI context not available for private content" instead of an active consent control.
8. THE Backend SHALL store AI_Processing_Consent independently of `publish_publicly`, so that changing one value leaves the other unchanged.
9. THE Backend SHALL process public Event_Records and Source_Cards in Event_Rooms through the AI_Service under the public notice of Requirement 27 without a per-record AI_Processing_Consent value, subject to criterion 11.
10. THE Capsule_Contract of a Group_Capsule SHALL state that each contributor controls AI_Processing_Consent only for that contributor's own Contributions, and that no Group_Capsule content is sent to a provider that does not allow private content.
11. WHILE the configured AI provider is flagged as a free-tier, non-private provider (`allows_private_content` false, the default), THE Backend SHALL send to the provider only (a) public Event_Room material, meaning Event_Records and Source_Cards in Event_Rooms, and (b) seeded Showcase_Demo and Demo_Template demonstration content when generated by the project owner during seeding, in each case only where AI processing is permitted, and SHALL NOT send Personal_Capsule content, Group_Capsule content, or private Reflections, regardless of AI_Processing_Consent.
12. THE Backend SHALL store the `allows_private_content` flag in the provider configuration, SHALL set it to false for the initial Google Gemini free-tier provider, and SHALL retain AI_Processing_Consent so that a future privacy-preserving provider with the flag set to true can process consented Contributions under criteria 5 and 6.
13. THE ThenTide_App SHALL state in the Capsule creation flow and in the privacy settings that the free-tier AI provider may use submitted content to improve its products and allow human review, and that Capsule content is therefore not sent to it.
