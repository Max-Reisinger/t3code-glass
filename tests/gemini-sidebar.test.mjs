import assert from "node:assert/strict";
import test from "node:test";
import { fetchAntigravityQuotaWithDiagnostics, buildInjectedAssets } from "../scripts/patch-asar.mjs";
import vm from "node:vm";

const reset = "2026-12-08T06:51:10Z";
const aggregate = { quotaInfo: { remainingFraction: 0.17, resetTime: reset } };
const weekly = { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.15, resetTime: reset };
const fiveHour = { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.92, resetTime: "2026-12-04T12:04:31Z" };

async function probe(buckets, { modelsOk = true } = {}) {
  const accessToken = "test-access";
  const fetchImpl = async (url, options) => {
    if (url.endsWith("/token")) return Response.json({ access_token: accessToken });
    assert.equal(options.headers.Authorization, "Bearer " + accessToken);
    if (url.endsWith(":loadCodeAssist")) return Response.json({ cloudaicompanionProject: "test-project" });
    if (url.endsWith(":fetchAvailableModels")) {
      return Response.json({ models: { "gemini-test": aggregate } }, { status: modelsOk ? 200 : 503 });
    }
    assert.equal(new URL(url).pathname, "/v1internal:retrieveUserQuotaSummary");
    assert.deepEqual(JSON.parse(options.body), { project: "test-project" });
    assert.match(options.headers["User-Agent"], /^antigravity\/hub\//);
    return buckets ? Response.json({ groups: [{ buckets }] }) : new Response(null, { status: 503 });
  };
  return fetchAntigravityQuotaWithDiagnostics({
    profileDirectory: "/test-profile",
    fs: {
      existsSync: name => name.endsWith("/acp_token.json"),
      readFileSync: () => JSON.stringify({
        client_id: "quota-test-client.apps.googleusercontent.com",
        client_secret: "test-client-secret", refresh_token: "test-refresh",
      }),
    },
    cp: {}, fetchImpl,
  });
}

test("reads both official windows, preserving the existing aggregate for other surfaces", async () => {
  const limits = await probe([fiveHour, { ...weekly, bucketId: "3p-weekly" }, weekly]);
  assert.deepEqual(limits.windows.map(w => [w.id, w.usedPercent]), [["gemini-session", 83]]);
  assert.deepEqual(limits.geminiQuotaWindows.map(w => [w.id, w.usedPercent, w.resetsAt]), [
    ["gemini-weekly", 85, reset], ["gemini-5h", 8, fiveHour.resetTime],
  ]);
});

test("keeps a genuine zero and handles incomplete, disabled or missing buckets", async () => {
  const limits = await probe([{ ...weekly, remainingFraction: 0 }, { ...fiveHour, remainingFraction: null }]);
  assert.deepEqual(limits.geminiQuotaWindows.map(w => [w.id, w.usedPercent]), [["gemini-weekly", 100]]);
  for (const buckets of [null, [{ ...weekly, disabled: true }, { ...fiveHour, remainingFraction: 2 }]]) {
    const fallback = await probe(buckets);
    assert.equal(fallback.geminiQuotaWindows, undefined);
    assert.equal(fallback.windows[0].id, "gemini-session");
  }
});

test("independent official windows remain available if the model list fails", async () => {
  const limits = await probe([fiveHour, weekly], { modelsOk: false });
  assert.deepEqual(limits.geminiQuotaWindows.map(w => w.id), ["gemini-weekly", "gemini-5h"]);
});

function sidebarApi() {
  const runtime = buildInjectedAssets("zh").runtimeJsText;
  const start = runtime.indexOf("function splitProviderWindows(");
  const end = runtime.indexOf("function computeWindowGauge(", start);
  return vm.runInNewContext(runtime.slice(start, end) + "\n({ splitProviderWindows, splitSidebarWindows })");
}

test("groups both rows in the same sidebar card, including for inactive providers", async () => {
  const api = sidebarApi();
  const limits = await probe([weekly, fiveHour]);
  const other = { id: "claude-session", kind: "session", usedPercent: 95 };
  limits.windows.push(other);
  const p = { driver: "antigravity", usageLimits: limits };
  const ids = split => Array.from(split.inline, group => Array.from(group, w => w.id));
  assert.deepEqual(ids(api.splitSidebarWindows(p, "gemini-4-neon", 2)), [["gemini-weekly", "gemini-5h"]]);
  assert.deepEqual(ids(api.splitSidebarWindows(p, null, 1)), [[other.id], ["gemini-weekly", "gemini-5h"]]);
  assert.deepEqual(Array.from(api.splitProviderWindows(p, "gemini-4-neon", 2).inline, w => w.id), ["gemini-session"]);
  assert.deepEqual(api.splitSidebarWindows(p, "gemini-4-neon", 2).sibling.map(w => w.id).join(), other.id);
  delete limits.geminiQuotaWindows;
  assert.deepEqual(ids(api.splitSidebarWindows(p, "gemini-4-neon", 2)), [["gemini-session"]]);
});
