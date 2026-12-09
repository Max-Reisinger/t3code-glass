import assert from "node:assert/strict";
import test from "node:test";
import { fetchAntigravityQuotaWithDiagnostics, buildInjectedAssets, patchChatTopbarBundle, patchServerBundle, patchQuotaPublisherBundle } from "../scripts/patch-asar.mjs";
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

function telemetryApi() {
  const runtime = buildInjectedAssets("zh").runtimeJsText;
  const start = runtime.indexOf("function __parseTs(");
  const end = runtime.indexOf("function computeContextSplit(", start);
  return vm.runInNewContext(
    runtime.slice(start, end) + "\n({ computeThreadTelemetry, fmtTpsNum, fmtTps })",
  );
}

test("computes time-weighted session average tok/s across turns while excluding tool wait and in-flight turns", () => {
  const api = telemetryApi();

  // Empty thread returns null average and zero counters
  const empty = api.computeThreadTelemetry({ providerTurns: [], runs: [], turnItems: [] });
  assert.equal(empty.sessionAvgGenerationTps, null);
  assert.equal(empty.sessionAvgEndToEndTps, null);
  assert.equal(empty.sessionMinGenerationTps, null);
  assert.equal(empty.sessionMaxGenerationTps, null);
  assert.equal(empty.sessionAvgTtftMs, null);
  assert.deepEqual(Array.from(empty.sessionSpeedSeries), []);
  assert.equal(empty.sessionSpeedTurnCount, 0);
  assert.equal(empty.latestWithSpeed, null);

  // Single completed turn matches its generationTps exactly
  const single = api.computeThreadTelemetry({
    providerTurns: [
      {
        id: "pt-1",
        status: "completed",
        startedAt: 1000,
        completedAt: 3000,
        turnTokenUsage: { inputTokens: 500, cachedInputTokens: 400, outputTokens: 120 },
      },
    ],
    turnItems: [
      { providerTurnId: "pt-1", type: "assistant_message", startedAt: 1200, completedAt: 2700 },
    ],
  });
  assert.equal(single.sessionSpeedTurnCount, 1);
  assert.equal(single.sessionTotalOutputTokens, 120);
  assert.equal(single.sessionTotalGenMs, 1500);
  assert.equal(single.sessionAvgGenerationTps, 80);
  assert.equal(single.sessionAvgGenerationTps, single.byProviderTurnId.get("pt-1").generationTps);
  assert.equal(single.sessionMinGenerationTps, 80);
  assert.equal(single.sessionMaxGenerationTps, 80);
  assert.equal(single.sessionAvgTtftMs, 200);
  assert.equal(single.sessionSpeedSeries.length, 1);
  assert.equal(single.latestWithSpeed.providerTurnId, "pt-1");

  // Multi-turn: short fast turn (20 tok / 0.2s = 100 tok/s) + long slow turn with tool wait (1000 tok / 20s gen, 30s wall)
  // + fallback turn without turnItems (300 tok / 5s = 60 tok/s)
  // + ignored turns: running, pending, zero output, sub-100ms duration
  const multi = api.computeThreadTelemetry({
    providerTurns: [
      {
        id: "pt-short",
        status: "completed",
        startedAt: 10_000,
        completedAt: 10_200,
        turnTokenUsage: { outputTokens: 20 },
      },
      {
        id: "pt-long",
        status: "completed",
        startedAt: 20_000,
        completedAt: 50_000,
        turnTokenUsage: { outputTokens: 1000 },
      },
      {
        id: "pt-fallback",
        status: "interrupted",
        startedAt: 60_000,
        completedAt: 65_000,
        tokenUsage: { outputTokens: 300 },
      },
      {
        id: "pt-running",
        status: "running",
        startedAt: 70_000,
        completedAt: 71_000,
        turnTokenUsage: { outputTokens: 9999 },
      },
      {
        id: "pt-pending",
        status: "pending",
        startedAt: 72_000,
        completedAt: 73_000,
        turnTokenUsage: { outputTokens: 500 },
      },
      {
        id: "pt-zero",
        status: "completed",
        startedAt: 74_000,
        completedAt: 76_000,
        turnTokenUsage: { outputTokens: 0 },
      },
      {
        id: "pt-tiny-dur",
        status: "completed",
        startedAt: 77_000,
        completedAt: 77_050,
        turnTokenUsage: { outputTokens: 40 },
      },
    ],
    turnItems: [
      { providerTurnId: "pt-short", type: "assistant_message", startedAt: 10_000, completedAt: 10_200 },
      { providerTurnId: "pt-long", type: "reasoning", startedAt: 20_000, completedAt: 25_000 },
      { providerTurnId: "pt-long", type: "tool_call", startedAt: 25_000, completedAt: 35_000 },
      { providerTurnId: "pt-long", type: "assistant_message", startedAt: 35_000, completedAt: 50_000 },
    ],
  });

  // Total output = 20 + 1000 + 300 = 1320; Total gen = 200 + (5000 + 15000) + 5000 = 25200ms
  // Weighted avg = 1320 / 25.2 ≈ 52.381 (not arithmetic mean ~70)
  // Wall total = 200 + 30000 + 5000 = 35200ms => E2E avg = 1320 / 35.2 = 37.5
  assert.equal(multi.sessionSpeedTurnCount, 3);
  assert.equal(multi.sessionTotalOutputTokens, 1320);
  assert.equal(multi.sessionTotalGenMs, 25_200);
  assert.ok(Math.abs(multi.sessionAvgGenerationTps - (1320 / 25.2)) < 1e-9);
  assert.ok(Math.abs(multi.sessionAvgEndToEndTps - (1320 / 35.2)) < 1e-9);
  assert.equal(multi.sessionMinGenerationTps, 50);
  assert.equal(multi.sessionMaxGenerationTps, 100);
  assert.equal(multi.sessionAvgTtftMs, 0);
  assert.deepEqual(
    Array.from(multi.sessionSpeedSeries, (x) => Math.round(x.tps)),
    [100, 50, 60],
  );
  assert.equal(multi.latestWithSpeed.providerTurnId, "pt-fallback");
  assert.equal(multi.latestWithSpeed.generationTps, 60);

  // Series caps at latest 8 turns in chronological order
  const manyTurns = Array.from({ length: 10 }, (_, idx) => ({
    id: `pt-m-${idx}`,
    status: "completed",
    startedAt: (idx + 1) * 10_000,
    completedAt: (idx + 1) * 10_000 + 1000,
    turnTokenUsage: { outputTokens: (idx + 1) * 10 },
  }));
  const capped = api.computeThreadTelemetry({ providerTurns: manyTurns, turnItems: [] });
  assert.equal(capped.sessionSpeedTurnCount, 10);
  assert.deepEqual(
    Array.from(capped.sessionSpeedSeries, (x) => Math.round(x.tps)),
    [30, 40, 50, 60, 70, 80, 90, 100],
  );

  // Formatting consistency between fmtTpsNum and fmtTps
  assert.equal(api.fmtTpsNum(0), "");
  assert.equal(api.fmtTpsNum(NaN), "");
  assert.equal(api.fmtTpsNum(8.44), "8.4");
  assert.equal(api.fmtTps(8.44, false), "8.4 tok/s");
  assert.equal(api.fmtTpsNum(52.381), "52");
  assert.equal(api.fmtTps(52.381, true), "52 t/s");
});

test("patchChatTopbarBundle injects avg-tps sidebar breakdown for both v0.1.13 and v0.1.14 layouts", () => {
  const makeFixture = (sidebarExpr) => `
    var X=(0,R.memo)(function(e){let t=(0,Q.c)(2),{activeThreadEnvironmentId:a}=e;return ${JSON.stringify("x".repeat(160))}});
    var C=(0,R.memo)(function(p){let t=(0,Q.c)(4),{composerDraftTarget:d,routeThreadRef:r,activeThread:at,activeThreadRuns:rn,phase:ph,z:z1}=p;return (0,J.jsx)("div",{children:(0,J.jsxs)("form",{"data-chat-composer-form":"true",...x,children:[h,(0,J.jsx)("div",{className:"relative",children:(0,J.jsx)(M.Main,{children:(0,J.jsx)("div",{children:null})})})]})});});
    function View(e){let td=e.td,rn={activeThreadRuns:td?.runs??[]};const top=(0,J.jsx)(X,{activeThreadEnvironmentId:e.environmentId,activeThreadId:e.id,x:1});const comp=(0,J.jsx)(C,{canOperateThread:!0,routeThreadRef:e.ref,activeThread:e.at});const u={usage:{providerInstanceId:pid,providers:provs,sources:srcs,contextWindow:cw}};const side=[${sidebarExpr}];return [top,comp,u,side]}
  `;

  const v13Src = makeFixture(
    `n.usage?(0,J.jsx)(OG,{...e.usage}):null,n.context&&e.usage.contextWindow?(0,J.jsx)(jG,{usage:e.usage.contextWindow}):null`,
  );
  const v14Src = makeFixture(
    `{usage:n.usage?(0,J.jsx)(OG,{...e.usage,environmentId:e.environmentId}):null,context:n.context&&e.usage.contextWindow?(0,J.jsx)(jG,{usage:e.usage.contextWindow}):null}`,
  );

  for (const [label, src] of [["v0.1.13", v13Src], ["v0.1.14", v14Src]]) {
    const patched = patchChatTopbarBundle(src);
    assert.ok(patched.includes("function __T3ContextBreakdownSidebar("), `${label}: missing sidebar component`);
    assert.ok(patched.includes('"data-thread-details-metric":"avg-tps"'), `${label}: missing avg-tps metric row`);
    assert.ok(patched.includes('"data-thread-details-metric":"avg-tps-detail"'), `${label}: missing always-visible avg-tps detail card`);
    assert.ok(patched.includes("t3-tel-speed-head"), `${label}: missing flush speed header`);
    assert.ok(patched.includes("t3-tel-speed-unit"), `${label}: missing separated tok/s unit span`);
    assert.ok(patched.includes("t3-tel-spark"), `${label}: missing mini sparkbars`);
    assert.ok(patched.includes("t3-tel-speed-kpi-grid"), `${label}: missing 3-col KPI grid`);
    assert.ok(patched.includes("首字延迟"), `${label}: missing clean TTFT label`);
    assert.ok(patched.includes("工具调用"), `${label}: missing tool count KPI cell`);
    assert.ok(patched.includes("sessionAvgGenerationTps!=null"), `${label}: missing telemetry-only fallback guard`);
    assert.ok(patched.includes("(0,J.jsx)(__T3ContextBreakdownSidebar,{usage:e.usage.contextWindow,environmentId:e.environmentId,threadId:e.threadId})"), `${label}: sidebar replacement missed`);
    assert.ok(patched.includes("__T3RollNum,{value:avgTpsNum}"), `${label}: missing rolling number for avg tok/s`);
    assert.ok(!patched.includes("t3-tel-speed-trigger") && !patched.includes("aria-expanded"), `${label}: collapse/expand toggle should be removed`);
    assert.ok(!patched.includes('(zh?"最近 ":"last ")+latestTpsNum'), `${label}: ambiguous inline latest label should be removed`);
    assert.ok(!patched.includes("t3-ctx-compact-btn") && !patched.includes("一键压缩"), `${label}: one-click compact button should be removed`);
  }

  const assets = buildInjectedAssets("zh");
  assert.ok(!assets.runtimeJsText.includes("triggerCompact"), "runtime should not expose removed triggerCompact");
  assert.ok(!assets.cssText.includes(".t3-ctx-compact-btn"), "css should not contain removed compact button styles");
  assert.ok(!assets.cssText.includes("calc(100% + 10px)"), "css must not use negative-margin width expansion inside ScrollArea");
  assert.ok(!assets.cssText.includes(".t3-tel-speed-trigger"), "css should not contain removed speed trigger styles");
  assert.ok(assets.cssText.includes(".t3-roll-sfx {\n  white-space: pre;\n}"), "css should preserve leading space in rolling number suffix");
  assert.ok(assets.cssText.includes(".t3-tel-speed-kpi-grid"), "css should style 3-col KPI grid");
  assert.ok(assets.cssText.includes(".t3-tel-spark-bar.is-latest"), "css should style sparkbar latest bar");
});

test("server quota patches prevent v0.1.14 refreshUsage collision, stale sig deadlock, and geminiQuotaWindows loss", () => {
  const makeServerFixture = (withNativeRefresh) => `
const makeAntigravityProvider = fn("makeAntigravityProvider")(function* (settings, options) {
\tconst getSnapshot = get$7(metadata).pipe(flatMap((state) => options.stampIdentity(state.draft)));
\t${withNativeRefresh ? 'const refreshUsage = fn("AntigravityProvider.refreshUsage")(function* (throttled = false) {\n\t\tif (!options.probeUsage) return;\n\t});' : ""}
\tconst managed = yield* makeManagedServerProvider({
\t\tgetSettings: succeed(settings),
\t\tenrichSnapshot: ({ publishSnapshot }) => merge$2(changes$1(metadata)).pipe(runForEach((state) => options.stampIdentity(state.draft).pipe(flatMap(publishSnapshot))))
\t});
\tconst clearAccountMetadata = fn("AntigravityProvider.clearAccountMetadata")(function* () {
\t\tif (!settings.enabled) return;
\t\tconst x = { supportsTextGeneration: false };
\t});
});
const provider = yield* makeAntigravityProvider(settings, {
\tenvironment: processEnvironment,
});
`;

  const v14Patched = patchServerBundle(makeServerFixture(true));
  assert.ok(
    v14Patched.includes('const refreshUsage = fn("AntigravityProvider.refreshUsage")(function* (throttled = false) {\n\t\treturn;'),
    "v0.1.14 native refreshUsage must be short-circuited",
  );
  assert.ok(!v14Patched.includes("__t3AgyLastWindowsSig"), "stale closure sig cache must be removed");
  assert.ok(v14Patched.includes("if (sig === __t3QuotaSig(prevLim)) return void_;"), "must compare against live draft.usageLimits");
  assert.ok(v14Patched.includes("__t3AgyGeminiFailStreak"), "must retain geminiQuotaWindows across transient Hub blips");

  const v13Patched = patchServerBundle(makeServerFixture(false));
  assert.ok(v13Patched.includes("quotaFromProviderDraft: true"), "v0.1.13 server patch must still apply cleanly");
  assert.ok(v13Patched.includes("__t3AgyGeminiFailStreak"), "v0.1.13 must include geminiQuotaWindows retention");

  const runtimeLayerFixture = `
function resolveUsageLimitsAfterProbe(input) {
\tconst { published, probed } = input;
\tif (probed?.unavailable?.reason === "probeFailed" && published && !published.unavailable) return published;
\tif (published && probed && !published.unavailable && !probed.unavailable && Date.parse(published.checkedAt) > Date.parse(probed.checkedAt)) return {
\t\t...probed,
\t\tcheckedAt: published.checkedAt,
\t\twindows: published.windows
\t};
\treturn probed;
}
const merged = withUsageLimits({ ...nextSnapshot }, state.snapshot.usageLimits);
if (state.published && equals(state.snapshot, merged)) return [null, state];
`;
  const patchedRuntime = patchQuotaPublisherBundle(runtimeLayerFixture);
  assert.ok(patchedRuntime.includes("input.quotaFromProviderDraft ? nextSnapshot.usageLimits"), "must preserve draft quota publish hook");
  const resolveFn = vm.runInNewContext(
    patchedRuntime.slice(0, patchedRuntime.indexOf("const merged =")) + "\nresolveUsageLimitsAfterProbe",
  );
  const mergedLimits = resolveFn({
    published: {
      checkedAt: "2026-12-07T02:05:00.000Z",
      windows: [{ id: "gemini-session", usedPercent: 10 }],
      geminiQuotaWindows: [{ id: "gemini-weekly", usedPercent: 20 }],
    },
    probed: {
      checkedAt: "2026-12-07T02:00:00.000Z",
      windows: [{ id: "gemini-5h", usedPercent: 12 }],
    },
  });
  assert.equal(mergedLimits.windows[0].id, "gemini-session");
  assert.equal(mergedLimits.geminiQuotaWindows?.[0]?.id, "gemini-weekly");
});

test("client __t3StabilizeQuotaProviders prevents transient disappearance while evicting on logout, disable, or probeFailed", () => {
  const fixture = `
    var X=(0,R.memo)(function(e){let t=(0,Q.c)(2),{activeThreadEnvironmentId:a}=e;return ${JSON.stringify("x".repeat(160))}});
    var C=(0,R.memo)(function(p){let t=(0,Q.c)(4),{composerDraftTarget:d,routeThreadRef:r,activeThread:at,activeThreadRuns:rn,phase:ph,z:z1}=p;return (0,J.jsx)("div",{children:(0,J.jsxs)("form",{"data-chat-composer-form":"true",...x,children:[h,(0,J.jsx)("div",{className:"relative",children:(0,J.jsx)(M.Main,{children:(0,J.jsx)("div",{children:null})})})]})});});
    function View(e){let td=e.td,rn={activeThreadRuns:td?.runs??[]};const top=(0,J.jsx)(X,{activeThreadEnvironmentId:e.environmentId,activeThreadId:e.id,x:1});const comp=(0,J.jsx)(C,{canOperateThread:!0,routeThreadRef:e.ref,activeThread:e.at});const u={usage:{providerInstanceId:pid,providers:provs,sources:srcs,contextWindow:cw}};const side=[{usage:n.usage?(0,J.jsx)(OG,{...e.usage,environmentId:e.environmentId}):null,context:n.context&&e.usage.contextWindow?(0,J.jsx)(jG,{usage:e.usage.contextWindow}):null}];return [top,comp,u,side]}
  `;
  const patched = patchChatTopbarBundle(fixture);
  const start = patched.indexOf("const __T3_LAST_QUOTA_CACHE=");
  const end = patched.indexOf("function __T3RollNum(", start);
  assert.ok(start !== -1 && end > start, "missing __t3StabilizeQuotaProviders helper");
  const stabilize = vm.runInNewContext(patched.slice(start, end) + "\n__t3StabilizeQuotaProviders");

  const validLimits = {
    checkedAt: "2026-12-07T02:00:00.000Z",
    windows: [{ id: "gemini-session", usedPercent: 15 }],
    geminiQuotaWindows: [{ id: "gemini-weekly", usedPercent: 20 }, { id: "gemini-5h", usedPercent: 5 }],
  };
  const baseProv = { instanceId: "agy-1", driver: "antigravity", enabled: true, auth: { status: "authenticated" } };

  // 1. Seed cache with valid snapshot
  const r1 = stabilize([{ ...baseProv, usageLimits: validLimits }], 1_000_000);
  assert.equal(r1[0].usageLimits.geminiQuotaWindows.length, 2);

  // 2. Transient empty snapshot (e.g. server re-enrichment) keeps last-known-good quota
  const r2 = stabilize([{ ...baseProv, usageLimits: undefined }], 1_005_000);
  assert.equal(r2[0].usageLimits.geminiQuotaWindows.length, 2);

  // 3. Past 10-minute grace expires cleanly
  const rExpired = stabilize([{ ...baseProv, usageLimits: undefined }], 1_700_000);
  assert.equal(rExpired[0].usageLimits, undefined);

  // 4. Re-seed, then verify immediate eviction on sign-out, disable, and probeFailed
  stabilize([{ ...baseProv, usageLimits: validLimits }], 2_000_000);
  const rSignedOut = stabilize([{ ...baseProv, auth: { status: "unauthenticated" }, usageLimits: undefined }], 2_001_000);
  assert.equal(rSignedOut[0].usageLimits, undefined);

  stabilize([{ ...baseProv, usageLimits: validLimits }], 2_002_000);
  const rDisabled = stabilize([{ ...baseProv, enabled: false, usageLimits: undefined }], 2_003_000);
  assert.equal(rDisabled[0].usageLimits, undefined);

  stabilize([{ ...baseProv, usageLimits: validLimits }], 2_004_000);
  const rFail = stabilize([{ ...baseProv, usageLimits: { windows: [], unavailable: { reason: "probeFailed", message: "boom" } } }], 2_005_000);
  assert.equal(rFail[0].usageLimits.unavailable.reason, "probeFailed");
});

test("v0.1.15 minified Rolldown bundles patch cleanly across server, quota publisher, and topbar memo cache", () => {
  const minServerFixture = `const dummy=Ml({try:()=>new Promise((e,t)=>{})}),x=z(function*(){let[p,m,h]=yield*vf([a,b,c],{concurrency:\`unbounded\`});}),CE=Y4(\`GET\`,\`\${gT}/*\`,z(function*(){let e=yield*O2,t=mr(e);if(Cf(t))return d0(\`Bad Request\`,{status:400});let n=t.value.pathname.slice(\`\${gT}/\`.length),r=n.indexOf(\`/\`);return d0(\`Not Found\`,{status:404})})),wE=Y4(\`POST\`,\`\${Ao}/*\`,z(function*(){}));const routes=Zf(a,CE,wE,b);const s=M(()=>{o.signal.aborted||o.abort()});const fP=L(\`makeAntigravityProvider\`)(function*(e,t){let o={},s=yield*Eb({draft:o,authRevision:0}),b=L(\`AntigravityProvider.refreshUsage\`)(function*(e=!1){if(!t.probeUsage)return;yield*Pb(s,t=>({...t,draft:{...t.draft,usageLimits:e}}))}),x=z(function*(){let n=yield*wb(s);return n}),ne=L(\`AntigravityProvider.clearAccountMetadata\`)(function*(){if(yield*x,!e.enabled)return;return}),w=Y(null),T=yield*ws({resolveMaintenance:()=>w,getSettings:Y(e),enrichSnapshot:({publishSnapshot:e})=>Yg(Tb(s),x_(Xg,()=>wb(s))).pipe(dg(n=>t.stampIdentity(n.draft).pipe(H(e))))});return T});const run=z(function*(){let we=yield*_N({instanceId:e,makeRuntime:xe,onAuthenticated:(e,t)=>Eu(()=>De.onSignedIn).pipe(O(Ce(e,t))),onSignedOut:Eu(()=>De.onSignedOut),usesBrowser:!0}),Ee=yield*xP({profileDirectory:ne,authMethod:C.authMethod}),De=yield*fP(S,{environment:T});return De});`;
  const patchedSrv = patchServerBundle(minServerFixture);
  assert.ok(patchedSrv.includes("__t3CacheApiHandle"), "v0.1.15 serverCacheApi must match");
  assert.ok(patchedSrv.includes(",CE,__t3LayerCacheCleanRoute,wE,"), "v0.1.15 POST cache route must mount");
  assert.ok(patchedSrv.includes("__t3SnapshotAgyOAuth"), "v0.1.15 OAuth isolation must match");
  assert.ok(patchedSrv.includes("profileDirectory:ne,environment:T"), "v0.1.15 profileDirectory must pass into fP");
  assert.ok(patchedSrv.includes("AntigravityProvider.refreshUsage`)(function*(e=!1){return;"), "v0.1.15 refreshUsage must short-circuit");
  assert.ok(patchedSrv.includes("quotaFromProviderDraft:!0"), "v0.1.15 quotaFromProviderDraft must be enabled");
  assert.ok(patchedSrv.includes("__t3AgyQuotaLoop],{concurrency:\"unbounded\"}"), "v0.1.15 quota loop must merge into enrichSnapshot");
  assert.ok(patchedSrv.includes('__t3AgyState.lastLogSig="";'), "v0.1.15 clearAccountMetadata must reset caches");
  // Verify generated JS parses cleanly
  new Function(patchedSrv.replace(/\bexport\b/g, ""));

  const minRtFixture = `function resolveUsageLimitsAfterProbe(e){let{published:t,probed:n}=e;return n?.unavailable?.reason===\`probeFailed\`&&t&&!t.unavailable?t:t&&n&&!t.unavailable&&!n.unavailable&&!n.needsUsageAccess&&Date.parse(t.checkedAt)>Date.parse(n.checkedAt)?{...n,checkedAt:t.checkedAt,windows:t.windows}:n}const Pb=z(\`makeManagedServerProvider\`)(function*(e){let v=z(\`publishEnrichedSnapshot\`)(function*(e,t){let n=yield*Wh(l,n=>{if(n.enrichmentGeneration!==e)return[null,n];let r=withUsageLimits(n.usageAuthLabel===void 0?t:{...t,auth:{...t.auth,label:n.usageAuthLabel??void 0}},n.snapshot.usageLimits);return n.published&&Cl(n.snapshot,r)?[null,n]:[r,{...n,snapshot:r,published:!0}]});return n});return v});`;
  const patchedRt = patchQuotaPublisherBundle(minRtFixture);
  assert.ok(patchedRt.includes("const __t3QuotaFromDraft=Boolean(e.quotaFromProviderDraft);"), "v0.1.15 must capture outer param before shadowed e");
  assert.ok(patchedRt.includes("(__t3QuotaFromDraft?t.usageLimits:n.snapshot.usageLimits)"), "v0.1.15 publishEnrichedSnapshot must honor __t3QuotaFromDraft");
  const resolveV15 = vm.runInNewContext(
    patchedRt.slice(0, patchedRt.indexOf("const Pb=")) + "\nresolveUsageLimitsAfterProbe",
  );
  const mergedV15 = resolveV15({
    published: {
      checkedAt: "2026-12-08T04:05:00.000Z",
      windows: [{ id: "gemini-session", usedPercent: 12 }],
      geminiQuotaWindows: [{ id: "gemini-weekly", usedPercent: 25 }],
    },
    probed: {
      checkedAt: "2026-12-08T04:00:00.000Z",
      windows: [{ id: "gemini-5h", usedPercent: 10 }],
    },
  });
  assert.equal(mergedV15.geminiQuotaWindows?.[0]?.id, "gemini-weekly");

  const topbarV15 = `
    var X=(0,R.memo)(function(e){let n=(0,Q.c)(2),{activeThreadEnvironmentId:a}=e;return ${JSON.stringify("x".repeat(160))}});
    var TD=(0,R.memo)(function(p){let n=(0,Q.c)(4),{composerDraftTarget:d,routeThreadRef:r,activeThread:at,activeThreadRuns:rn,phase:ph,z:z1}=p;return (0,J.jsx)("div",{children:(0,J.jsxs)("form",{"data-chat-composer-form":"true",...x,children:[h,(0,J.jsx)("div",{className:"relative",children:(0,J.jsx)(M.Main,{children:(0,J.jsx)("div",{children:null})})})]})});});
    function View(e){let n=(0,Q.c)(600),td=e.td,E=e.ref,Zr=e.at,Q0;n[583]!==td?(Q0=Xd?(0,J.jsx)(TD,{canOperateThread:!0,routeThreadRef:E,activeThread:Zr,activeThreadRuns:td?.runs??[]}):null,n[583]=td):Q0=n[584];const top=(0,J.jsx)(X,{activeThreadEnvironmentId:e.environmentId,activeThreadId:e.id,x:1});const u={usage:{providerInstanceId:pid,providers:provs,sources:srcs,contextWindow:cw}};return [top,Q0,u]}
  `;
  const patchedTopbarV15 = patchChatTopbarBundle(topbarV15);
  assert.ok(patchedTopbarV15.includes("publishComposerLive"), "v0.1.15 non-t memo cache var (n[583]) must trigger publishComposerLive");
});

test("OAuth client extraction preserves binary index alignment, cross-pairs distant Go strings, and reuses fresh file access_token", async () => {
  const cid0 = "8843549" + "19052-" + "a".repeat(20) + ".apps." + "googleusercontent.com";
  const cid1 = "1071006" + "060591-" + "b".repeat(20) + ".apps." + "googleusercontent.com";
  const sec0 = "GOCS" + "PX-" + "0".repeat(28);
  const sec1 = "GOCS" + "PX-" + "1".repeat(28);
  // Simulate Go binary layout where secrets and client IDs sit >8KB apart
  const fakeBin = sec0 + "x".repeat(60) + sec1 + "y".repeat(12000) + cid0 + "z".repeat(60) + cid1;
  const binPath = "/tools/darwin-arm64/versions/rel-1/antigravity";

  // 1. Fresh access_token in antigravity-oauth-token succeeds without calling oauth2.googleapis.com/token
  let tokenCalls = 0;
  const fastLimits = await fetchAntigravityQuotaWithDiagnostics({
    profileDirectory: "/p/u/p/ag/inst1",
    toolsRoot: "/tools",
    platform: "darwin",
    arch: "arm64",
    nowMs: () => Date.parse("2026-12-09T08:00:00Z"),
    fs: {
      existsSync: fp => fp.endsWith("/antigravity-oauth-token"),
      readFileSync: () => JSON.stringify({
        token: {
          access_token: "ya29.fresh_test_access_token_1234567890",
          refresh_token: "1//test_refresh",
          expiry: "2026-12-09T09:00:00Z",
        },
      }),
    },
    cp: {},
    fetchImpl: async (url) => {
      if (url.endsWith("/token")) { tokenCalls += 1; return new Response(null, { status: 500 }); }
      if (url.endsWith(":loadCodeAssist")) return Response.json({ cloudaicompanionProject: "proj-1" });
      if (url.endsWith(":fetchAvailableModels")) return Response.json({ models: { "gemini-test": aggregate } });
      return Response.json({ groups: [{ buckets: [weekly, fiveHour] }] });
    },
  });
  assert.equal(tokenCalls, 0, "should reuse fresh access_token without OAuth refresh");
  assert.equal(fastLimits.unavailable, undefined);
  assert.equal(fastLimits.geminiQuotaWindows.length, 2);

  // 2. Expired file access_token -> binary scan pairs cid1 + sec1 (original index 1) on first try, and cross-pairs when swapped
  for (const [validCid, validSec] of [[cid1, sec1], [cid1, sec0]]) {
    const triedPairs = [];
    const caches = { tok: null, proj: null, meta: null };
    const refreshed = await fetchAntigravityQuotaWithDiagnostics({
      profileDirectory: "/p/u/p/ag/inst1",
      toolsRoot: "/tools",
      platform: "darwin",
      arch: "arm64",
      nowMs: () => Date.parse("2026-12-09T10:00:00Z"),
      caches,
      fs: {
        existsSync: fp => fp.endsWith("/antigravity-oauth-token") || fp.endsWith("/active.json") || fp === binPath,
        statSync: () => ({ isFile: () => true }),
        readFileSync: (fp) => {
          if (fp.endsWith("/active.json")) return JSON.stringify({ releaseId: "rel-1" });
          if (fp === binPath) return fakeBin;
          return JSON.stringify({
            token: {
              access_token: "ya29.expired_test_access_token_123456",
              refresh_token: "1//test_refresh",
              expiry: "2026-12-09T09:00:00Z",
            },
          });
        },
      },
      cp: {},
      fetchImpl: async (url, opts) => {
        if (url.endsWith("/token")) {
          const cid = opts.body.get("client_id");
          const sec = opts.body.get("client_secret");
          triedPairs.push([cid, sec]);
          if (cid === validCid && sec === validSec) {
            return Response.json({ access_token: "ya29.refreshed_ok", expires_in: 3600 });
          }
          return Response.json({ error: "invalid_client", error_description: "The provided client secret is invalid." }, { status: 401 });
        }
        if (url.endsWith(":loadCodeAssist")) return Response.json({ cloudaicompanionProject: "proj-1" });
        if (url.endsWith(":fetchAvailableModels")) return Response.json({ models: { "gemini-test": aggregate } });
        return Response.json({ groups: [{ buckets: [weekly, fiveHour] }] });
      },
    });
    assert.equal(refreshed.unavailable, undefined, `refresh should succeed for valid pair (${validCid.slice(0, 12)}, ${validSec.slice(0, 10)})`);
    assert.equal(caches.meta.id, validCid);
    assert.equal(caches.meta.s, validSec);
    if (validCid === cid1 && validSec === sec1) {
      assert.equal(triedPairs.length, 1, "original index-aligned non-8843549 pair (cid1, sec1) must be tried first");
    }
  }
});

test("auto-detects macOS scutil/env HTTPS proxy via pure-Node CONNECT tunnel and prioritizes last working host", async () => {
  const seenHosts = [];
  const caches = { tok: null, proj: null, meta: null };
  // 1. Verify host caching: first run succeeds on prod -> caches.host = "prod"; second run tries prod first
  for (let pass = 1; pass <= 2; pass += 1) {
    const res = await fetchAntigravityQuotaWithDiagnostics({
      profileDirectory: "/p/u/p/ag/inst1",
      caches,
      fs: {
        existsSync: fp => fp.endsWith("/acp_token.json"),
        readFileSync: () => JSON.stringify({
          client_id: "quota-test-client.apps.googleusercontent.com",
          client_secret: "test-client-secret",
          refresh_token: "test-refresh",
        }),
      },
      cp: {},
      fetchImpl: async (url) => {
        if (url.endsWith("/token")) return Response.json({ access_token: "test-tok", expires_in: 3600 });
        if (url.endsWith(":retrieveUserQuotaSummary")) return Response.json({ groups: [{ buckets: [weekly, fiveHour] }] });
        const host = new URL(url).hostname;
        if (url.endsWith(":loadCodeAssist") || url.endsWith(":fetchAvailableModels")) seenHosts.push(`${pass}:${host}`);
        if (host.includes("sandbox")) return new Response(null, { status: 403 });
        if (url.endsWith(":loadCodeAssist")) return Response.json({ cloudaicompanionProject: "p1" });
        return Response.json({ models: { "gemini-test": aggregate } });
      },
    });
    assert.equal(res.unavailable, undefined);
  }
  assert.equal(caches.host, "prod");
  assert.ok(seenHosts.some(h => h === "1:daily-cloudcode-pa.sandbox.googleapis.com"), "pass 1 tries sandbox first");
  assert.equal(
    seenHosts.filter(h => h.startsWith("2:")).every(h => h === "2:cloudcode-pa.googleapis.com"),
    true,
    "pass 2 goes straight to cached prod host without hitting sandbox",
  );

  // 2. Verify macOS scutil --proxy parsing & pure-Node CONNECT tunnel invocation (mocked http/tls/https)
  const connectCalls = [];
  const proxyCaches = { tok: null, proj: null, meta: null };
  const fakeSocket = { destroy() {} };
  const fakeTls = { on() {}, destroy() {} };
  const makeEmitter = () => {
    const listeners = {};
    return {
      on(ev, fn) { (listeners[ev] ||= []).push(fn); return this; },
      emit(ev, ...args) { for (const fn of listeners[ev] || []) fn(...args); },
      write() {},
      destroy() {},
      end() {},
    };
  };
  const proxied = await fetchAntigravityQuotaWithDiagnostics({
    profileDirectory: "/p/u/p/ag/inst1",
    platform: "darwin",
    env: {},
    caches: proxyCaches,
    fs: {
      existsSync: fp => fp.endsWith("/antigravity-oauth-token"),
      readFileSync: () => JSON.stringify({
        token: {
          access_token: "ya29.fresh_proxy_test_token_1234567890",
          refresh_token: "1//test_refresh",
          expiry: new Date(Date.now() + 3600_000).toISOString(),
        },
      }),
    },
    cp: {
      execFileSync: (bin, args) => {
        assert.ok(bin === "/usr/sbin/scutil" || bin === "scutil");
        assert.deepEqual(args, ["--proxy"]);
        return "<dictionary> {\n  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n  HTTPSPort : 7897\n}\n";
      },
    },
    http: {
      request(opts) {
        connectCalls.push({ host: opts.host, port: opts.port, method: opts.method, path: opts.path });
        const req = makeEmitter();
        req.end = () => queueMicrotask(() => req.emit("connect", { statusCode: 200 }, fakeSocket));
        return req;
      },
    },
    https: {
      Agent: class FakeAgent { constructor(o) { this.opts = o; } },
      request(opts, cb) {
        assert.equal(opts.socket, fakeSocket, "proxied https.request must pass CONNECT socket directly");
        assert.equal(opts.agent?.opts?.keepAlive, false, "proxied https.request must use keepAlive:false Agent");
        const req = makeEmitter();
        req.end = () => {
          const res = makeEmitter();
          res.statusCode = opts.hostname.includes("sandbox") ? 403 : 200;
          cb(res);
          const payload = opts.path.includes("loadCodeAssist")
            ? JSON.stringify({ cloudaicompanionProject: "proxy-proj" })
            : opts.path.includes("retrieveUserQuotaSummary")
              ? JSON.stringify({ groups: [{ buckets: [weekly, fiveHour] }] })
              : JSON.stringify({ models: { "gemini-test": aggregate } });
          queueMicrotask(() => {
            res.emit("data", Buffer.from(payload));
            res.emit("end");
          });
        };
        return req;
      },
    },
  });
  assert.equal(proxied.unavailable, undefined);
  assert.equal(proxyCaches.proxy?.val?.host, "127.0.0.1");
  assert.equal(proxyCaches.proxy?.val?.port, 7897);
  assert.ok(connectCalls.length >= 2 && connectCalls.every(c => c.method === "CONNECT" && c.port === 7897));
  assert.equal(proxied.geminiQuotaWindows.length, 2);
});
