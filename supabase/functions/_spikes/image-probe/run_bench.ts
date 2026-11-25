// Spike S3: builds fixtures (outside the repo) and runs every case N times, each in a fresh process.
// usage: deno run -A run_bench.ts [--runs 5] [--dir <path>] [--only <substr>] [--out <results.json>]
import { buildAll } from "./cases.ts";

const args = Deno.args;
const arg = (k: string, d: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const runs = Number(arg("--runs", "5"));
const tmp = Deno.env.get("TEMP") ?? Deno.env.get("TMPDIR") ?? "/tmp";
const dir = arg("--dir", `${tmp}/tt-s3-images`);
const only = arg("--only", "");
const profile = arg("--profile", "default");
const mode = arg("--mode", "reencode");
const groups = arg("--groups", "").split(",").filter(Boolean);
const outFile = arg("--out", `${tmp}/tt-s3-results.json`);

let manifestPath = `${dir}/manifest.json`;
let cases;
try {
  cases = JSON.parse(await Deno.readTextFile(manifestPath));
  console.log(`reusing fixtures in ${dir} (${cases.length} cases)`);
} catch {
  console.log(`building fixtures in ${dir}`);
  cases = await buildAll(dir);
  await Deno.writeTextFile(manifestPath, JSON.stringify(cases, null, 1));
}

const here = new URL(".", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
async function child(id: string): Promise<any> {
  const p = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", `${here}bench_child.ts`, dir, id],
    stdout: "piped", stderr: "piped", env: { TT_PROFILE: profile, TT_MODE: mode },
  }).output();
  const out = new TextDecoder().decode(p.stdout).trim().split("\n").pop() ?? "";
  try { return JSON.parse(out); } catch { return { id, outcome: "CHILD_CRASH", detail: new TextDecoder().decode(p.stderr).slice(0, 300), code: p.code }; }
}

const results: Record<string, any[]> = {};
results["--baseline"] = [];
for (let i = 0; i < runs; i++) results["--baseline"].push(await child("--baseline"));
for (const c of cases) {
  if (only && !c.id.includes(only)) continue;
  if (groups.length && !groups.includes(c.group)) continue;
  results[c.id] = [];
  const n = c.group === "hypothetical" ? Math.min(runs, 5) : runs;
  for (let i = 0; i < n; i++) results[c.id].push(await child(c.id));
  const r = results[c.id][0];
  console.log(`${c.id.padEnd(46)} ${String(r.outcome).padEnd(22)} cpu(os) ${r.procCpu?.osMs?.toFixed?.(0) ?? "-"} ms  peak ${r.peakMiB?.toFixed?.(0) ?? "-"} MiB`);
}
await Deno.writeTextFile(outFile, JSON.stringify({ dir, runs, profile, mode, results, deno: Deno.version, os: Deno.build }, null, 1));
console.log(`results: ${outFile}`);
