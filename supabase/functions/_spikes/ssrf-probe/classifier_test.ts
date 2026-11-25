import { strictEqual } from "node:assert";
import { classifyIp, classifyIPv4Bytes, isLocalhostName, parseIPv4, parseIPv6 } from "./classifier.ts";

const prohibitedV4 = [
  "127.0.0.1", "127.255.255.255", "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255",
  "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.168.255.255", "100.64.0.1", "100.127.255.255",
  "169.254.169.254", "192.0.0.1", "192.0.2.5", "198.51.100.5", "203.0.113.5", "198.18.0.1", "198.19.255.255",
  "224.0.0.1", "239.255.255.255", "240.0.0.1", "255.255.255.254", "255.255.255.255",
];
const allowedV4 = [
  "8.8.8.8", "1.1.1.1", "93.184.216.34", "172.15.255.255", "172.32.0.0", "100.63.255.255", "100.128.0.0",
  "169.253.255.255", "169.255.0.0", "198.17.255.255", "198.20.0.0", "192.0.1.1", "192.169.0.1", "223.255.255.255",
  "11.0.0.0", "9.255.255.255", "126.255.255.255", "128.0.0.0",
];
const prohibitedV6 = [
  "::", "::1", "fc00::1", "fdff::1", "fe80::1", "febf::1", "ff02::1", "2001:db8::1", "2001:db8:ffff::1",
  "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "::ffff:192.168.1.1",
  "::127.0.0.1", "::7f00:1", "::10.0.0.1", "::8.8.8.8", // compatible: whole ::/96 blocked (hardening)
  "64:ff9b::7f00:1", "64:ff9b::127.0.0.1", "64:ff9b::a00:1", "64:ff9b::169.254.169.254",
  "2002:7f00:1::1", "2002:0a00:0001::", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "100::1", "64:ff9b:1::1",
  "[::1]",
];
const allowedV6 = [
  "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::1",
  "fbff::1", "fec0::1", "2001:db9::1",
];
const malformed = ["", "abc", "1.2.3", "1.2.3.4.5", "256.1.1.1", "01.2.3.4", "1.2.3.04", "::g", ":::", "1::2::3", "fe80::1%eth0", "0x7f.0.0.1", "2130706433", "1:2:3:4:5:6:7:8:9"];

Deno.test("IPv4 prohibited ranges", () => {
  for (const a of prohibitedV4) strictEqual(classifyIp(a), "prohibited", a);
});
Deno.test("IPv4 allowed addresses incl. range edges", () => {
  for (const a of allowedV4) strictEqual(classifyIp(a), "allowed", a);
});
Deno.test("IPv6 prohibited forms incl. mapped/compatible/NAT64", () => {
  for (const a of prohibitedV6) strictEqual(classifyIp(a), "prohibited", a);
});
Deno.test("IPv6 allowed forms", () => {
  for (const a of allowedV6) strictEqual(classifyIp(a), "allowed", a);
});
Deno.test("malformed input fails closed", () => {
  for (const a of malformed) strictEqual(classifyIp(a), "prohibited", JSON.stringify(a));
});
Deno.test("localhost names", () => {
  for (const h of ["localhost", "LOCALHOST", "localhost.", "a.localhost", "x.y.localhost"]) strictEqual(isLocalhostName(h), true, h);
  for (const h of ["localhost.example.com", "notlocalhost", "example.com"]) strictEqual(isLocalhostName(h), false, h);
});
Deno.test("parsers", () => {
  strictEqual(parseIPv4("1.2.3.4")?.join("."), "1.2.3.4");
  strictEqual(parseIPv6("::ffff:1.2.3.4")?.slice(10).join(","), "255,255,1,2,3,4");
  strictEqual(parseIPv6("::")?.every((x) => x === 0), true);
});

// Property-style: embedding rules agree with the IPv4 classifier over many random addresses.
Deno.test("property: mapped / NAT64 / 6to4 embedding preserves the IPv4 class", () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0);
  for (let i = 0; i < 20000; i++) {
    const v = rnd();
    const o = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
    const expect = classifyIPv4Bytes(o);
    const h = (a: number, b: number) => ((a << 8) | b).toString(16);
    const hi = h(o[0], o[1]), lo = h(o[2], o[3]);
    strictEqual(classifyIp(`::ffff:${hi}:${lo}`), expect, `mapped ${o}`);
    strictEqual(classifyIp(`::ffff:${o.join(".")}`), expect, `mapped dotted ${o}`);
    strictEqual(classifyIp(`64:ff9b::${hi}:${lo}`), expect, `nat64 ${o}`);
    strictEqual(classifyIp(`2002:${hi}:${lo}::1`), expect, `6to4 ${o}`);
    strictEqual(classifyIp(`::${hi}:${lo}`), "prohibited", `compat ${o}`);
  }
});
