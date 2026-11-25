# Fonts

Local static TTFs (Req 18.7). All three families are under the SIL Open Font License 1.1; each family folder holds its `OFL.txt`. No font packages or font CDNs are used.

Loaded in place by `src/theme/fonts.ts` with `next/font/local` (`display: "swap"`). At build time Next.js copies the files into `.next/static/media` and serves them from the app origin (self-hosted), so no third-party font request is made. Only the weights listed below exist; `src/theme/typography.ts` (`fontWeights`) limits the type roles to them. The CSS variables set by next/font are `--font-newsreader`, `--font-source-sans` and `--font-plex-mono`; Tailwind's `font-display`, `font-sans` and `font-mono` reach them through `src/theme/tokens.css` (`--tt-font-*`) and `app/globals.css`.

Header bytes were checked: every TTF starts with `00 01 00 00` (TrueType).

## Sources and checksums (SHA-256)

### Newsreader (display headings)

Source: https://github.com/productiontype/Newsreader at commit `cfcb4f7af0e52c25e8df2a2431814c8e5fe2e155`, path `fonts/static/ttf/`.
Licence file: `OFL.txt` from the same commit (same text as google/fonts `ofl/newsreader/OFL.txt`).

The `google/fonts` copy is variable only (`Newsreader[opsz,wght].ttf`). The foundry repo ships static instances per optical size, so the 72pt (display) optical size is used for headings. No italic is used.

| File | Bytes | SHA-256 |
|---|---|---|
| `Newsreader/Newsreader72pt-Regular.ttf` | 118728 | `fda3ed5d7dc98387a94eed6a9f1384c9d5929ff1ad6d4851e223ffe119fe95c0` |
| `Newsreader/Newsreader72pt-SemiBold.ttf` | 134540 | `5b751eeb9894eea0364ada1675ae1b48b544bd98617a349ca0cd134f0f746f1b` |
| `Newsreader/OFL.txt` | 4394 | `fdfad38143ec470553cae82a1e45320bdd1b9ec70415d37bd0171051d8a4ded8` |

### Source Sans 3 (UI and body)

Font source: https://github.com/adobe-fonts/source-sans at commit `87b37a2daaed80fcb8e8ccb0085c4d72ddade12e` (branch `release`, release tag 3.052R), path `TTF/`.
Licence file: https://github.com/google/fonts/blob/7af0d90b4d532ffa4b041937b560c6df4e7b1e95/ofl/sourcesans3/OFL.txt (google/fonts has the variable font only; the Adobe repo provides static TTFs).

| File | Bytes | SHA-256 |
|---|---|---|
| `SourceSans3/SourceSans3-Regular.ttf` | 431196 | `4644c81b86ec9caaa76b634889968ed3c4f4f52f054855933acc7c2b21e53b0f` |
| `SourceSans3/SourceSans3-Semibold.ttf` | 425904 | `a3f4f8dcf343a8f24dc61951de93f3ba1558b15cd250ba24af8a40e957081b7d` |
| `SourceSans3/SourceSans3-Bold.ttf` | 428176 | `9214b9d95e4231c609802815c2646c98174e2102d0d37f88978a7f8e71006e6a` |
| `SourceSans3/OFL.txt` | 4579 | `09746787287a289323b0ec3cff4d1a4a801331b82b7207c1e186f5d26619a392` |

### IBM Plex Mono (dates and metadata)

Source: https://github.com/google/fonts at commit `7af0d90b4d532ffa4b041937b560c6df4e7b1e95`, path `ofl/ibmplexmono/` (static TTFs).

| File | Bytes | SHA-256 |
|---|---|---|
| `IBMPlexMono/IBMPlexMono-Regular.ttf` | 135580 | `6a3412f058c7d8dfd9170c41e85ade48e5156ecb89356110ca57a0a27734af46` |
| `IBMPlexMono/IBMPlexMono-Medium.ttf` | 136704 | `a9b4c49bb299e05b5f6c481e7fb5e78943d2793249a0c8874ab574a2d1ea6755` |
| `IBMPlexMono/OFL.txt` | 4456 | `7e6b2818edbd8f6a01ae80641cc8f16a51080d08fb4e532be3a0b6f74adb07da` |

Note: the Regular and Medium sizes match the upstream sizes in google/fonts, but the SHA-256 values above are of the files as downloaded here.
