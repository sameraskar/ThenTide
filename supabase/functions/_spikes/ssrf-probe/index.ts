// Spike S1 throwaway Edge Function. NOT deployed (OWNER GATE). Returns capability + pinned-fetch evidence.
import { runProbe } from "./probe.ts";

Deno.serve(async () => {
  const body = await runProbe();
  return new Response(JSON.stringify(body, null, 2), { headers: { "content-type": "application/json" } });
});
