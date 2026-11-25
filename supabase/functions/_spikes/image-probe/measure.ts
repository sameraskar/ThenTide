// Spike S3: CPU and memory measurement helpers.
// CPU:    (1) process.cpuUsage() from node:process (user+system, microseconds), and
//         (2) on Windows the OS counter GetProcessTimes (user+kernel, 100 ns units) via FFI.
//         Both are PROCESS-wide: they include V8 background threads (WASM compilation, GC).
// Memory: peak working set from the OS (Windows: K32GetProcessMemoryInfo PeakWorkingSetSize;
//         Linux: VmHWM in /proc/self/status); fallback Deno.memoryUsage().rss (current, not peak).
import process from "node:process";

export interface CpuSample {
  nodeUserMs: number;
  nodeSysMs: number;
  osMs: number | null;
}

let win: {
  getTimes: (h: bigint, c: Uint8Array, e: Uint8Array, k: Uint8Array, u: Uint8Array) => number;
  getProc: () => bigint;
  getMem: (h: bigint, b: Uint8Array, cb: number) => number;
} | null | undefined;

function loadWin() {
  if (win !== undefined) return win;
  if (Deno.build.os !== "windows" || typeof Deno.dlopen !== "function") return (win = null);
  try {
    const lib = Deno.dlopen("kernel32.dll", {
      GetCurrentProcess: { parameters: [], result: "pointer" },
      GetProcessTimes: { parameters: ["pointer", "buffer", "buffer", "buffer", "buffer"], result: "i32" },
      K32GetProcessMemoryInfo: { parameters: ["pointer", "buffer", "u32"], result: "i32" },
    } as const);
    const h = lib.symbols.GetCurrentProcess();
    win = {
      getProc: () => 0n,
      getTimes: (_h, c, e, k, u) => lib.symbols.GetProcessTimes(h, c, e, k, u),
      getMem: (_h, b, cb) => lib.symbols.K32GetProcessMemoryInfo(h, b, cb),
    };
  } catch {
    win = null;
  }
  return win;
}

export function cpuNow(): CpuSample {
  const u = (() => { try { return process.cpuUsage(); } catch { return { user: 0, system: 0 }; } })(); // not implemented in Deno 2.1.10 (returns 0, warns)
  let osMs: number | null = null;
  const w = loadWin();
  if (w) {
    const c = new Uint8Array(8), e = new Uint8Array(8), k = new Uint8Array(8), us = new Uint8Array(8);
    if (w.getTimes(0n, c, e, k, us)) {
      const kv = new DataView(k.buffer).getBigUint64(0, true);
      const uv = new DataView(us.buffer).getBigUint64(0, true);
      osMs = Number(kv + uv) / 10_000;
    }
  }
  if (osMs === null && Deno.build.os === "linux") {
    // UNTESTED on this machine (Windows). /proc/self/stat fields 14 (utime) and 15 (stime), in clock ticks (100 Hz).
    try {
      const st = Deno.readTextFileSync("/proc/self/stat");
      const f = st.slice(st.lastIndexOf(")") + 2).split(" "); // field 3 is f[0]
      osMs = (Number(f[11]) + Number(f[12])) * 10;
    } catch { /* leave null */ }
  }
  return { nodeUserMs: u.user / 1000, nodeSysMs: u.system / 1000, osMs };
}

export function cpuDelta(a: CpuSample, b: CpuSample) {
  return {
    nodeMs: (b.nodeUserMs + b.nodeSysMs) - (a.nodeUserMs + a.nodeSysMs),
    osMs: a.osMs !== null && b.osMs !== null ? b.osMs - a.osMs : null,
  };
}

/** Peak working set in MiB and how it was obtained. */
export function peakMemoryMiB(): { mib: number; source: string } {
  const w = loadWin();
  if (w) {
    // PROCESS_MEMORY_COUNTERS: cb u32, PageFaultCount u32, PeakWorkingSetSize u64 @8, WorkingSetSize u64 @16
    const buf = new Uint8Array(72);
    new DataView(buf.buffer).setUint32(0, 72, true);
    if (w.getMem(0n, buf, 72)) {
      const peak = new DataView(buf.buffer).getBigUint64(8, true);
      return { mib: Number(peak) / 1048576, source: "Windows PeakWorkingSetSize (K32GetProcessMemoryInfo)" };
    }
  }
  if (Deno.build.os === "linux") {
    try {
      const m = /VmHWM:\s+(\d+) kB/.exec(Deno.readTextFileSync("/proc/self/status"));
      if (m) return { mib: Number(m[1]) / 1024, source: "Linux VmHWM (/proc/self/status)" };
    } catch { /* fall through */ }
  }
  return { mib: Deno.memoryUsage().rss / 1048576, source: "Deno.memoryUsage().rss (current, not peak)" };
}

export function currentRssMiB(): number {
  return Deno.memoryUsage().rss / 1048576;
}
