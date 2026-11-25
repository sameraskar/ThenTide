# Spike S1: SSRF IP-pinning capability (task 1.2)

> **SUPERSEDED 2026-11-18: Docker/local-stack run types are not permitted; kept as history.** Any statement below that delegates a run to CI, a Docker runner, `supabase start` or `supabase functions serve` no longer applies. Local and CI Edge Runtime runs are not available. The only remaining validation is an owner-approved hosted probe (S1, S3) or an owner-approved isolated test strategy or hosted verification (S2). All stay DEFERRED and are never reported as passed (Requirement 23.50).

**Status: DEFERRED-PARTIAL.** Decision (a) holds for plain Deno 2.1.10. The hosted Edge Runtime was NOT tested (OWNER GATE), so production behaviour stays **fail closed to manual metadata entry** until the owner-approved hosted probe passes.

**Owner decision (recorded): decision accepted by owner; validation deferred.** Manual metadata entry is accepted as the TEMPORARY PRODUCTION FALLBACK. External URL fetching fails closed until hosted Edge Runtime validation passes, and unvalidated external fetching is never enabled. Requirements 11.25 and 11.26 add the flag `EXTERNAL_FETCH_ENABLED` (default `false`, enabled only after the hosted validation is recorded). **Outstanding:** the owner-gated hosted probe deploy (section 7). It blocks only enabling external fetch in the M11 tasks 23.x. Local Deno results still do not prove hosted compatibility.

Requirements: 11.10 to 11.24. Design: section 6, decision D7.

## 0. Status by run type

| Run type | Status | Detail |
|---|---|---|
| LOCAL-DENO (portable Deno 2.1.10, Windows) | **DONE: 23/23 passed** (behaviour and classifier tests), plus **7/7 TLS live tests passed** (`tls_live_test.ts`, added in this alignment, section 3.3) | `scripts/spikes/run-s1.ps1` |
| LOCAL-EDGE-RUNTIME (`supabase functions serve`) | **NOT RUN.** No Docker on the owner machine, and Docker is not permitted. (Formerly "delegated to CI"; SUPERSEDED 2026-11-18.) | |
| CI-EDGE-RUNTIME | **DRAFT job** `docs/spikes/s1-ci-job.yml` (not in `.github/workflows`; not yet run). Records `Deno.version` from inside the runtime and the Supabase CLI version. | |
| HOSTED (Supabase Edge Runtime) | **DEFERRED** until an owner-approved probe deployment through MCP `deploy_edge_function` (section 7). The project ref must be confirmed through MCP `list_projects` first. **No deploy without explicit owner approval.** | section 7 |

**A local Deno result is NOT proof of hosted Edge Runtime compatibility.** Neither is a local Edge Runtime result. Only the HOSTED run can close this spike.

Until hosted validation passes, **production behaviour stays fail closed to manual metadata entry (Req 11.14)**: `fetch-source-metadata` returns `metadata_unavailable` with `manualEntry: true` and makes no outbound connection.

## 1. Environment

| Item | Value |
|---|---|
| Date run | 2026 (M0 spike session) |
| OS | Windows 11 Pro, PowerShell |
| Deno used | **2.1.10** stable (V8 13.0.245.12, TypeScript 5.6.2), portable zip in `%TEMP%\deno-spike` (not installed globally, PATH unchanged) |
| Why 2.1.x | Supabase changelog: all hosted regions run a "Deno 2.1 compatible" Edge Runtime release ([changelog](https://supabase.com/changelog/37941-all-regions-now-run-deno-2-1-compatible-release)) |
| Supabase CLI | 3.2.0 (not used). Docker not installed, so `supabase functions serve` was not run. |
| Hosted project | Not linked, not contacted, nothing deployed |
| Network targets | `example.com`, `cloudflare-dns.com` (DoH), `*.badssl.com` (public test hosts), loopback servers on 127.0.0.1 started and stopped by the tests |

**Deno-local results are a proxy only. They are not proof that the hosted Edge Runtime supports the same APIs.** Supabase states that the CLI uses its own Edge Runtime rather than the Deno CLI ([development environment](https://supabase.com/docs/guides/functions/development-environment)), and that runtime is a custom Deno build ([edge-runtime](https://github.com/supabase/edge-runtime)).

## 2. Documentation evidence for the hosted runtime

| Claim | Source | Meaning |
|---|---|---|
| Outbound connections are blocked only on ports 25 and 587 | [Edge Functions limits](https://supabase.com/docs/guides/functions/limits) | Raw TCP to 80/443 is not listed as restricted. This is indirect; the page does not name `Deno.connect`. |
| Hosted regions run a Deno 2.1 compatible release | [changelog](https://supabase.com/changelog/37941-all-regions-now-run-deno-2-1-compatible-release) | Local version pin (2.1.10) is the closest proxy. |
| Limits: 256 MB memory, 2 s CPU per request, 150 s wall clock (free) | limits page | A 10 s fetch is mostly I/O wait. CPU time is not consumed while awaiting sockets. TLS and parsing of at most 2 MiB are small. |
| `Deno.resolveDns`, `Deno.startTls` with a custom hostname | Not documented anywhere found | Confirmation requires the hosted probe (section 7). |

## 3. Test matrix (Deno 2.1.10, Windows 11)

Run: `scripts/spikes/run-s1.ps1`. Tests: `supabase/functions/_spikes/ssrf-probe/*_test.ts` (23 Deno tests, **23 passed, 0 failed, about 15 s**, excluding `tls_live_test.ts`, which has 7 more tests, 7 passed, run separately with unrestricted `--allow-net` because the client dials resolved IPs). The probe output below comes from `run_local.ts`.

### 3.1 API availability (probe, plain Deno)

| API | Result |
|---|---|
| `typeof Deno.connect` | `function` |
| `typeof Deno.startTls` | `function` |
| `typeof Deno.resolveDns` | `function` |
| `Deno.resolveDns('example.com','A')` | 74 ms, 2 addresses |
| `Deno.resolveDns('example.com','AAAA')` | 63 ms, 2 addresses |
| DoH `cloudflare-dns.com/dns-query?name=example.com&type=A` (`accept: application/dns-json`) | HTTP 200, 783 ms, same A set as native DNS |

### 3.2 Real pinned HTTPS GET (production client code, no stubs)

`pinnedGet('https://example.com/')`: resolve once, validate, `Deno.connect` to the validated IP, `Deno.startTls(conn, {hostname:'example.com'})`, hand-written HTTP/1.1 GET. Result: HTTP 200, `text/html`, 577 bytes, 1 resolve call, 1 dialed IP (`104.20.23.154`, one of the resolved addresses), 430 to 440 ms.

### 3.3 TLS verification against the hostname while connected to an IP

| Case | Result |
|---|---|
| IP of example.com, `hostname: example.com` | handshake OK (117 ms). The server needs SNI to answer, so SNI is sent. |
| IP of example.com, `hostname: wrong-host.invalid` | rejected (server `HandshakeFailure`, no matching SNI) |
| IP of example.com, `hostname: <the IP>` | rejected (`HandshakeFailure`) |
| `wrong.host.badssl.com`, raw `startTls` | rejected: `InvalidData: invalid peer certificate: NotValidForName` (the certificate check uses the supplied hostname) |
| `pinnedGet` to `wrong.host`, `expired`, `self-signed`, `untrusted-root` `.badssl.com` | all four rejected as generic `network` failures |

TLS hostname/SNI and certificate functional results, Deno 2.1.10 (LOCAL-DENO). Automated in `tls_live_test.ts` (7 tests, 7 passed, 7 s; run 2026 alignment session) and repeated by the probe (`probe.ts`). Public test hosts only: `example.com`, `*.badssl.com`.

| Case | Host | Test | Result |
|---|---|---|---|
| Wrong hostname (certificate does not match the name) | `wrong.host.badssl.com` | `pinnedGet` (dials resolved IP) and raw `startTls` | **rejected**; raw error contains `NotValidForName`; `pinnedGet` yields category `network` |
| Expired certificate | `expired.badssl.com` | `pinnedGet` and raw `startTls` | **rejected** (`invalid peer certificate`) |
| Self-signed certificate | `self-signed.badssl.com` | `pinnedGet` and raw `startTls` | **rejected** (`invalid peer certificate`) |
| Untrusted root | `untrusted-root.badssl.com` | `pinnedGet` and raw `startTls` | **rejected** (`invalid peer certificate`) |
| SNI-only host (shared edge IP, served only with the right SNI) | `example.com` | IP + `hostname: example.com` | **handshake OK** (SNI sent and verified against the hostname) |
| SNI-only host, wrong SNI | `example.com` | IP + `hostname: wrong-host.invalid` | **rejected** |
| SNI-only host, IP used as name | `example.com` | IP + `hostname: <IP>` | **rejected** |

Missing before this alignment: the `*.badssl.com` and SNI cases existed only in the live probe output, not as automated tests. They are now tests and were run. Still unrun in the Edge Runtime (CI-EDGE-RUNTIME, HOSTED).

### 3.4 Classifier (`classifier.ts`, `classifier_test.ts`)

All Req 11.12 ranges, with boundary values on both sides (for example `172.15.255.255` allowed, `172.16.0.0` prohibited; `100.63.255.255` allowed, `100.64.0.0` prohibited; `169.254.169.254` prohibited). IPv6: `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `2001:db8::/32`. Embedded IPv4: mapped (`::ffff:a.b.c.d` and hex form), compatible (`::a.b.c.d`), NAT64 (`64:ff9b::/96`). Malformed input (leading zeros, `0x7f.0.0.1`, decimal integer, zones, extra groups) fails closed. A 20,000-address randomized test (fixed seed) checks that mapped, NAT64 and 6to4 forms always get the same class as the embedded IPv4. Result: pass.

### 3.5 Behavioural tests (loopback servers, `pinned_client_test.ts`)

| Requirement | Test | Result |
|---|---|---|
| 11.11, 11.13 | Resolve once per hop; connect only to the IP validated for that hop | pass: scripted DNS returned public IP on call 1 and `127.0.0.1` afterwards; dialed list was only the public IP, 1 resolve call per host |
| 11.13 (rebinding across redirect) | Each hop resolves its own host once; the loopback answer offered on any re-resolution is never dialed | pass |
| 11.12 | One prohibited address in a mixed answer set (IPv4 and IPv6) blocks every connection | pass: 0 dials, 0 requests at the server |
| 11.12 | Literal and name forms `127.0.0.1`, `localhost`, `*.localhost`, `[::1]`, `2130706433`, `0x7f.1`, `169.254.169.254`, `[::ffff:127.0.0.1]`, `[64:ff9b::7f00:1]`, `10.x`, `0` refused before DNS and dial | pass |
| 11.10 | Ports 8080 (http), 80 (https), 443 (http), non-http scheme, credentials, malformed refused | pass |
| 11.15, 11.16 | 3 redirects followed (`hops = 3`); a 4th redirect fails; relative `Location` resolved | pass |
| 11.15 | Redirect to `10.0.0.1`, `169.254.169.254`, `localhost`, `[::1]`, `127.0.0.1:8080`, `[::ffff:a00:1]`, a name resolving to `192.168.1.10`, `ftp:` blocked; only the first hop dialed, server saw 1 request | pass (8 targets) |
| 11.17 | Hanging server aborted at 10 s | pass: **10,017 to 10,027 ms** |
| 11.17 | Deadline spans redirect chain and slow-drip body (deadline set to 1,500 ms for speed) | pass: 1,516 ms |
| 11.18 | Body of exactly 2,097,152 bytes accepted; 2,097,153 rejected; `Content-Length` over cap rejected before reading; unbounded chunked stream aborted | pass: stream aborted after 40 to 74 ms |
| 11.19 | `text/html`, `text/html; charset=...`, `TEXT/HTML`, `application/xhtml+xml` accepted; `text/plain`, `application/json`, `image/png`, missing refused | pass |
| 11.21 | Request carries no cookie or authorization header | pass |
| 11.22 | DNS failure, empty answer, refused connection yield category `network` with no address or resolver text in the message | pass |
| Production hooks | `pinnedGet('http://127.0.0.1/')` with real `Deno.connect` refused by the validator before any dial | pass |

Test design for rebinding: the two injectable hooks are `resolve` (scripted answers, call counter) and `dial` (records the IP requested, then physically connects to the local test server). Everything else is the production code path with the default classifier. The assertion is that `dial` only ever receives an address that was validated in the same hop, and that no code path calls `resolve` a second time for a hop.

### 3.6 Not tested

- Hosted Edge Runtime (all items): OWNER GATE.
- `supabase functions serve` (local Edge Runtime): needs Docker. (SUPERSEDED 2026-11-18: Docker is not permitted; not available.)
- Real-network IPv6 connectivity (this host reached example.com over IPv4 only in the pinned test).
- Behaviour when the platform egress goes through a proxy or filters raw TCP: only the hosted probe can show it.

## 4. Decision

| Option | Verdict |
|---|---|
| (a) Pinned fetch with `Deno.resolveDns` + `Deno.connect` + `Deno.startTls` | Works in Deno 2.1.10. **Hosted unverified.** |
| (b) DoH resolution plus pinned connect | Works in Deno 2.1.10 (DoH returned the same A set). Needed only if `Deno.resolveDns` is missing hosted. |
| (c) Fail closed to manual entry | **Selected as the production default until a hosted probe passes.** |

Selected: **DEFERRED-PARTIAL.** `fetch-source-metadata` ships (M11) with the capability probe from design section 6. If `Deno.connect`, `Deno.startTls`, or both `resolveDns` and the DoH path are unavailable, or any call in the hosted probe fails, it returns `metadata_unavailable` with `manualEntry: true` and makes no outbound connection (Req 11.14). Pinning is never weakened to plain `fetch()`.

Task 24 (checkpoint M11) criterion "saving a link works through pinned fetch or manual-entry fallback" is satisfiable under either outcome.

## 5. Findings that affect the implementation

1. `startTls` must be given `hostname` explicitly; with the IP as name the handshake fails, so a missing hostname fails closed.
2. Hand-written client points to handle in `_shared/ssrf/http1.ts`: chunked decoding with the 2 MiB cap checked per chunk before buffering, header block limit (16 KiB used here), `Connection: close`, `Accept-Encoding: identity` (no decompression path), one deadline timer that closes the active socket.
3. The IPv4-compatible block `::/96` is rejected as a whole (stricter than "form of a prohibited IPv4"). Also rejected: Teredo, `64:ff9b:1::/48`, `100::/64`, and 6to4 with a prohibited embedded address (design already lists Teredo, 6to4, `100::/64`).
4. `Deno.resolveDns` returns A and AAAA separately. The client needs one successful record type and validates the union.
5. Deno test sandbox: `Deno.serve` shutdown waits for pending handlers, so test servers that hang must settle on `req.signal` abort.

## 6. Amendments needed

- **requirements.md: none.** Req 11.14 already defines the fallback.
- **design.md: none required.** Optional clarifications for the owner: (i) section 6 classifier: state that the whole `::/96` is prohibited; (ii) add `64:ff9b:1::/48` to the hardening list; (iii) note that the hosted probe must also record `Deno.version.deno` from inside the runtime. Task 23.2 should reuse `classifier.ts` and `pinned_client.ts` from this spike (they are throwaway files under `_spikes/`; copy, then delete the spike folder in task 38 or when 23.x lands).
- **tech.md steering:** spike decision line to be copied by task 1.6: "S1: DEFERRED-PARTIAL; fail closed to manual entry until hosted probe passes".

## 7. Owner-gated hosted verification (NOT done)

Updated 2026-11-18 (MCP-only workflow). The procedure below replaces the earlier CLI procedure (`supabase functions deploy ... --use-api`, `supabase functions delete`, a `Get-Content supabase\.temp\project-ref` check), which is SUPERSEDED and never used: the Supabase CLI is not used in this project. The Supabase MCP is the only route.

Prerequisites: the owner's explicit approval of this probe deployment, immediately before it. No service-role key or secret is needed; the probe function uses none.

1. **Confirm the target.** Through MCP read-only tools (`list_projects`) confirm the project id is `yozyuwvodwltxbzujofh` ("ThenTide", the dev project declared in `supabase/hosted-project.json`; `pnpm db:guard:read --project-id yozyuwvodwltxbzujofh` is an optional local cross-check). Never production data.
2. **Deploy only the probe** with the MCP `deploy_edge_function` tool on project id `yozyuwvodwltxbzujofh`, function name `ssrf-probe`, with the content of `supabase/functions/_spikes/ssrf-probe/` (underscore-prefixed folders are not deployed by name, so the deployed function is a copy submitted under the name `ssrf-probe`). JWT verification ON, so the probe is not open to anonymous callers (the old draft used `--no-verify-jwt`; SUPERSEDED).
3. **Invoke once** with the project's publishable key (from MCP `get_publishable_keys`) as the bearer token, and save the evidence to `docs/spikes/s1-hosted-probe-result.json`. Do not write any key into a file.
4. **Delete the probe afterwards** through the owner's instruction, so it is not left deployed. If deletion is not available through MCP, report that to the owner rather than falling back to the CLI.

Pass criteria in the JSON: `caps` all `function`; `resolveDns.A` has a value (or `doh.value` does); `pinnedGet.value.status = 200` with one `dialed` IP; `tls.correctHostname_handshake.value` present; `rawStartTlsWrongHost.error` contains `NotValidForName`; all four `badCerts[*].rejected = true`; `refusals` all errors. Record `runtime.deno`. Then change this file's status to PASSED (a) or (b), or FAILED (c). Until then the production behaviour stays fail closed to manual metadata entry with `EXTERNAL_FETCH_ENABLED=false`.

SUPERSEDED alternative (kept as history, never run): running the same function under `supabase functions serve ssrf-probe --no-verify-jwt` on a Docker machine, and the draft CI job `docs/spikes/s1-ci-job.yml` that did this on a Docker-enabled runner. Docker, the CLI and local Edge Runtimes are not permitted.
## 8. Reproduce locally

```powershell
pwsh scripts\spikes\run-s1.ps1     # downloads Deno 2.1.10 to %TEMP%\deno-spike if absent, runs tests then the live probe
```

Files: `supabase/functions/_spikes/ssrf-probe/{index.ts, probe.ts, run_local.ts, classifier.ts, pinned_client.ts, classifier_test.ts, pinned_client_test.ts, tls_live_test.ts}`, `scripts/spikes/run-s1.ps1`, `docs/spikes/s1-ci-job.yml` (draft).
