// Local (plain Deno) runner for the probe. Not part of the Edge Function bundle entry (index.ts).
import { runProbe } from "./probe.ts";

console.log(JSON.stringify(await runProbe(), null, 2));
