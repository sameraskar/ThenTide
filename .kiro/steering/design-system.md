# ThenTide: design system steering

Source: requirements.md Requirement 18. Tokens live in one module (`src/theme/tokens.ts`); no hard-coded color, font or radius elsewhere.

Implementation: `src/theme/tokens.ts` is the single source of truth; generated CSS custom properties (`src/theme/tokens.css`) are consumed by Tailwind CSS 4 `@theme`. Dark theme via `data-theme="dark"`. Focus rings via `:focus-visible`. Respect `prefers-reduced-motion`. Safe areas via `env(safe-area-inset-*)`.

## Light tokens
| Token | Value |
|---|---|
| background | `#F3F0E8` |
| surface | `#FFFEFB` |
| muted surface | `#EAE6DC` |
| ink | `#26302F` |
| secondary text | `#6D746F` |
| teal | `#55796E` |
| accessible teal text | `#405F56` |
| ember | `#B96D52` |
| accessible ember | `#9F533D` |
| brass | `#B5965D` |
| border | `#DCD7CB` |
| success | `#55796E` |
| warning | `#A56E37` |
| danger | `#A84E43` |

## Dark tokens
| Token | Value |
|---|---|
| background | `#172629` |
| surface | `#203538` |
| raised surface | `#263F42` |
| text | `#F3F0E8` |
| secondary text | `#C5C9BF` |
| sage | `#638A81` |
| accessible sage text | `#91B2A7` |
| coral | `#C97962` |
| stone | `#B7BAA7` |
| brass | `#B7A47B` |
| border | `#3A5050` |

Accessible teal/ember/sage text needs at least 4.5:1 on its background or surface. Do not put accessible ember on muted surface (4.46:1).
Forbidden pairings (hex tokens locked; enforced by `src/theme/contrast.test.ts` and `pnpm check:tokens`): secondary text only on surface (light 4.21:1 on background, 3.85:1 on muted), "now" text (ember/coral) only on page background (dark coral 3.93:1 on surface, 3.42:1 on raised).

## Typography
- Newsreader: display headings. Source Sans 3: UI and body. IBM Plex Mono: dates and metadata.
- Local font assets with licence files in the repo. Fallbacks: Georgia/serif, system sans-serif, system monospace.
- Body text at least 16 px; gutters 16 to 20 px at 0 to 599 px.

## Shape and effects
- Card radius 10 to 14 px, 1 px borders, shadows blur at most 12 px and opacity at most 0.12.
- One line-icon family, one stroke width.
- Forbidden: generic SaaS kits, glassmorphism, random gradients, 3D blobs, vanity metric dashboards.

## Layout and accessibility
- Breakpoints: sm 0 to 599, md 600 to 1023, lg 1024+.
- Below 1024 px: bottom nav Home, Timeline, Explore, Groups, Create (in order). At 1024 px and up: sidebar with the same items.
- No horizontal scroll at 360 and 390 px. Targets at least 44 x 44 px. Everything reachable without hover.
- Every status has a text label or icon besides color. Visible focus indicator at least 3:1 contrast.
- Animation only: timeline node draw-in, seal closure, bridge completion, opening unfold; 150 to 600 ms; none under reduced motion.
- Then_vs_Now_Presentation uses dark theme when preference is system or dark; light when preference is light. Theme change applies within 300 ms.
