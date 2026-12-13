// Trusted-proxy client IP (Prompt 8). SIMULATION: keys and IPs below are synthetic test values.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_IP_HEADER, PROXY_KEY_HEADER, clientIp, keyMatches, publicBase } from "../src/proxy-trust.ts";

const KEY = "sim-proxy-key-0123456789abcdef";
const req = (h: Record<string, string>, url = "https://api.example.test/check") => new Request(url, { headers: h });

test("keyMatches: equal keys only; missing key or expected never matches", async () => {
  assert.equal(await keyMatches(KEY, KEY), true);
  assert.equal(await keyMatches(KEY + "x", KEY), false);
  assert.equal(await keyMatches("", KEY), false);
  assert.equal(await keyMatches(null, KEY), false);
  assert.equal(await keyMatches(KEY, undefined), false);
  assert.equal(await keyMatches("", ""), false);
});

test("clientIp: forwarded IP trusted only with the right proxy key", async () => {
  const ok = await clientIp(req({ [CLIENT_IP_HEADER]: "203.0.113.7", [PROXY_KEY_HEADER]: KEY, "cf-connecting-ip": "198.51.100.1" }), KEY);
  assert.deepEqual(ok, { ip: "203.0.113.7", via: "proxy" });
  const v6 = await clientIp(req({ [CLIENT_IP_HEADER]: "2001:db8::1", [PROXY_KEY_HEADER]: KEY }), KEY);
  assert.equal(v6.ip, "2001:db8::1");
});

test("clientIp: spoofed header without key, wrong key, or no configured key falls back to CF-Connecting-IP", async () => {
  const cf = { "cf-connecting-ip": "198.51.100.1" };
  for (const [h, k] of [
    [{ ...cf, [CLIENT_IP_HEADER]: "203.0.113.7" }, KEY],
    [{ ...cf, [CLIENT_IP_HEADER]: "203.0.113.7", [PROXY_KEY_HEADER]: "wrong" }, KEY],
    [{ ...cf, [CLIENT_IP_HEADER]: "203.0.113.7", [PROXY_KEY_HEADER]: KEY }, undefined],
    [{ ...cf, [CLIENT_IP_HEADER]: "not an ip; drop", [PROXY_KEY_HEADER]: KEY }, KEY],
  ] as const) {
    assert.deepEqual(await clientIp(req(h), k), { ip: "198.51.100.1", via: "cf-connecting-ip" });
  }
  assert.equal((await clientIp(req({}), KEY)).ip, "unknown");
});

test("publicBase: configured base (trailing slash trimmed) or request origin", () => {
  assert.equal(publicBase(req({}), "https://site.example.test/api/"), "https://site.example.test/api");
  assert.equal(publicBase(req({}), undefined), "https://api.example.test");
  assert.equal(publicBase(req({}), "  "), "https://api.example.test");
});
