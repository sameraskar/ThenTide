# ThenTide: product steering

Documentation only. Authority order: approved `requirements.md` > `design.md` > `THENTIDE_PRODUCT_SPEC.md`.

## Identity
- Name: ThenTide. Tagline: "What we thought. What happened. What remains."
- A time-based social archive. It preserves what people experienced, thought, believed, expected and felt at a moment, then connects those records to later evidence, other perspectives and present-day reflection.
- Competition MVP (Kiroween 2026). Deadline: 4 December 2026.

## Core loop
1. Create a Capsule (Personal or Group) with a contract and a fixed Opening_Timestamp.
2. Contribute while it is FILLING. Contents are sealed and unreadable by everyone, including owner, Admins and server workers, until opening.
3. The capsule opens. Show the Then_vs_Now_Presentation: original records beside later evidence and reflections.
4. Surface results on Timeline, Explore (public output only), Event Rooms and the Annual_Record.

## Scope boundaries
- Web MVP first (Next.js); native Expo client postponed until after the hackathon. Native store apps are outside P0.
- Event Rooms are public, with a first-contribution disclosure and no private posting.
- Demo = one read-only Showcase_Demo plus a per-session isolated Demo_Sandbox (anonymous sign-in).
- AI never sees capsule content. Only public Event_Room records, Source_Cards and owner-seeded demo content.
- No LICENSE file until the owner confirms the licence. No deployment or hosted-project changes without owner approval.
- No vanity metrics, generic SaaS kits, glassmorphism, gradients or 3D blobs.
