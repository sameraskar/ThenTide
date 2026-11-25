// Spike S3: turn run_bench results into markdown tables + an aggregated JSON.
// usage: deno run -A summarize.ts <results.json> <out.md> [<out.json>]
const [inFile, outMd, outJson] = Deno.args;
const data = JSON.parse(await Deno.readTextFile(inFile));
const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mx = (a: number[]) => Math.max(...a);
const f0 = (n: number) => (Number.isFinite(n) ? n.toFixed(0) : "-");
const kib = (n: number) => (n / 1024).toFixed(0);
const CPU_LIMIT = 2000, MEM_LIMIT = 256;

const rows: string[] = [];
const agg: Record<string, unknown>[] = [];
let fails = 0;
for (const [id, runs] of Object.entries<any[]>(data.results)) {
  if (id === "--baseline") continue;
  const r0 = runs[0];
  const outcomes = [...new Set(runs.map((r) => r.outcome))];
  const expect: string[] = Array.isArray(r0.expect) ? r0.expect : [r0.expect];
  let pass = outcomes.every((o) => expect.includes(o));
  const problems: string[] = [];
  for (const r of runs) {
    if (r.outcome === "OK") {
      const v = r.verify ?? {};
      if (v.metadata?.length) problems.push(`metadata:${v.metadata.join("|")}`);
      if (v.trailerPresent) problems.push("trailer survived");
      if (!v.sameKind || !v.dimsMatch || !v.outBytesOk || !v.maxSideOk) problems.push("output check");
    }
    if (r.noDecode && r.decodes !== 0) problems.push("decoder reached");
    if (r.outcome === "UNCAUGHT" || r.outcome === "CHILD_CRASH") problems.push(r.outcome);
  }
  if (problems.length) pass = false;
  if (!pass) fails++;
  const proc = runs.map((r) => r.procCpu?.osMs ?? 0);
  const init = runs.map((r) => r.initCpu?.osMs ?? 0);
  const cold = runs.map((r) => (r.procCpu?.osMs ?? 0) + (r.initCpu?.osMs ?? 0));
  const wall = runs.map((r) => (r.procWallMs ?? 0) + (r.initWallMs ?? 0));
  const peak = runs.map((r) => r.peakMiB ?? 0);
  const o = r0.outcome === "OK" ? r0 : undefined;
  const a = {
    id, group: r0.group, runs: runs.length, outcomes, pass, problems, expect,
    inputBytes: r0.inputBytes, inDims: r0.inDims && `${r0.inDims.width}x${r0.inDims.height}`,
    outBytes: o?.outBytes, outDims: o && `${o.outDims.w}x${o.outDims.h}`, quality: o?.quality, attempts: o?.attempts,
    cpuProcessMs: { median: med(proc), max: mx(proc) }, cpuInitMs: { median: med(init), max: mx(init) },
    cpuColdTotalMs: { median: med(cold), max: mx(cold) }, wallMs: { median: med(wall), max: mx(wall) },
    peakMiB: { median: med(peak), max: mx(peak) },
    stageMsMedian: o?.stageMs,
    vsLimit: { cpu: mx(cold) > CPU_LIMIT ? "ABOVE 2 s (benchmark vs documented limit, not enforced)" : "below 2 s", mem: mx(peak) > MEM_LIMIT ? "ABOVE 256 MiB" : "below 256 MiB" },
  };
  agg.push(a);
  rows.push(
    `| ${id} | ${a.group} | ${kib(a.inputBytes)} | ${a.inDims ?? "-"} | ${a.outBytes ? kib(a.outBytes) : "-"} | ${a.outDims ?? "-"} | ${a.quality ?? "-"}/${a.attempts ?? "-"} | ${outcomes.join(",")} | ${f0(a.wallMs.median)} / ${f0(a.wallMs.max)} | ${f0(a.cpuColdTotalMs.median)} / ${f0(a.cpuColdTotalMs.max)} | ${f0(a.peakMiB.median)} / ${f0(a.peakMiB.max)} | ${pass ? "PASS" : "FAIL " + problems.join(";")} |`,
  );
}
const base = data.results["--baseline"] ?? [];
const header = `Runs per case: ${data.runs} (fresh process each). profile=${data.profile ?? "default"} mode=${data.mode ?? "reencode"}. Deno ${data.deno?.deno}.
Baseline (runtime + 3 codecs imported and initialised, no image): peak working set median ${f0(med(base.map((b: any) => b.peakMiB)))} MiB, init CPU median ${f0(med(base.map((b: any) => b.initCpu.osMs)))} ms, init wall median ${f0(med(base.map((b: any) => b.initWallMs)))} ms.
Peak source: ${base[0]?.peakSrc}.

| Case | Group | In KiB | In dims | Out KiB | Out dims | Quality/attempts | Outcome | Wall ms med/max | CPU ms med/max (init+process, OS counter) | Peak MiB med/max | Result |
|---|---|---|---|---|---|---|---|---|---|---|---|
`;
await Deno.writeTextFile(outMd, header + rows.join("\n") + `\n\nCases failing their expectation: ${fails}\n`);
if (outJson) await Deno.writeTextFile(outJson, JSON.stringify({ meta: { runs: data.runs, profile: data.profile, mode: data.mode, deno: data.deno, os: data.os }, baseline: base, cases: agg }, null, 1));
console.log(`wrote ${outMd}; failing cases: ${fails}`);
