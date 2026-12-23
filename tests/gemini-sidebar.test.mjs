import assert from "node:assert/strict";
import test from "node:test";
import {
  fetchAntigravityQuotaWithDiagnostics,
  buildInjectedAssets,
  patchChatLaneBundle,
  patchChatTopbarBundle,
  patchDesktopNotificationMainBundle,
  patchDesktopPreloadBundle,
  patchMainNotificationBundle,
  patchNotificationSettingsBundle,
  patchSettingsNotificationBundle,
  patchServerBundle,
  patchQuotaPublisherBundle,
  patchRouterViewTransitionBundle,
  patchSidebarFocusBundle,
  patchSidebarFocusSettingsBundle,
} from "../scripts/patch-asar.mjs";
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
    assert.ok(!patched.includes("t3-tel-spark"), `${label}: decorative mini sparkbars must be removed for Unslop editorial clarity`);
    assert.ok(patched.includes("__T3WarnIcon"), `${label}: monochrome linear warning SVG must replace emoji`);
    assert.ok(!patched.includes("⚠"), `${label}: raw warning emoji must not appear in patched telemetry JSX`);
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
  assert.ok(!assets.cssText.includes(".t3-tel-spark"), "css must not contain removed decorative sparkbar rules");
  assert.ok(assets.cssText.includes(".t3-tel-ctx-card,\n.t3-tel-speed-card"), "css should style right-sidebar context and speed as borderless editorial stat sections");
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

test("model picker quota matches Antigravity pools accurately, unifies warning thresholds, and hides unavailable quotas", () => {
  const runtime = buildInjectedAssets("zh").runtimeJsText;
  const start = runtime.indexOf("function toneForRemaining(");
  const end = runtime.indexOf("let __activePopover =", start);
  assert.ok(start !== -1 && end > start, "missing getProviderQuota helpers in runtime");
  const api = vm.runInNewContext(
    `const getLang=()=>"zh", fmtDurShort=()=>"2h", fmtDurLong=()=>"2 小时", computeBurnForecast=()=>null, translateWindowLabel=s=>s;\n` +
      runtime.slice(start, end) +
      `\n({ toneForRemaining, extractWindows, pickWindowForModel, getProviderQuota })`,
  );

  // 1. Unified thresholds: 30% is ok (not warn), 20% is warn, 10% is danger
  assert.equal(api.toneForRemaining(30), "ok");
  assert.equal(api.toneForRemaining(21), "ok");
  assert.equal(api.toneForRemaining(20), "warn");
  assert.equal(api.toneForRemaining(11), "warn");
  assert.equal(api.toneForRemaining(10), "danger");

  // 2. Antigravity dual pool: Gemini 90% vs Claude 5% must never cross-read
  const agyEntry = {
    driverKind: "antigravity",
    displayName: "Antigravity",
    enabled: true,
    usageLimits: {
      windows: [
        { id: "gemini-session", kind: "session", label: "Gemini", usedPercent: 10 },
        { id: "claude-session", kind: "session", label: "Claude", usedPercent: 95 },
      ],
    },
  };
  const gemQ = api.getProviderQuota(agyEntry, "antigravity/gemini-4-neon", Date.now());
  const claQ = api.getProviderQuota(agyEntry, "claude-opus-4-8", Date.now());
  assert.equal(gemQ.remaining, 90);
  assert.equal(gemQ.tone, "ok");
  assert.equal(gemQ.poolLabel, "Gemini 池");
  assert.equal(claQ.remaining, 5);
  assert.equal(claQ.tone, "danger");
  assert.equal(claQ.poolLabel, "Claude 池");

  // 3. Unavailable / disabled / unauthenticated entries return null (never stale 100%)
  assert.equal(
    api.getProviderQuota({ ...agyEntry, usageLimits: { unavailable: { reason: "probeFailed" }, windows: [{ id: "gemini-session", usedPercent: 0 }] } }, "gemini-4-neon", Date.now()),
    null,
  );
  assert.equal(api.getProviderQuota({ ...agyEntry, enabled: false }, "gemini-4-neon", Date.now()), null);
  assert.equal(api.getProviderQuota({ ...agyEntry, auth: { status: "unauthenticated" } }, "gemini-4-neon", Date.now()), null);
});

test("v0.1.16 bundles patch cleanly: ChatView fragment composer, Claude settingsBaseUrl, Antigravity usageAccess/Keychain, and burn windowDurationMins", () => {
  // 1. v0.1.16 ChatView composer form ending in `]}),` (wrapped in Fragment with sibling modal)
  const v16Topbar = [
    "function uN(e){return e.usageLimitsShowUsed}function originalQuota(){const a=Fc(uN),o=Xe();return a}",
    "var Gk=(0,Z.memo)(function(e){let t=(0,Q.c)(1260),{composerDraftTarget:a,routeThreadRef:f,activeThread:v,activeThreadRuns:y,phase:p,x:1}=e;",
    'let rm=(0,$.jsxs)(`form`,{"data-chat-composer-form":`true`,...cp,children:[lp,gp,(0,$.jsx)(`div`,{className:`relative`,children:(0,$.jsx)(`div`,{"data-chat-composer-main-surface":`true`,children:(0,$.jsxs)(`div`,{children:[Sp]})})})]}),im;',
    "return(0,$.jsxs)($.Fragment,{children:[rm,im]})});",
    "var xj=(0,Z.memo)(function(e){let t=(0,Q.c)(101),{activeThreadEnvironmentId:n}=e;return null});",
    "let a0,Dv;t[589]!==ws?(Dv=Yd?(0,$.jsx)(Gk,{canOperateThread:b,reportedModelSelection:Oe,routeThreadRef:w,activeThread:Xr,activeThreadRuns:K?.runs??eI}):null):Dv=t[590];",
    "const h=(0,$.jsx)(xj,{activeThreadEnvironmentId:Xr.environmentId,activeThreadId:Xr.id,usage:{providerInstanceId:gc,model:vc,providers:Vs,sources:Rs?.usageLimitSources??XF,contextWindow:El}});",
    "const s={usage:n.usage?(0,$.jsx)(nN,{...e.usage,environmentId:e.environmentId}):null,context:n.context&&e.usage.contextWindow?(0,$.jsx)(oN,{usage:e.usage.contextWindow}):null};",
  ].join("");
  const patchedV16Topbar = patchChatTopbarBundle(v16Topbar);
  assert.ok(patchedV16Topbar.includes("jsx)(__T3ComposerTelemetryStrip,"), "v0.1.16 composer strip must inject into fragment-wrapped form");
  assert.ok(patchedV16Topbar.includes("jsx)(__T3LedQuotaSidebar,"), "v0.1.16 right sidebar quota must inject");
  assert.ok(patchedV16Topbar.includes("jsx)(__T3ContextBreakdownSidebar,"), "v0.1.16 right sidebar context must inject");
  assert.ok(patchedV16Topbar.includes("publishComposerLive"), "v0.1.16 publishComposerLive must inject");

  // Render the injected components with a live copy of the upstream settings selector.
  const helpers = patchedV16Topbar.slice(patchedV16Topbar.indexOf("const __T3_DIGITS="));
  const settings = { usageLimitsShowUsed: false };
  const render = (type, props) => ({ type: type.name || type, ...props });
  const ctx = {
    Z: { useState: init => [typeof init === "function" ? init() : init, () => {}], useEffect() {}, useMemo: fn => fn() },
    $: { jsx: render, jsxs: render, Fragment: "fragment" }, Fc: select => select(settings), uN: e => e.usageLimitsShowUsed,
    __t3QuotaUi: {
      isZh: () => false,
      splitSidebarWindows: () => ({ inline: [[win]], sibling: [win] }),
      splitProviderWindows: () => ({ inline: [win], sibling: [] }),
      computeWindowGauge: () => ({ remaining: 70, used: 30, timeRemaining: 60, tone: "ok", paceTone: "fast" }),
    },
  };
  const win = { id: "session", usedPercent: 30 };
  const props = { providers: [{ instanceId: "test", usageLimits: { windows: [win] } }] };
  const components = vm.runInNewContext(helpers + "\n;[__T3LedQuotaSidebar,__T3ComposerTelemetryStrip]", ctx);
  for (const showUsed of [false, true, false]) {
    settings.usageLimitsShowUsed = showUsed;
    const pct = showUsed ? 30 : 70;
    const nodes = [];
    for (const component of components) JSON.stringify(component(props), (_, value) => {
      if (value?.type) nodes.push(value);
      return value;
    });
    assert.deepEqual(nodes.filter(x => x.type === "__T3RollNum").map(x => x.value), [pct, pct, pct]);
    assert.deepEqual(nodes.filter(x => x.type === "__T3WatchArc").map(x => x.remaining), [pct, pct]);
    assert.equal(nodes.filter(x => x.className?.includes("t3-tel-led-cell ")).length, pct / 5);
    assert.equal(nodes.find(x => x.className === "t3-tel-sib-bar").children.style.width, pct + "%");
    assert.ok(!nodes.some(x => x.className === "t3-tel-direction"));
    assert.ok(nodes.find(x => x.className === "t3-tel-window").title.includes(showUsed ? "Used" : "Left"));
    assert.equal(nodes.find(x => x.className === "t3-tel-rate").children, "Fast pace");
    assert.ok(!nodes.some(x => x.className?.includes("t3-tel-led-warn")));
    assert.equal(nodes.find(x => x.className === "t3-tel-pace-needle").style.left, showUsed ? "40%" : "60%");
  }

  // 2. v0.1.16 Server: Claude settingsBaseUrl??, makeRuntime onAuthorizationUrl guard, usageAccess gate, Keychain probeUsage fallback
  const v16Server = [
    'const z=(g)=>g;let C=g.settingsBaseUrl??(yield*Vo(e,r,s)).ANTHROPIC_BASE_URL??s.ANTHROPIC_BASE_URL,w=Vre(C)!==void 0,T=w?URL.parse(C?.trim()??``)?.origin:void 0;ee=g.usageCheckedAt??c,te=g.usage?x:y,ne=null;const cl={usageLimits:ne?{...te,resetCredits:ne}:te};',
    'const sync=f=>({pipe:()=>f});sync(()=>{e.signal});const profile={profileDirectory:ne,authMethod:a};',
    'let we=yield*QM({instanceId:e,makeRuntime:xe,onAuthenticated:(e,t)=>ju(()=>De.onSignedIn).pipe(O(Ce(e,t))),onSignedOut:ju(()=>De.onSignedOut),x:1});',
    'const XN=L(`makeAntigravityProvider`)(function*(e,t){let s=yield*mk({draft:d0,authRevision:0}),c=z(function*(){yield*K6(s);yield*nb(s,x=>({...x,draft:{...x.draft}}))});',
    'let S=L(`AntigravityProvider.refreshUsage`)(function*(e=!1){if(!t.probeUsage||(yield*JN))return;if(!(yield*v))return yield*w;});',
    'let el=yield*MS({resolveMaintenance:rm,enrichSnapshot:({publishSnapshot:p})=>st.pipe(rf(x=>t.stampIdentity(x.draft).pipe(fm(p))))});return el;});',
    'const run=()=>{const tp=Tl({try:()=>new Promise((r)=>r())});const al=yield*hf([a],{concurrency:`unbounded`});const dp=yield*XN(s,{environment:T});};',
  ].join("");
  const patchedV16Srv = patchServerBundle(v16Server);
  assert.ok(patchedV16Srv.includes('id:"custom_api"'), "v0.1.16 Claude settingsBaseUrl custom_api must match");
  assert.ok(patchedV16Srv.includes("if(__ro&&__ro.onAuthorizationUrl)__t3PrepareAgySignIn()"), "v0.1.16 makeRuntime must not wipe tokens on sign-out");
  assert.ok(patchedV16Srv.includes("if(!(yield*v))return yield*w;"), "v0.1.16 quota poller must honor live usageAccess gate");
  assert.ok(patchedV16Srv.includes("yield*t.probeUsage"), "v0.1.16 quota poller must fall back to native Keychain probeUsage");

  // 3. Runtime: burn forecast converts windowDurationMins & exposes attachLiquidGlassDocument for pop-out windows
  const runtime = buildInjectedAssets("zh").runtimeJsText;
  assert.ok(runtime.includes("windowDurationMins"), "computeBurnForecast must support v0.1.16 windowDurationMins");
  assert.ok(runtime.includes("attachLiquidGlassDocument"), "runtime must expose attachLiquidGlassDocument for v0.1.16 pop-out windows");
});

test("quota pace and forecast stay separate from low balance warnings", () => {
  const runtime = buildInjectedAssets("zh").runtimeJsText;
  const durations = runtime.slice(runtime.indexOf("function fmtDurLong("), runtime.indexOf("function computeBurnForecast("));
  const gauge = runtime.slice(runtime.indexOf("function computeWindowGauge("), runtime.indexOf("function formatProbeFailure("));
  const compute = vm.runInNewContext(durations + gauge + "\ncomputeWindowGauge", { getLang: () => "zh" });
  const hour = 3600000;
  const read = (usedPercent, elapsed) => compute({
    kind: "session", usedPercent, windowDurationMins: 300, resetsAt: new Date(5 * hour).toISOString(),
  }, elapsed);
  const fast = read(25, hour / 2);
  assert.equal(fast.tone, "ok");
  assert.equal(fast.paceTone, "fast");
  assert.equal(fast.paceHint, "平均每小时消耗 50.0% · 预计 1小时30分 后用尽");
  assert.equal(read(25, 60000).paceHint, "");
  assert.equal(read(25, 2 * hour).paceHint, "平均每小时消耗 12.5%");
  assert.equal(read(82, 4 * hour).tone, "warn");
  assert.equal(read(92, 4 * hour).tone, "danger");
  assert.equal(read(100, 5 * hour).paceHint, "");
});

test("center the shared chat lane between sidebars without changing narrow or preview placement", () => {
  const src = 'function lane({container:e,preview:t,padding:n=48,maxChatWidth:r=768,maxHtmlPreviewWidth:i=r,minChatWidth:a=640,composerHeight:o=0,detailsCard:s=null,findBar:c=null}){let l=Math.max(0,Math.min(r,e.width-n*2)),u=s?s.left-32:e.width-n,d=Math.max(0,Math.min(l,u-n)),f=(e.width-d)/2,p=Math.max(n,Math.min(f,u-d)),m={left:p,width:d,insetStart:0,insetEnd:Math.max(0,e.width-p*2-d)};return m}';
  const patched = patchChatLaneBundle(src);
  assert.equal(patchChatLaneBundle(patched), patched);
  const lane = vm.runInNewContext(patched + ";lane");
  const original = vm.runInNewContext(src + ";lane");
  for (const width of [1080, 1260, 1588, 2016]) {
    const left = width - 292;
    const opts = { container: { width }, detailsCard: { left }, maxChatWidth: 864 };
    const chat = lane(opts);
    assert.equal(chat.left * 2 + chat.width, left);
    assert.equal(chat.insetEnd, width - left);
    assert.ok(chat.width <= 864 && chat.left >= 48);
    opts.preview = {};
    assert.deepEqual({ ...lane(opts) }, { ...original(opts) });
  }
  for (const width of [360, 840, 1600]) {
    const opts = { container: { width }, maxChatWidth: 864 };
    assert.deepEqual({ ...lane(opts) }, { ...original(opts) });
  }
});

test("Project Focus Sidebar patches default boringSidebarEnabled, native updater bridge, and focus toolbar cleanly", () => {
  // 1. Settings schema default + persistent updater bridge
  const settingsSrc =
    "const cfg={boringSidebarEnabled:R.pipe(W(M(!1)))};" +
    "function r6n(e,t=t6n){let n=m$!==`ready`||q3n>0;return n6n(async()=>{await t(e)}).catch(e=>{console.error(`${V3n} persist failed`,{operation:`persist`,...zM(e)})})}";
  const patchedSettings = patchSidebarFocusSettingsBundle(settingsSrc);
  assert.ok(patchedSettings.includes("boringSidebarEnabled:R.pipe(W(M(!0)))"), "boringSidebarEnabled must default to true");
  assert.ok(patchedSettings.includes("globalThis.__t3NativeUpdateSettings=r6n;"), "native settings updater must be exposed");
  assert.equal(patchSidebarFocusSettingsBundle(patchedSettings), patchedSettings, "settings patch must be idempotent");

  // 2. Main sidebar focus toolbar + live/groups filtering + fold-all
  const mainSrc = [
    "function RN(e){return e.boringSidebarEnabled}",
    "const s1=o&&!r.group&&Vl(n)?`working`:`active`;",
    "const s2=u?Nf(o.map(e=>({...e,lastVisitedAt:1}))):null;",
    "const s3={orderedThreadKeys:H.map(pM),threadByKey:new Map};",
    "let de=Gs(RN),[ze,Be]=(0,Z.useState)(``),[Ve,He]=(0,Z.useState)(null);",
    "let {pinnedThreads:Tn,draggableThreadKeys:En,activeThreads:On,workingThreads:kn,projectFolders:Gn,toggleProjectFolder:Kn,toggleProjectFolderShowAll:qn,threadByKey:Qn,sectionByThreadKey:tr,x:1}=_M();",
    "let {outlines:xr,groupOutlines:Sr,groupOutlinesByGroup:Cr}=dk();",
    "let Qo=(()=>{let a=[];for(let e of Gn){for(let r of e.threads)a.push(t(r,`active`,n));}switch(m){case`settled-placeholder`:a.push((0,Q.jsx)(Xj,{marker:`settled-placeholder`},`settled-placeholder`))}return a})(),z=1;",
    "return (0,Q.jsx)(L_,{fixedHeader:(0,Q.jsx)(Qg,{className:`z-[1]`,children:(0,Q.jsx)(lj,{hasProjects:!0,isSearching:Rt,onClearSearch:xi})})});",
  ].join("");
  const patchedMain = patchSidebarFocusBundle(mainSrc);
  assert.ok(patchedMain.includes('"z-[1] t3-sb-hdr-row"'), "single-row header wrapper must be injected");
  assert.ok(!patchedMain.includes("__t3SbFilter"), "redundant All/Live filter chips must not be injected");
  assert.ok(patchedMain.includes('"t3-sb-shelf"'), "pinned & active Glass shelf must be injected");
  assert.ok(patchedMain.includes('"t3-sb-shelf-pin"') && !patchedMain.includes("📌"), "monochrome SVG pin must replace emoji");
  assert.ok(patchedMain.includes('"t3-sb-fold-btn"'), "collapse-all button must live inside Projects header");
  assert.ok(patchedMain.includes('"t3-sb-sec-projects"') && patchedMain.includes('"t3-sb-sec-solo"'), "4-tier Projects and Standalone sections must be injected");
  assert.ok(patchedMain.includes("glass-sidebar-focus-seeded-v1"), "one-time Project Focus auto-seed must be present");
  assert.ok(patchedMain.includes("jsx)(__T3SidebarFocusBar,{"), "inline view switcher must mount inside fixedHeader");
  assert.ok(patchedMain.includes("globalThis.__t3NativeUpdateSettings({boringSidebarEnabled:Boolean(__next)})"), "view switcher must call native updater");
  assert.equal(patchSidebarFocusBundle(patchedMain), patchedMain, "sidebar focus patch must be idempotent");
});

test("Codex right sidebar groups weekly + 5-hour windows in one LED card for active and inactive providers and preserves weekly across sparse updates", () => {
  const api = sidebarApi();
  const ids = split => Array.from(split.inline, group => Array.from(group, w => w.id));
  const primary = { id: "primary", kind: "session", label: "Session", windowDurationMins: 300, usedPercent: 12, resetsAt: "2026-12-14T08:00:00Z" };
  const secondary = { id: "secondary", kind: "weekly", label: "Weekly", windowDurationMins: 10080, usedPercent: 28, resetsAt: "2026-12-20T08:00:00Z" };
  const individual = { id: "individual", kind: "monthly", label: "Monthly credit limit", usedPercent: 5 };

  const codex = { driver: "codex", usageLimits: { windows: [primary, secondary] } };
  // Both active (maxInline=2) and inactive (maxInline=1) group [weekly, session] in a single card
  assert.deepEqual(ids(api.splitSidebarWindows(codex, "gpt-5.4", 2)), [["secondary", "primary"]]);
  assert.deepEqual(ids(api.splitSidebarWindows(codex, null, 1)), [["secondary", "primary"]]);
  assert.deepEqual(api.splitSidebarWindows(codex, null, 1).sibling, []);
  // Bottom composer bar (splitProviderWindows) remains untouched (session first, maxInline respected)
  assert.deepEqual(Array.from(api.splitProviderWindows(codex, null, 1).inline, w => w.id), ["primary"]);

  // Extra monthly credit limit stays in sibling while [weekly, session] stay grouped inline
  const codexWithExtra = { driver: "codex", usageLimits: { windows: [primary, secondary, individual] } };
  assert.deepEqual(ids(api.splitSidebarWindows(codexWithExtra, null, 1)), [["secondary", "primary"]]);
  assert.deepEqual(api.splitSidebarWindows(codexWithExtra, null, 1).sibling.map(w => w.id), ["individual"]);

  // Weekly-only and session-only snapshots degrade gracefully
  const weeklyOnly = { driver: "codex", usageLimits: { windows: [secondary] } };
  assert.deepEqual(ids(api.splitSidebarWindows(weeklyOnly, null, 1)), [["secondary"]]);
  const sessionOnly = { driver: "codex", usageLimits: { windows: [primary] } };
  assert.deepEqual(ids(api.splitSidebarWindows(sessionOnly, null, 1)), [["primary"]]);

  // Sparse rolling update: __t3StabilizeQuotaProviders preserves non-expired cached weekly window
  const stabFixture = patchChatTopbarBundle(`
    var X=(0,R.memo)(function(e){let t=(0,Q.c)(2),{activeThreadEnvironmentId:a}=e;return ${JSON.stringify("x".repeat(160))}});
    var C=(0,R.memo)(function(p){let t=(0,Q.c)(4),{composerDraftTarget:d,routeThreadRef:r,activeThread:at,activeThreadRuns:rn,phase:ph,z:z1}=p;return (0,J.jsx)("div",{children:(0,J.jsxs)("form",{"data-chat-composer-form":"true",...x,children:[h,(0,J.jsx)("div",{className:"relative",children:(0,J.jsx)(M.Main,{children:(0,J.jsx)("div",{children:null})})})]})});});
    function View(e){let td=e.td,rn={activeThreadRuns:td?.runs??[]};const top=(0,J.jsx)(X,{activeThreadEnvironmentId:e.environmentId,activeThreadId:e.id,x:1});const comp=(0,J.jsx)(C,{canOperateThread:!0,routeThreadRef:e.ref,activeThread:e.at});const u={usage:{providerInstanceId:pid,providers:provs,sources:srcs,contextWindow:cw}};const side=[{usage:n.usage?(0,J.jsx)(OG,{...e.usage,environmentId:e.environmentId}):null,context:n.context&&e.usage.contextWindow?(0,J.jsx)(jG,{usage:e.usage.contextWindow}):null}];return [top,comp,u,side]}
  `);
  const fnStart = stabFixture.indexOf("const __T3_LAST_QUOTA_CACHE=");
  const fnEnd = stabFixture.indexOf("function __T3RollNum(", fnStart);
  assert.ok(fnStart !== -1 && fnEnd > fnStart, "stabilizer block must exist");
  const stab = vm.runInNewContext(stabFixture.slice(fnStart, fnEnd) + "\n__t3StabilizeQuotaProviders");
  const t0 = Date.parse("2026-12-14T04:00:00Z");
  const fullProv = { instanceId: "codex-1", driver: "codex", enabled: true, auth: { status: "authenticated" }, usageLimits: { windows: [primary, secondary] } };
  assert.equal(stab([fullProv], t0)[0].usageLimits.windows.length, 2);

  // Sparse update omits secondary weekly window within 10-minute grace window -> preserved
  const sparseProv = { ...fullProv, usageLimits: { windows: [primary] } };
  const merged = stab([sparseProv], t0 + 60_000)[0];
  assert.deepEqual(Array.from(merged.usageLimits.windows, w => w.id), ["primary", "secondary"]);

  // Expired weekly resetsAt -> NOT resurrected
  const expiredWeekly = { ...secondary, resetsAt: "2026-12-14T04:01:00Z" };
  stab([{ ...fullProv, instanceId: "codex-2", usageLimits: { windows: [primary, expiredWeekly] } }], t0);
  const afterReset = stab([{ ...fullProv, instanceId: "codex-2", usageLimits: { windows: [primary] } }], t0 + 120_000)[0];
  assert.deepEqual(Array.from(afterReset.usageLimits.windows, w => w.id), ["primary"]);

  // Logout / probeFailed still evicts cache immediately
  const loggedOut = stab([{ ...fullProv, auth: { status: "unauthenticated" }, usageLimits: { windows: [] } }], t0 + 120_000)[0];
  assert.equal(loggedOut.usageLimits.windows.length, 0);
});

test("Antigravity model catalog guards preserve existing models on degraded empty session/resume and configOptions updates", () => {
  const srvFixture = `
let te=L(\`AntigravityProvider.onSessionStarted\`)(function*(n,r,i){
  let a=i?.resumed!==!0;
  let w=G6(s,e=>{
    let{message:i,...s}=e.draft,y={authRevision:e.authRevision+1,draft:{...s,installed:!0,status:\`ready\`,auth:{status:\`authenticated\`,email:v},checkedAt:m,models:buildAntigravityModelsFromSession(n.sessionSetupResult,u,{defaultModel:d,authoritative:a}),supportedRuntimeModes:g,supportsTextGeneration:p,...isOtherAccount(s.auth.email,v)?{usageLimits:void 0}:{}}};
    return[s.supportedRuntimeModes,y]
  });
  return w;
}),ne=L(\`AntigravityProvider.onConfigOptionsUpdated\`)(function*(e,t){
  let n=t?.fromCatalogProbe===!0;
  observeThinkingLevels(e,n);
  let r=buildAntigravityModelsFromSession({configOptions:e},u,{defaultModel:d,authoritative:n});
  yield*eb(s,e=>e.draft.auth.status!==\`authenticated\`||vu(e.draft.models,r)?yd():du({...e,draft:{...e.draft,models:r}}))
});
`;
  const patchedSrv = patchServerBundle(srvFixture);
  assert.ok(patchedSrv.includes("__t3AgyM"), "onSessionStarted empty-model guard must apply");
  assert.ok(patchedSrv.includes("__t3AgyCfgGuard"), "onConfigOptionsUpdated empty-model guard must apply");
  assert.equal(patchServerBundle(patchedSrv), patchedSrv, "server model guards must be idempotent");

  // Execute patched onSessionStarted & onConfigOptionsUpdated in a lightweight sandbox
  let updatedCount = 0;
  const ctx = {
    L: () => (fn) => fn,
    G6: (_s, updater) => updater,
    s: null,
    u: new Map(),
    d: "gemini-4-neon",
    m: "2026-12-14T09:28:24.000Z",
    g: ["full-access"],
    p: true,
    v: "user@example.com",
    observeThinkingLevels: () => {},
    isOtherAccount: (a, b) => Boolean(a && b && a !== b),
    buildAntigravityModelsFromSession: (res) => res._models ?? [],
    vu: () => false,
    yd: () => "noop",
    du: (x) => x,
    eb: (_s, fn) => {
      updatedCount += 1;
      return [fn];
    },
  };
  const { te, ne } = vm.runInNewContext(`${patchedSrv}\n({ te, ne })`, ctx);

  const existingModels = [{ slug: "gemini-4-neon", name: "Gemini 4 Neon" }];
  const existingState = {
    authRevision: 1,
    draft: { auth: { status: "authenticated", email: "user@example.com" }, models: existingModels, supportedRuntimeModes: ["full-access"] },
  };

  // 1. Degraded session/resume returning [] on same account preserves existingModels
  const updaterEmpty = te({ sessionSetupResult: { _models: [] } }, null, { resumed: true }).next().value;
  const [, nextEmpty] = updaterEmpty(existingState);
  assert.deepEqual(nextEmpty.draft.models, existingModels);

  // 2. Normal session returning fresh non-empty models replaces existingModels
  const freshModels = [{ slug: "gemini-4-carbon", name: "Gemini 4 Carbon" }];
  const updaterFresh = te({ sessionSetupResult: { _models: freshModels } }, null, { resumed: false }).next().value;
  const [, nextFresh] = updaterFresh(existingState);
  assert.deepEqual(nextFresh.draft.models, freshModels);

  // 3. Switching Google account with empty models does NOT bleed old account's models
  ctx.v = "other@example.com";
  const updaterOther = te({ sessionSetupResult: { _models: [] } }, null, { resumed: false }).next().value;
  const [, nextOther] = updaterOther(existingState);
  assert.deepEqual(nextOther.draft.models, []);

  // 4. onConfigOptionsUpdated returning [] short-circuits before calling eb
  updatedCount = 0;
  const genEmptyCfg = ne([], {});
  assert.equal(genEmptyCfg.next().done, true);
  assert.equal(updatedCount, 0);

  // 5. onConfigOptionsUpdated returning non-empty models proceeds to update
  ctx.buildAntigravityModelsFromSession = () => freshModels;
  const genValidCfg = ne([{ id: "model" }], {});
  genValidCfg.next();
  assert.equal(updatedCount, 1);

  // 6. runtimeLayer mergeProviderModels retains cached models even when status:"ready" + models:[]
  const rtFixture = `
const shouldRetainMissingProviderModels = () => false;
const hasModelCapabilities = () => true;
const retainSelectDefaults = (a) => a;
const mergeProviderModels=(e,t,n)=>{let r=shouldRetainMissingProviderModels(e),i=new Set(e.updateRequiredModels?.map(e=>e.slug)),a=new Set(e.subProviders?.flatMap(e=>e.unavailableReason===void 0?[]:[e.name])),o=t.filter(e=>!e.isCustom&&!i.has(e.slug)&&!a.has(e.subProvider??\`\`));if(r&&n.length===0&&o.length>0)return o;let s=new Map(t.map(e=>[e.slug,e])),l=n.length>0&&!n.some(e=>e.isDefault===!0),u=n.map(e=>{let t=s.get(e.slug);if(!t)return e;return e}),d=new Set(n.map(e=>e.slug));return r?[...u,...o.filter(e=>!d.has(e.slug))]:u};
`;
  const patchedRt = patchQuotaPublisherBundle(rtFixture);
  assert.ok(patchedRt.includes("__t3AgyRetainModels"), "mergeProviderModels Antigravity guard must apply");
  assert.equal(patchQuotaPublisherBundle(patchedRt), patchedRt, "runtimeLayer model guard must be idempotent");
  const mergeProviderModels = vm.runInNewContext(`${patchedRt}\nmergeProviderModels`);

  const cached = [
    { slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false },
    { slug: "gemini-4-carbon", name: "Gemini 4 Carbon", isCustom: false },
  ];

  // Post-restart degraded resume: status ready + authenticated + models:[] -> retains cached
  assert.deepEqual(
    mergeProviderModels({ driver: "antigravity", enabled: true, installed: true, status: "ready", auth: { status: "authenticated" } }, cached, []),
    cached,
  );
  // Sign-out -> clears cleanly
  assert.deepEqual(
    mergeProviderModels({ driver: "antigravity", enabled: true, installed: true, status: "warning", auth: { status: "unauthenticated" } }, cached, []),
    [],
  );
  // Disabled -> clears cleanly
  assert.deepEqual(
    mergeProviderModels({ driver: "antigravity", enabled: false, installed: true, status: "disabled", auth: { status: "authenticated" } }, cached, []),
    [],
  );
  // Fresh non-empty catalog -> replaces cleanly (drops removed models)
  assert.deepEqual(
    mergeProviderModels({ driver: "antigravity", enabled: true, installed: true, status: "ready", auth: { status: "authenticated" } }, cached, [freshModels[0]]),
    [freshModels[0]],
  );
  // Non-antigravity driver -> untouched
  assert.deepEqual(
    mergeProviderModels({ driver: "codex", enabled: true, installed: true, status: "ready", auth: { status: "authenticated" } }, cached, []),
    [],
  );
});

test("Inspora sidebar glider uses sidebar-content layout offsets (immune to FLIP transforms) and ignores aria-hidden ghost clones", () => {
  const js = buildInjectedAssets("zh").runtimeJsText;
  const start = js.indexOf("function initInsporaSidebarGlider()");
  const end = js.indexOf("function initMicroMotionSuite(", start);
  assert.ok(start !== -1 && end > start, "initInsporaSidebarGlider block must exist in injected runtime");
  const gliderSrc = js.slice(start, end);

  // Minimal DOM harness reproducing ScrollArea viewport -> sidebar-content -> sidebar-group -> ul -> rows
  const rafQueue = [];
  const resObservers = [];
  const mutObservers = [];

  class FakeStyle {
    constructor() { this._map = new Map(); }
    setProperty(k, v) { this._map.set(k, String(v)); this[k] = String(v); }
    removeProperty(k) { this._map.delete(k); this[k] = ""; }
  }
  class FakeEl {
    constructor(tag, attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.attrs = new Map(Object.entries(attrs));
      this.children = [];
      this.parentNode = null;
      this.isConnected = true;
      this.style = new FakeStyle();
      this.className = "";
      this.offsetLeft = 0;
      this.offsetTop = 0;
      this.offsetWidth = 0;
      this.offsetHeight = 0;
      this.offsetParent = null;
      this.clientLeft = 0;
      this.clientTop = 0;
      this.scrollLeft = 0;
      this.scrollTop = 0;
      this._rect = { left: 0, top: 0, width: 0, height: 0 };
      this._listeners = new Map();
    }
    get firstChild() { return this.children[0] || null; }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    removeAttribute(k) { this.attrs.delete(k); }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(sel) {
      return sel.split(",").map(s => s.trim()).some(part => {
        if (part.startsWith(":scope > .")) return this.className.split(/\s+/).includes(part.slice(10));
        if (part.startsWith(".")) return this.className.split(/\s+/).includes(part.slice(1));
        const attrMatches = [...part.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
        if (attrMatches.length === 0) return false;
        return attrMatches.every(([, k, v]) => (v === undefined ? this.attrs.has(k) : this.attrs.get(k) === v));
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (node) => {
        for (const ch of node.children) {
          if (sel.startsWith(":scope > ")) {
            if (ch.matches(sel)) out.push(ch);
          } else {
            if (ch.matches(sel)) out.push(ch);
            visit(ch);
          }
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    getBoundingClientRect() { return this._rect; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const list = this._listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    }
  }

  const sidebar = new FakeEl("div", { "data-slot": "sidebar", "data-side": "left" });
  const viewport = new FakeEl("div", { "data-slot": "scroll-area-viewport" });
  const content = new FakeEl("div", { "data-slot": "sidebar-content" });
  const group = new FakeEl("div", { "data-sidebar": "group" });
  group.offsetLeft = 0;
  group.offsetTop = 8;
  group.offsetWidth = 240;
  group.offsetHeight = 400;
  group.offsetParent = content;

  // Exiting wD FLIP ghost clone placed BEFORE real active row in DOM order
  const ghostLi = new FakeEl("li", { "aria-hidden": "true", inert: "" });
  const ghostRow = new FakeEl("div", { "data-sidebar-row": "thread-1", "aria-current": "page" });
  ghostRow.offsetLeft = 24;
  ghostRow.offsetTop = 20;
  ghostRow.offsetWidth = 208;
  ghostRow.offsetHeight = 33;
  ghostRow.offsetParent = group;
  ghostLi.appendChild(ghostRow);

  // Real active row whose visual getBoundingClientRect is shifted -48px mid-FLIP animation,
  // while its true untransformed layout offsetTop is 116px (inside group at offsetTop=8 -> total y=124px)
  const activeLi = new FakeEl("li", { "data-thread-item": "thread-1" });
  const activeRow = new FakeEl("div", { "data-sidebar-row": "thread-1", "aria-current": "page" });
  activeRow.offsetLeft = 24;
  activeRow.offsetTop = 116;
  activeRow.offsetWidth = 208;
  activeRow.offsetHeight = 33;
  activeRow.offsetParent = group;
  activeRow._rect = { left: 24, top: 76, width: 208, height: 33 }; // mid-FLIP visual rect (wrong by -48px!)
  activeLi.appendChild(activeRow);

  group.appendChild(ghostLi);
  group.appendChild(activeLi);
  content.appendChild(group);
  viewport.appendChild(content);
  sidebar.appendChild(viewport);

  const flushRaf = () => {
    while (rafQueue.length) {
      const fn = rafQueue.shift();
      fn();
    }
  };

  const sandbox = {
    window: {
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
      cancelAnimationFrame: () => {},
      setTimeout: () => 1,
      clearTimeout: () => {},
      addEventListener: () => {},
    },
    document: {
      documentElement: { dataset: {} },
      querySelector: (sel) => (sidebar.matches(sel) ? sidebar : null),
      createElement: (tag) => new FakeEl(tag),
      addEventListener: () => {},
      fonts: null,
    },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; mutObservers.push(this); }
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.targets = []; resObservers.push(this); }
      observe(el) { this.targets.push(el); }
      disconnect() { this.targets = []; }
    },
  };

  vm.runInNewContext(`${gliderSrc}\ninitInsporaSidebarGlider();`, sandbox);
  flushRaf();

  // 1. Attached to sidebar-content (not scroll-area-viewport) and preserved group as firstChild
  assert.equal(content.getAttribute("data-t3-glider-ready"), "true");
  assert.equal(viewport.getAttribute("data-t3-glider-ready"), null);
  assert.equal(content.firstChild, group, "pills must be appended so [data-sidebar=group]:first-child stays intact");

  const activePill = content.querySelector(":scope > .t3-inspora-active-pill");
  assert.ok(activePill, "active pill must be mounted inside sidebar-content");

  // 2. Ignored aria-hidden ghostRow (y=28) AND ignored mid-FLIP getBoundingClientRect (y=76);
  //    locked onto true layout coordinate y = group.offsetTop(8) + activeRow.offsetTop(116) = 124.0px
  assert.equal(activePill.style.transform, "translate3d(24.0px,124.0px,0)");
  assert.equal(activePill.style.width, "208.0px");
  assert.equal(activePill.style.height, "33.0px");
  assert.equal(activePill.style.opacity, "1");

  // 3. Working Shelf card inserted above pushes activeRow down by 72px -> ResizeObserver on sidebar-content re-syncs
  activeRow.offsetTop = 188;
  assert.ok(resObservers.some(o => o.targets.includes(content)), "ResizeObserver must observe sidebar-content");
  for (const o of resObservers) if (o.targets.includes(content)) o.cb();
  flushRaf();
  assert.equal(activePill.style.transform, "translate3d(24.0px,196.0px,0)");
});

test("initMicroMotionSuite fixes popover scale(0.94) glider shrink, virtual row scroll ghosting, and Enter autocomplete misfire", () => {
  const assets = buildInjectedAssets("zh");
  const startIdx = assets.runtimeJsText.indexOf("function initMicroMotionSuite(");
  const endIdx = assets.runtimeJsText.indexOf("let __t3RuntimeBooted = false;", startIdx);
  assert.ok(startIdx > 0 && endIdx > startIdx, "initMicroMotionSuite must exist in runtimeJsText");
  const motionSrc = assets.runtimeJsText.slice(startIdx, endIdx);

  // Zero UI emoji check across injected runtime
  for (const bannedEmoji of ["🧹", "✨", "🛑", "✅", "⚡", "🔥"]) {
    assert.ok(!assets.runtimeJsText.includes(bannedEmoji), `runtimeJsText must not contain UI emoji ${bannedEmoji}`);
  }

  const rafQueue = [];
  const docListeners = new Map();
  const makeStyle = () => {
    const props = {};
    const priorities = {};
    return {
      transform: "",
      width: "",
      height: "",
      opacity: "",
      position: "relative",
      _snapImportantCount: 0,
      setProperty(k, v, prio) {
        props[k] = v;
        priorities[k] = prio || "";
        if (k === "transition" && v === "none" && prio === "important") this._snapImportantCount += 1;
      },
      removeProperty(k) {
        delete props[k];
        delete priorities[k];
      },
      getPropertyPriority(k) {
        return priorities[k] || "";
      },
    };
  };

  class NodeEl {
    constructor(tag, attrs = {}) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.attrs = { ...attrs };
      this.dataset = {};
      this.className = attrs.class || "";
      this.style = makeStyle();
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this.isConnected = true;
      this.disabled = Boolean(attrs.disabled);
      this.offsetLeft = 0;
      this.offsetTop = 0;
      this.offsetWidth = 100;
      this.offsetHeight = 28;
      this.clientLeft = 0;
      this.clientTop = 0;
      this.scrollLeft = 0;
      this.scrollTop = 0;
      this.offsetParent = null;
      this._rect = { left: 0, top: 0, width: 100, height: 28 };
      this._listeners = new Map();
    }
    get firstChild() { return this.children[0] || null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k); }
    removeAttribute(k) { delete this.attrs[k]; }
    appendChild(c) {
      c.parentNode = this;
      c.parentElement = this;
      this.children.push(c);
      return c;
    }
    insertBefore(c, ref) {
      c.parentNode = this;
      c.parentElement = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i >= 0) this.children.splice(i, 0, c);
      else this.children.push(c);
      return c;
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    getBoundingClientRect() { return this._rect; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener() {}
    dispatch(type, ev = {}) {
      for (const fn of this._listeners.get(type) || []) fn({ target: this, ...ev });
    }
    matches(sel) {
      if (sel.includes(",")) return sel.split(",").some(s => this.matches(s.trim()));
      if (sel === '[data-model-picker-content]') return this.attrs["data-model-picker-content"] === "true";
      if (sel === '[data-slot="combobox-list"]') return this.attrs["data-slot"] === "combobox-list";
      if (sel === '[role="option"]') return this.attrs.role === "option";
      if (sel === 'button[aria-pressed="true"]') return this.tagName === "BUTTON" && this.attrs["aria-pressed"] === "true";
      if (sel === '[data-slot="composer-host"]') return this.attrs["data-slot"] === "composer-host";
      if (sel === '[data-chat-composer-footer="true"] button[type="submit"]') return this.attrs.type === "submit";
      if (sel === '[role="listbox"]') return this.attrs.role === "listbox";
      if (sel === ':scope > .t3-mp-tab-glider') return this.className === "t3-mp-tab-glider";
      if (sel === ':scope > .t3-mp-row-glider') return this.className === "t3-mp-row-glider";
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
  }

  // Build Model Picker DOM: tabHost + virtualized combobox list inside [data-model-picker-content]
  const mpContent = new NodeEl("div", { "data-model-picker-content": "true" });
  const mpSidebar = new NodeEl("div", { "data-model-picker-sidebar": "true" });
  const mpWrap = new NodeEl("div");
  const tabHost = new NodeEl("div");
  const tab1 = new NodeEl("button", { type: "button", "aria-pressed": "false" });
  const tab2 = new NodeEl("button", { type: "button", "aria-pressed": "true" });
  // True 1.0x layout coordinates vs shrunken 0.94x mid-open getBoundingClientRect()
  tab2.offsetLeft = 112;
  tab2.offsetTop = 2;
  tab2.offsetWidth = 54;
  tab2.offsetHeight = 22;
  tab2.offsetParent = tabHost;
  tab2._rect = { left: 112 * 0.94, top: 2 * 0.94, width: 54 * 0.94, height: 22 * 0.94 };
  tabHost.appendChild(tab1);
  tabHost.appendChild(tab2);
  mpWrap.appendChild(tabHost);
  mpSidebar.appendChild(mpWrap);
  mpContent.appendChild(mpSidebar);

  const listHost = new NodeEl("div", { "data-slot": "combobox-list" });
  const virtualRow = new NodeEl("div");
  virtualRow.style.transform = "translateY(96px)";
  virtualRow.offsetLeft = 0;
  virtualRow.offsetTop = 0;
  virtualRow.offsetParent = listHost;
  const opt = new NodeEl("div", { role: "option", "aria-selected": "false" });
  opt.offsetLeft = 0;
  opt.offsetTop = 0;
  opt.offsetWidth = 246;
  opt.offsetHeight = 32;
  opt.offsetParent = virtualRow;
  virtualRow.appendChild(opt);
  listHost.appendChild(virtualRow);
  mpContent.appendChild(listHost);

  // Build Composer Host + Slash Autocomplete Listbox
  const composerHost = new NodeEl("div", { "data-slot": "composer-host" });
  const editorInput = new NodeEl("div");
  const submitBtn = new NodeEl("button", { type: "submit" });
  composerHost.appendChild(editorInput);
  composerHost.appendChild(submitBtn);
  const slashListbox = new NodeEl("div", { role: "listbox" });
  slashListbox.offsetWidth = 220;
  slashListbox.offsetHeight = 160;

  tabHost.querySelector = (sel) => {
    if (sel === ":scope > .t3-mp-tab-glider") return tabHost.children.find(c => c.className === "t3-mp-tab-glider") || null;
    if (sel === 'button[aria-pressed="true"]') return tab2;
    return null;
  };
  listHost.querySelector = (sel) => {
    if (sel === ":scope > .t3-mp-row-glider") return listHost.children.find(c => c.className === "t3-mp-row-glider") || null;
    return null;
  };
  composerHost.querySelector = (sel) => {
    if (sel.includes('button[type="submit"]')) return submitBtn;
    return null;
  };

  const fakeDoc = {
    hidden: false,
    body: new NodeEl("body"),
    documentElement: {
      dataset: {},
      classList: { contains: () => false },
      getAttribute: () => null,
    },
    createElement: (tag) => new NodeEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener() {},
    querySelector(sel) {
      if (sel === "[data-model-picker-sidebar] > div:first-child > div") return tabHost;
      if (sel === '[data-model-picker-content] [data-slot="combobox-list"]') return listHost;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.includes('[role="listbox"]')) return slashListbox.isConnected ? [slashListbox] : [];
      return [];
    },
  };
  const fakeWin = {
    location: { pathname: "/thread/1" },
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ position: "relative" }),
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  vm.runInNewContext(`${motionSrc}\ninitMicroMotionSuite(fakeDoc, fakeWin);`, {
    fakeDoc,
    fakeWin,
    performance: { now: () => 1000 },
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
  });

  // Trigger model picker scan via pointerover
  for (const fn of docListeners.get("pointerover") || []) fn({ target: mpContent });
  while (rafQueue.length) rafQueue.shift()();

  const tabGlider = tabHost.querySelector(":scope > .t3-mp-tab-glider");
  assert.ok(tabGlider, "tab glider must mount");
  assert.equal(tabHost.firstChild, tab1, "tab glider must appendChild so :first-child order is preserved");
  assert.ok(tabGlider.style._snapImportantCount >= 1, "initial snap must override CSS !important transition");
  assert.equal(tabGlider.style.transform, "translate3d(112.0px,2.0px,0)", "must measure true 1.0x offsetLeft, ignoring 0.94x popover scale");
  assert.equal(tabGlider.style.width, "54.0px", "must measure true 1.0x offsetWidth");

  // Hover virtualized row (translateY(96px)) -> row glider lands at y=96.0px, then hides immediately on scroll
  const rowGlider = listHost.querySelector(":scope > .t3-mp-row-glider");
  assert.ok(rowGlider, "row glider must mount");
  listHost.dispatch("pointerover", { target: opt });
  assert.equal(rowGlider.style.transform, "translate3d(0.0px,96.0px,0)");
  assert.equal(rowGlider.style.opacity, "1");
  mpContent.dispatch("scroll");
  assert.equal(rowGlider.style.opacity, "0", "row hover glider must hide immediately when model list scrolls");

  // Enter key while slash autocomplete listbox is open MUST NOT trigger submit lift
  for (const fn of docListeners.get("keydown") || []) {
    fn({ key: "Enter", shiftKey: false, isComposing: false, target: editorInput });
  }
  assert.equal(submitBtn.getAttribute("data-t3-submit-lift"), null, "must not pulse send button when autocomplete popup is open");

  // Close slash listbox -> Enter key on enabled submit button DOES trigger submit lift
  slashListbox.isConnected = false;
  for (const fn of docListeners.get("keydown") || []) {
    fn({ key: "Enter", shiftKey: false, isComposing: false, target: editorInput });
  }
  assert.equal(submitBtn.getAttribute("data-t3-submit-lift"), "true", "must pulse send button on real Enter submit");
});

test("bootQuotaUiRuntime physically disconnects body i18n MutationObserver when native locale matches", () => {
  const assets = buildInjectedAssets("zh");
  const bootStart = assets.runtimeJsText.indexOf("let __t3RuntimeBooted = false;");
  const bootEnd = assets.runtimeJsText.lastIndexOf("})();");
  assert.ok(bootStart > 0 && bootEnd > bootStart, "bootQuotaUiRuntime block must exist");
  const bootSrc = assets.runtimeJsText.slice(bootStart, bootEnd);

  const bodyObservers = [];
  const docEl = { lang: "en", addEventListener() {} };
  const bodyEl = { nodeType: 1 };
  let currentLang = "zh";
  const listeners = new Map();

  class FakeMO {
    constructor(cb) {
      this.cb = cb;
      this.active = false;
      this.target = null;
      bodyObservers.push(this);
    }
    observe(target) {
      this.active = true;
      this.target = target;
    }
    disconnect() {
      this.active = false;
    }
  }

  const win = {
    __t3NativeSetLocale: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener(type, fn) { listeners.set(type, fn); },
  };
  const doc = {
    readyState: "complete",
    documentElement: docEl,
    body: bodyEl,
  };

  vm.runInNewContext(bootSrc, {
    window: win,
    document: doc,
    MutationObserver: FakeMO,
    initLiquidGlass: () => {},
    initInsporaSidebarGlider: () => {},
    initMicroMotionSuite: () => {},
    initZenFluidRibbon: () => {},
    getLang: () => currentLang,
    applyDomI18n: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
  });

  const bodyObs = bodyObservers.find(o => o.target === bodyEl);
  assert.ok(bodyObs && bodyObs.active, "body observer attaches initially while doc.lang (en) !== getLang() (zh)");

  // Once native locale catches up (html lang="zh-CN"), syncI18nObserver physically disconnects body MutationObserver
  docEl.lang = "zh-CN";
  const langObs = bodyObservers.find(o => o.target === docEl);
  assert.ok(langObs, "html[lang] attribute observer must be active");
  langObs.cb();
  assert.equal(bodyObs.active, false, "body subtree MutationObserver must physically disconnect when nativeMatches() is true");
});

test("patchChatTopbarBundle keeps right-sidebar Side chats mounted across compact/essential densities and excludes Glass telemetry from collapse budget", () => {
  const src = `
    var X=(0,R.memo)(function(e){let t=(0,Q.c)(2),{activeThreadEnvironmentId:a}=e;return ${JSON.stringify("x".repeat(160))}});
    var C=(0,R.memo)(function(p){let t=(0,Q.c)(4),{composerDraftTarget:d,routeThreadRef:r,activeThread:at,activeThreadRuns:rn,phase:ph,z:z1}=p;return (0,J.jsx)("div",{children:(0,J.jsxs)("form",{"data-chat-composer-form":"true",...x,children:[h,(0,J.jsx)("div",{className:"relative",children:(0,J.jsx)(M.Main,{children:(0,J.jsx)("div",{children:null})})})]})});});
    function PM(e){let r=e.querySelectorAll(\`[data-thread-relationships-panel], [data-thread-side-chats-panel], [data-thread-details-task-list]\`);return r}
    function View(e){let td=e.td,rn={activeThreadRuns:td?.runs??[]};const top=(0,J.jsx)(X,{activeThreadEnvironmentId:e.environmentId,activeThreadId:e.id,x:1});const comp=(0,J.jsx)(C,{canOperateThread:!0,routeThreadRef:e.ref,activeThread:e.at});const u={usage:{providerInstanceId:pid,providers:provs,sources:srcs,contextWindow:cw}};const l={relationships:t===\`full\`&&!e.draftId&&(n.lineage||n.sideChats)?(0,J.jsx)(WN,{environmentId:e.environmentId,threadId:e.threadId,showLineage:n.lineage,showSideChats:n.sideChats}):null,usage:n.usage?(0,J.jsx)(OG,{...e.usage,environmentId:e.environmentId}):null,context:n.context&&e.usage.contextWindow?(0,J.jsx)(jG,{usage:e.usage.contextWindow}):null};return [top,comp,u,l,PM]}
  `;

  const patched = patchChatTopbarBundle(src);
  assert.ok(
    patched.includes("relationships:!e.draftId&&(n.lineage||n.sideChats)?(0,J.jsx)(WN,{environmentId:e.environmentId,threadId:e.threadId,showLineage:n.lineage,showSideChats:n.sideChats}):null"),
    "relationships (Lineage + Side chats) must stay mounted even when card density drops below full",
  );
  assert.ok(
    !patched.includes('relationships:t===`full`&&'),
    "density === full gate must be removed from relationships",
  );
  assert.ok(
    patched.includes("[data-thread-details-task-list], [data-thread-details-telemetry]"),
    "PM density measurement must exclude Glass telemetry panels so they do not force premature compact collapse",
  );
  // Idempotent on re-patch
  const repatched = patchChatTopbarBundle(patched);
  assert.equal(
    repatched.match(/\[data-thread-details-telemetry\]/g)?.length,
    1,
    "telemetry exclusion selector must not duplicate on re-patch",
  );
});

test("desktop floating Glass notification HUD (main.cjs + preload.cjs) enforces DesktopIpc security, lifecycle cleanup, hover TTL, crash recovery, and incremental DOM sync", async () => {
  const mainFixture = `
const SET_NOTIFICATION_BADGE_CHANNEL = "desktop:set-notification-badge";
const auxiliaryWindows = new WeakSet();
const titleBarOverlayWindows = new WeakSet();
const currentMainOrFirst = gen(function* () {
\tconst first = fromNullishOr((yield* listWindows).find((window) => !auxiliaryWindows.has(window)) ?? null);
\treturn first;
});
const winApi = {
\tsendAll: fnUntraced(function* (channel, ...args) {
\t\tfor (const window of yield* listWindows) {
\t\t\tif (yield* isWindowDestroyed(window)) continue;
\t\t\twindow.webContents.send(channel, ...args);
\t\t}
\t}),
\tsyncAllAppearance: fn("desktop.electron.window.syncAllAppearance")(function* (sync) {
\t\tconst windows = yield* listWindows;
\t\tfor (const window of windows) {
\t\t\tif (yield* isWindowDestroyed(window)) continue;
\t\t\tyield* sync(window, { titleBarOverlay: titleBarOverlayWindows.has(window) });
\t\t}
\t})
};
const installNotificationBadge = fn("desktop.ipc.installNotificationBadge")(function* () {
\tconst ipc = yield* DesktopIpc;
\tconst app = yield* ElectronApp;
\tconst platform = yield* Platform;
\tconst clear = () => {
\t\tapplyNotificationBadge(platform, { count: 0, image: null });
\t\tfor (const window of electron.BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send(SET_NOTIFICATION_BADGE_CHANNEL);
\t};
\tyield* ipc.handle(makeIpcMethod({
\t\tchannel: SET_NOTIFICATION_BADGE_CHANNEL,
\t\tpayload: NotificationBadge,
\t\tresult: Void,
\t\thandler: (badge) => sync(() => {
\t\t\tif (badge.count > 0 && electron.BrowserWindow.getFocusedWindow()) clear();
\t\t\telse applyNotificationBadge(platform, badge);
\t\t})
\t}));
\tyield* app.on("browser-window-focus", clear);
\tyield* app.on("before-quit", clear);
\tyield* addFinalizer(() => sync(clear));
});
`;
  const patchedMain = patchDesktopNotificationMainBundle(mainFixture);
  assert.ok(patchedMain.includes("__t3CreateGlassNotificationHud"), "must inject scoped Glass HUD factory");
  assert.ok(patchedMain.includes("!auxiliaryWindows.has(window) && !window.__t3GlassHud"), "currentMainOrFirst must skip HUD window");
  assert.ok(patchedMain.includes("if ((yield* isWindowDestroyed(window)) || window.__t3GlassHud) continue;"), "syncAllAppearance & sendAll must skip HUD window");
  assert.ok(patchedMain.includes("!window.isDestroyed() && !window.__t3GlassHud"), "clear() badge broadcast must skip HUD window");
  assert.ok(patchedMain.includes('channel: "desktop:show-glass-notification"'), "must register show channel via DesktopIpc");
  assert.ok(patchedMain.includes('channel: "desktop:clear-glass-notifications"'), "must register clear channel via DesktopIpc");
  assert.ok(!patchedMain.includes("ipcMain.handle"), "must never bypass DesktopIpc with raw ipcMain.handle");
  assert.ok(patchedMain.includes("focusable: false"), "HUD BrowserWindow must be non-focusable");
  assert.ok(patchedMain.includes("acceptFirstMouse: true"), "HUD BrowserWindow must accept first mouse click");
  assert.ok(patchedMain.includes("skipTransformProcessType: true"), "HUD must pass skipTransformProcessType on macOS");
  assert.ok(!patchedMain.includes("innerHTML"), "HUD must never use innerHTML");
  assert.equal(patchDesktopNotificationMainBundle(patchedMain), patchedMain, "main notification patch must be idempotent");

  // Deterministic fake clock & timer harness
  let nowMs = 10_000;
  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (cb, ms) => {
    const id = nextTimerId++;
    timers.set(id, { cb, at: nowMs + Math.max(0, Number(ms) || 0) });
    return id;
  };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  const advanceTime = (deltaMs) => {
    const target = nowMs + deltaMs;
    while (true) {
      let next = null;
      for (const [id, t] of timers) {
        if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t };
      }
      if (!next) break;
      timers.delete(next.id);
      nowMs = next.t.at;
      next.t.cb();
    }
    nowMs = target;
  };

  // Mock Electron + DesktopIpc trusted-sender enforcement
  const ipcHandlers = new Map();
  const appListeners = new Map();
  const finalizers = [];
  const themeListeners = new Set();
  const sentMessages = [];
  const hudWins = [];
  let failNextLoad = false;
  let throwNextCtor = false;
  let mainFocused = true;
  let mainDestroyed = false;
  let otherDestroyed = false;
  let mainRevealed = 0;
  let otherRevealed = 0;
  const mainOnceListeners = new Map();
  const mainWin = {
    isDestroyed: () => mainDestroyed,
    isFocused: () => !mainDestroyed && mainFocused,
    isMinimized: () => false,
    restore: () => {},
    show: () => { mainRevealed += 1; },
    focus: () => { mainRevealed += 1; },
    once: (ev, fn) => { mainOnceListeners.set(ev, fn); },
    removeListener: (ev, fn) => { if (mainOnceListeners.get(ev) === fn) mainOnceListeners.delete(ev); },
    webContents: { id: 101, send: (ch, p) => sentMessages.push({ win: "main", ch, p }) },
  };
  const otherWin = {
    isDestroyed: () => otherDestroyed,
    isFocused: () => false,
    isMinimized: () => false,
    restore: () => {},
    show: () => { otherRevealed += 1; },
    focus: () => { otherRevealed += 1; },
    webContents: { id: 999, send: (ch, p) => sentMessages.push({ win: "other", ch, p }) },
  };
  class FakeBrowserWindow {
    constructor(opts) {
      if (throwNextCtor) {
        throwNextCtor = false;
        throw new Error("simulated BrowserWindow ctor failure");
      }
      this.opts = opts;
      this.visible = false;
      this.destroyed = false;
      this.bounds = null;
      this.execScripts = [];
      this.openHandler = null;
      this.loadedUrl = null;
      this.workspacesArgs = null;
      this._once = new Map();
      this._on = new Map();
      this._wcOn = new Map();
      this.webContents = {
        id: 200 + hudWins.length,
        setWindowOpenHandler: (fn) => { this.openHandler = fn; },
        once: (ev, fn) => { this._once.set(ev, fn); },
        on: (ev, fn) => { this._wcOn.set(ev, fn); },
        executeJavaScript: async (code) => { this.execScripts.push(code); },
        send: (ch, p) => sentMessages.push({ win: "hud", ch, p }),
      };
      hudWins.push(this);
    }
    static getAllWindows() { return [otherWin, mainWin, ...hudWins.filter(w => !w.destroyed)]; }
    static getFocusedWindow() { return mainFocused ? mainWin : null; }
    static fromWebContents(wc) { return [mainWin, otherWin].find(w => w.webContents.id === wc?.id) || null; }
    isDestroyed() { return this.destroyed; }
    isFocused() { return false; }
    isVisible() { return this.visible; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces(...args) { this.workspacesArgs = args; }
    setBounds(b) { this.bounds = b; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; const fn = this._on.get("hide"); if (fn) fn(); }
    destroy() {
      if (this.destroyed) return;
      this.destroyed = true;
      this.visible = false;
      const fn = this._on.get("closed");
      if (fn) fn();
    }
    on(ev, fn) { this._on.set(ev, fn); }
    loadURL(url) {
      this.loadedUrl = url;
      if (failNextLoad) {
        failNextLoad = false;
        return Promise.reject(new Error("simulated loadURL failure"));
      }
      const ready = this._once.get("did-finish-load");
      if (ready) ready();
      return Promise.resolve();
    }
  }
  const mockElectron = {
    BrowserWindow: FakeBrowserWindow,
    screen: {
      getCursorScreenPoint: () => ({ x: 500, y: 400 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 25, width: 1512, height: 900 } }),
    },
    nativeTheme: {
      shouldUseDarkColors: false,
      on: (_ev, fn) => themeListeners.add(fn),
      removeListener: (_ev, fn) => themeListeners.delete(fn),
    },
    app: { focus: () => {} },
  };
  const eff = (fn) => ({ *[Symbol.iterator]() { return yield fn; } });
  const trustedDesktopIpc = {
    handle: ({ channel, handler }) => eff(() => {
      ipcHandlers.set(channel, (event, raw) => {
        if (event?.sender?.id !== 101) throw new Error(`Untrusted sender for ${channel}`);
        return handler(raw, event)();
      });
    }),
  };
  const mockAppSvc = {
    on: (ev, fn) => eff(() => {
      const list = appListeners.get(ev) || [];
      list.push(fn);
      appListeners.set(ev, list);
    }),
  };
  const runGen = (genFn) => {
    const it = genFn();
    let step = it.next();
    while (!step.done) {
      const val = step.value;
      step = it.next(typeof val === "function" ? val() : val);
    }
    return step.value;
  };
  const FakeDate = class extends Date {
    static now() { return nowMs; }
  };
  const ctx = vm.createContext({
    electron: mockElectron,
    process: { platform: "darwin" },
    Date: FakeDate,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    fn: () => (f) => f,
    fnUntraced: (f) => f,
    gen: (f) => () => runGen(f),
    sync: (f) => f,
    makeIpcMethod: (x) => x,
    applyNotificationBadge: () => {},
    fromNullishOr: (x) => x,
    isWindowDestroyed: (w) => eff(() => w.isDestroyed()),
    listWindows: eff(() => FakeBrowserWindow.getAllWindows()),
    DesktopIpc: eff(() => trustedDesktopIpc),
    ElectronApp: eff(() => mockAppSvc),
    Platform: eff(() => "darwin"),
    NotificationBadge: {},
    Void: {},
    addFinalizer: (f) => eff(() => { finalizers.push(f); }),
  });
  vm.runInContext(`${patchedMain}\nthis.__install = installNotificationBadge; this.__currentMain = currentMainOrFirst; this.__winApi = winApi;`, ctx);
  runGen(ctx.__install);

  const showIpc = ipcHandlers.get("desktop:show-glass-notification");
  const clearIpc = ipcHandlers.get("desktop:clear-glass-notifications");
  assert.ok(showIpc && clearIpc, "DesktopIpc must register both Glass notification channels");
  const trustedEv = { sender: { id: 101 } };

  // 1. Untrusted sender rejected by DesktopIpc
  assert.throws(() => showIpc({ sender: { id: 999 } }, { id: "t1", title: "Hi" }), /Untrusted sender/);

  // 2. Focused main window always suppressed (no force bypass)
  assert.equal(showIpc(trustedEv, { id: "t1", kind: "completion", status: "ready", title: "Done", force: true }), false);
  assert.equal(hudWins.length, 0);

  // 3. Strict payload validation rejects invalid inputs
  mainFocused = false;
  assert.equal(showIpc(trustedEv, null), false);
  assert.equal(showIpc(trustedEv, []), false);
  assert.equal(showIpc(trustedEv, { id: "../bad/id", title: "Bad" }), false);
  assert.equal(showIpc(trustedEv, { id: "ok1", status: "bogus", title: "Bad" }), false);
  assert.equal(showIpc(trustedEv, { id: "ok2", kind: "evil", title: "Bad" }), false);
  assert.equal(showIpc(trustedEv, { id: "ok3", title: "Bad", threadId: "bad\nline" }), false);

  // 4. BrowserWindow constructor failure propagates error & resets hudLoading, and loadURL failure recovers cleanly
  throwNextCtor = true;
  assert.throws(
    () => showIpc(trustedEv, { id: "ctorFail1", kind: "completion", status: "ready", title: "Ctor fail", ttlMs: 5000 }),
    /simulated BrowserWindow ctor failure/,
    "BrowserWindow constructor error must propagate so renderer falls back to Web Notification",
  );
  assert.equal(hudWins.length, 0);

  failNextLoad = true;
  assert.equal(showIpc(trustedEv, { id: "recover1", kind: "completion", status: "ready", title: "First", ttlMs: 5000 }), true);
  await Promise.resolve();
  assert.equal(hudWins[0].destroyed, true, "failed loadURL must destroy broken hudWin");
  assert.equal(showIpc(trustedEv, { id: "t1", kind: "completion", status: "ready", title: "Done 1", body: "Thread 1", environmentId: "env1", threadId: "th1", ttlMs: 5000 }), true);
  const hud = hudWins[1];
  assert.equal(hud.__t3GlassHud, true);
  assert.equal(hud.visible, true);
  assert.equal(hud.opts.transparent, true);
  assert.equal(hud.opts.backgroundColor, "#00000000");
  assert.equal(hud.opts.vibrancy, undefined, "pure transparent HUD must disable macOS milky vibrancy veil");
  assert.equal(hud.opts.roundedCorners, false, "pure transparent HUD uses CSS 22px radius without OS corner clipping");
  assert.equal(hud.opts.hasShadow, false, "pure transparent HUD renders custom soft floating shadow inside transparent gutter");
  assert.equal(hud.bounds.width, 380);
  assert.equal(hud.bounds.height, 98, "single notification with body (74px) + 24px shadow gutter must size to 98px");
  assert.equal(hud.workspacesArgs[0], true);
  assert.equal(hud.workspacesArgs[1].visibleOnFullScreen, true);
  assert.equal(hud.workspacesArgs[1].skipTransformProcessType, true);

  // 5. ElectronWindow helpers ignore hudWin
  const syncedWins = [];
  runGen(() => ctx.__winApi.syncAllAppearance((w) => eff(() => { syncedWins.push(w); })));
  assert.ok(!syncedWins.includes(hud), "syncAllAppearance must skip hudWin");
  const mainCandidate = ctx.__currentMain();
  assert.notEqual(mainCandidate, hud, "currentMainOrFirst must never select hudWin");

  // 6. Malformed t3hud URI does not throw
  assert.equal(hud.openHandler({ url: "t3hud://click/%" }).action, "deny");

  // 7. Hover pauses and resumes with exact remainingMs (no 800ms floor or hardcoded 2600ms)
  advanceTime(2000); // 3000ms remaining on t1
  hud.openHandler({ url: "t3hud://hover/1" });
  advanceTime(8000); // paused: t1 must still exist
  assert.equal(hud.visible, true);
  hud.openHandler({ url: "t3hud://hover/0" });
  advanceTime(2700); // 2700ms < 3000ms remaining -> still visible (proves not hardcoded 2600ms!)
  assert.equal(hud.visible, true);
  advanceTime(500); // now past 3000ms remaining + 150ms hide delay -> hides
  assert.equal(hud.visible, false);

  // 7b. Exact sub-800ms remaining TTL (100ms left before hover -> expires in 100ms, NOT clamped to 800ms)
  assert.equal(showIpc(trustedEv, { id: "short1", title: "Short remaining", ttlMs: 3000 }), true);
  advanceTime(2900); // 100ms remaining
  hud.openHandler({ url: "t3hud://hover/1" });
  advanceTime(5000); // paused
  assert.equal(hud.visible, true);
  hud.openHandler({ url: "t3hud://hover/0" });
  advanceTime(260); // 100ms remaining + 150ms hide delay -> must hide well before 800ms!
  assert.equal(hud.visible, false, "hover resume must preserve exact remaining TTL without 800ms inflation");

  // 7c. Hover + render-process-gone crash must clear old queued cards (no zombie resurrection on next notification)
  assert.equal(showIpc(trustedEv, { id: "crashOld", title: "Before crash", ttlMs: 5000 }), true);
  hud.openHandler({ url: "t3hud://hover/1" });
  const onGone = hud._wcOn.get("render-process-gone");
  assert.ok(onGone, "render-process-gone listener must be attached");
  onGone();
  assert.equal(hud.destroyed, true);
  advanceTime(30_000);
  assert.equal(showIpc(trustedEv, { id: "crashNew", title: "After crash", ttlMs: 3000 }), true);
  const hudAfterCrash = hudWins.at(-1);
  const crashSync = JSON.parse(hudAfterCrash.execScripts.at(-1).slice("window.__t3HudSync(".length, -1));
  assert.deepEqual(crashSync.items.map(i => i.id), ["crashNew"], "old card from crashed hovered HUD must not resurrect");
  advanceTime(3200);
  assert.equal(hudAfterCrash.visible, false, "new card after crash must expire cleanly with zero zombie cards");

  const activeHud = hudWins.at(-1);
  // 7d. Hiding HUD while hovered resumes remaining TTL timers so old cards never survive as zombies
  assert.equal(showIpc(trustedEv, { id: "hideOld", title: "Before hide", ttlMs: 5000 }), true);
  activeHud.openHandler({ url: "t3hud://hover/1" });
  activeHud.hide();
  advanceTime(60_000);
  assert.equal(showIpc(trustedEv, { id: "hideNew", title: "After hide", ttlMs: 3000 }), true);
  const hideSync = JSON.parse(activeHud.execScripts.at(-1).slice("window.__t3HudSync(".length, -1));
  assert.deepEqual(hideSync.items.map(i => i.id), ["hideNew"], "old hovered card must expire after HUD hide instead of resurrecting");
  advanceTime(3200);
  assert.equal(activeHud.visible, false, "new card after hide must expire cleanly");
  assert.equal(timers.size, 0, "no orphaned timers should remain after expiration");

  // 8. Hovering & dismissing last card resets hovering so next card auto-dismisses
  assert.equal(showIpc(trustedEv, { id: "h1", title: "Hover close", ttlMs: 4000 }), true);
  activeHud.openHandler({ url: "t3hud://hover/1" });
  activeHud.openHandler({ url: "t3hud://dismiss/h1" });
  advanceTime(200);
  assert.equal(activeHud.visible, false);
  assert.equal(showIpc(trustedEv, { id: "h2", title: "Auto dismiss after hover close", ttlMs: 3000 }), true);
  advanceTime(3200);
  assert.equal(activeHud.visible, false, "hovering must reset after last card is dismissed while hovered");

  // 9. Stack eviction caps at 3 + invalid clear args do NOT clear all + groupKey coalesces same thread
  assert.equal(showIpc(trustedEv, { id: "s1:1", groupKey: "s1", title: "One", ttlMs: 9000 }), true);
  assert.equal(showIpc(trustedEv, { id: "s1:2", groupKey: "s1", title: "One updated", ttlMs: 9000 }), true);
  assert.equal(clearIpc(trustedEv, "s1:1"), false, "clearing superseded instance id must not delete replacement s1:2");
  assert.equal(clearIpc(trustedEv, { bad: true }), false, "invalid clear argument must not wipe active cards");
  assert.equal(showIpc(trustedEv, { id: "s2:1", groupKey: "s2", title: "Two", ttlMs: 9000 }), true);
  assert.equal(showIpc(trustedEv, { id: "s3:1", groupKey: "s3", title: "Three", ttlMs: 9000 }), true);
  assert.equal(showIpc(trustedEv, { id: "s4:1", groupKey: "s4", title: "Four", environmentId: "env1", threadId: "th4", ttlMs: 9000 }), true);
  const lastSyncCall = activeHud.execScripts.at(-1);
  const syncedPayload = JSON.parse(lastSyncCall.slice("window.__t3HudSync(".length, -1));
  assert.deepEqual(syncedPayload.items.map(i => i.id), ["s4:1", "s3:1", "s2:1"], "stack must keep newest 3 cards and evict oldest");
  assert.equal(activeHud.bounds.height, 52 * 3 + 24, "three compact title-only stacked cards + 24px shadow gutter must size to 180px");

  // 10. Clicking HUD card reveals ONLY trusted sender mainWin (never otherWin) & emits CLICK_CH
  activeHud.openHandler({ url: "t3hud://click/s4%3A1" });
  assert.ok(mainRevealed > 0, "trusted main window must be revealed on click");
  assert.equal(otherRevealed, 0, "arbitrary non-sender window must never be revealed");
  assert.equal(sentMessages.at(-1).win, "main");
  assert.equal(sentMessages.at(-1).ch, "desktop:glass-notification-click");
  assert.equal(sentMessages.at(-1).p.threadId, "th4");

  // 11. Verify HUD HTML Pure Liquid Glass styling, razor meniscus filament, concentric 22px radius, pointer specular rim, and incremental DOM patching
  const htmlStr = decodeURIComponent(hud.loadedUrl.slice("data:text/html;charset=utf-8,".length));
  assert.ok(!htmlStr.includes("rgba(255,255,255,.94)"), "HUD must not use opaque pure-white card background");
  assert.ok(htmlStr.includes('class="pure-glass"'), "pure transparent HUD must mark body with pure-glass class");
  assert.ok(htmlStr.includes("--t3-hud-radius:22px"), "HUD must use concentric 22px corner radius");
  assert.ok(htmlStr.includes("#shell::before{") && htmlStr.includes("height:1.5px"), "HUD must use razor-thin 1.5px top liquid meniscus filament instead of opaque oval blob");
  assert.ok(htmlStr.includes("mask-composite:exclude") && htmlStr.includes("--t3-lg-angle"), "HUD must include Liquid Glass specular rim border");
  assert.ok(htmlStr.includes("prefers-reduced-transparency:reduce"), "HUD must provide reduced-transparency fallback");
  assert.ok(htmlStr.includes("left:18px;right:18px;bottom:4.5px"), "HUD progress bar track must be inset to avoid 22px corner clipping");
  const scriptSrc = htmlStr.slice(htmlStr.indexOf("<script>") + 8, htmlStr.lastIndexOf("</script>"));
  class FakeEl {
    constructor(tag) {
      this.tag = tag;
      this.className = "";
      this.textContent = "";
      this.dataset = {};
      this.children = [];
      this.parentNode = null;
      this.style = { _m: {}, setProperty(k, v) { this._m[k] = v; } };
      this._cls = new Set();
      this.classList = {
        add: (c) => this._cls.add(c),
        remove: (c) => this._cls.delete(c),
        toggle: (c, f) => { if (f === undefined ? !this._cls.has(c) : f) this._cls.add(c); else this._cls.delete(c); },
        contains: (c) => this._cls.has(c),
      };
    }
    get isConnected() { return this.parentNode !== null; }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? (this.parentNode.children[idx + 1] ?? null) : null;
    }
    setAttribute() {}
    addEventListener() {}
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    append(...cs) { for (const c of cs) this.appendChild(c); }
    insertBefore(c, ref) {
      if (c.parentNode) c.remove();
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, c);
      else this.children.push(c);
      return c;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
  }
  const fakeShell = new FakeEl("div");
  const fakeStack = new FakeEl("div");
  const fakeBody = new FakeEl("body");
  const docListeners = new Map();
  let insertCount = 0;
  const origInsert = fakeStack.insertBefore.bind(fakeStack);
  fakeStack.insertBefore = (c, ref) => { insertCount += 1; return origInsert(c, ref); };
  const hudDomCtx = vm.createContext({
    document: {
      body: fakeBody,
      getElementById: (id) => (id === "shell" ? fakeShell : fakeStack),
      addEventListener: (ev, fn) => { docListeners.set(ev, fn); },
      createElement: (t) => new FakeEl(t),
      createElementNS: (_ns, t) => new FakeEl(t),
    },
    window: { open: () => {}, innerWidth: 356, innerHeight: 74 },
    requestAnimationFrame: (cb) => { cb(); return 1; },
  });
  vm.runInContext(scriptSrc, hudDomCtx);
  const onPointerMove = docListeners.get("pointermove");
  assert.ok(onPointerMove, "HUD must bind pointermove for specular rim angle");
  onPointerMove({ clientX: 267, clientY: 37 });
  assert.ok(fakeShell.style._m["--t3-lg-angle"], "pointermove must update --t3-lg-angle on #shell");
  assert.equal(fakeShell.style._m["--t3-lg-x"], "75%");
  assert.equal(fakeShell.style._m["--t3-lg-y"], "50%");
  hudDomCtx.window.__t3HudSync({ dark: false, hovering: false, items: [{ id: "a", title: "A", tone: "ok", ttlMs: 7000 }] });
  const cardA = fakeStack.children[0];
  assert.equal(cardA.className, "card compact", "title-only card must use compact class");
  assert.equal(cardA.children[0].className, "orb ok", "card A must mount 3D liquid glass status orb");
  assert.equal(cardA.children[0].children.length, 1, "orb must render crisp SVG status icon");
  assert.equal(insertCount, 1);
  // Adding card B above card A + toggling dark + updating A's tone & body must NOT recreate or move card A!
  hudDomCtx.window.__t3HudSync({ dark: true, hovering: false, items: [{ id: "b", title: "B", body: "Detail", tone: "warn", ttlMs: 7000 }, { id: "a", title: "A", body: "Now has body", tone: "danger", ttlMs: 7000 }] });
  assert.equal(fakeStack.children[1], cardA, "existing card A DOM node must be preserved across new card arrival and theme switch");
  assert.equal(cardA.className, "card", "card A must switch from compact to full height class when body is added");
  assert.equal(cardA.children[0].className, "orb danger", "card A orb must update tone cleanly in place");
  assert.equal(cardA.children[0].children.length, 1, "card A orb must swap SVG icon without duplicating child SVGs");
  assert.equal(insertCount, 2, "only newly added card B should trigger insertBefore");

  // 12. Closing main window clears queued items, destroys hudWin, and theme updates never resurrect HUD
  const onMainClosed = mainOnceListeners.get("closed");
  assert.ok(onMainClosed, "main window closed listener must be attached");
  const hudCountBeforeClose = hudWins.length;
  mainDestroyed = true;
  otherDestroyed = true;
  onMainClosed();
  assert.equal(activeHud.destroyed, true, "closing main window must destroy hudWin so Dock reopen works");
  for (const listener of themeListeners) listener();
  assert.equal(hudWins.length, hudCountBeforeClose, "nativeTheme.updated after main window closes must never recreate HUD or resurrect old notifications");
  for (const fin of finalizers) fin()();
  assert.equal(themeListeners.size, 0, "finalizer must remove nativeTheme listener");

  // 13. Preload bridge patch
  const preloadFixture = `contextBridge.exposeInMainWorld("desktopBridge", {\n\tsetNotificationBadge: (badge) => electron.ipcRenderer.invoke(SET_NOTIFICATION_BADGE_CHANNEL, badge),\n});`;
  const patchedPreload = patchDesktopPreloadBundle(preloadFixture);
  assert.ok(patchedPreload.includes("showGlassNotification:"));
  assert.ok(patchedPreload.includes("clearGlassNotifications:"));
  assert.ok(patchedPreload.includes("onGlassNotificationClick:"));
  assert.equal(patchDesktopPreloadBundle(patchedPreload), patchedPreload, "preload patch must be idempotent");
});

test("renderer & settings notification patches handle same-thread coalescing, IPC fallback, popout guard, atomic failure, and async hydration migration", async () => {
  const mainJsFixture =
    `function bT(){if(typeof AudioContext>\`u\`)return;let e=gT===void 0;if(gT??=new AudioContext,gT.resume().catch(()=>void 0),e)for(let e of[iT,aT])yT(gT,e).catch(()=>void 0)}async function xT(e,t){if(!gT||gT.state!==\`running\`)return;let n=gT;}function TT(e,t){let n=new Map,r=new Map,i=0,a=null,c=(e,t,r)=>{let i=fT(e,t.id);n.get(i)?.notification.close(),n.set(i,{environmentId:e,threadId:t.id,notification:r}),hT(n.size)},g=()=>{for(let e of n.values())e.notification.close();n.clear(),hT(0)},_=(n,r,a)=>{let{thread:s,status:l}=r;let f=so().notificationMode,g=a===\`completion\`?\`Done\`:\`Need input\`,_={environmentId:n,threadId:s.id};if(!cT(f)||document.visibilityState===\`visible\`&&document.hasFocus()||typeof Notification>\`u\`||Notification.permission!==\`granted\`)return;let v=$o(navigator.platform),y=fT(n,s.id);try{let e=new Notification(g,{body:s.title,tag:v?\`\${y}-\${i+=1}\`:y,silent:!0,requireInteraction:a===\`completion\`&&v});c(n,s,e),e.addEventListener(\`click\`,()=>{e.close(),Br(_)||(window.focus(),window.desktopBridge?.revealWindow().catch(()=>void 0),t.navigate({to:\`/$environmentId/$threadId\`,params:{environmentId:n,threadId:s.id}}))})}catch{}},w=()=>{let e=so().notificationMode;let t=[];if(cT(e)){let e=window.desktopBridge?.onNotificationBadgeClear(g);window.addEventListener(\`focus\`,g),t.push(()=>{e?.(),window.removeEventListener(\`focus\`,g),g()})}};return{dispatch:_,sync:w,tracked:n}}`;

  const patchedMainJs = patchMainNotificationBundle(mainJsFixture);
  assert.ok(patchedMainJs.includes("__t3GlassNotifPatched"), "must mark TT patched");
  assert.ok(patchedMainJs.includes("__t3GlassRouter=t"), "must capture non-shadowed outer router parameter");
  assert.ok(patchedMainJs.includes('if(gT.state==="suspended"){try{await gT.resume()}catch{}}'), "must resume suspended AudioContext");
  assert.equal(patchMainNotificationBundle(patchedMainJs), patchedMainJs, "main notification patch must be idempotent");

  // Atomic safety: missing click listener, broken AudioContext, missing AudioContext, or outdated patch version leaves source untouched
  const brokenMainJs = mainJsFixture.replace("onNotificationBadgeClear", "missingAnchor");
  assert.equal(patchMainNotificationBundle(brokenMainJs), brokenMainJs, "partial match must return original source untouched");
  const brokenAudioJs = mainJsFixture.replace("gT.state!==`running`", "gT.state!==`broken`");
  assert.equal(patchMainNotificationBundle(brokenAudioJs), brokenAudioJs, "failed AudioContext patch must abort atomically");
  const noAudioJs = mainJsFixture.slice(mainJsFixture.indexOf("function TT("));
  assert.equal(patchMainNotificationBundle(noAudioJs), noAudioJs, "missing AudioContext must not silently pass");
  const outdatedMainJs = patchedMainJs.replace(/\/\*__t3GlassNotifRenV3\*\//g, "");
  assert.equal(patchMainNotificationBundle(outdatedMainJs).includes("__t3GlassNotifRenV3"), false, "outdated patched renderer must not falsely satisfy current patch version");

  // Quote-agnostic AudioContext patch works with double quotes ("running") as well as backticks
  const doubleQuoteMainJs = mainJsFixture.replace("gT.state!==`running`", 'gT.state!=="running"');
  const patchedDoubleQuote = patchMainNotificationBundle(doubleQuoteMainJs);
  assert.ok(patchedDoubleQuote.includes('if(gT.state==="suspended"){try{await gT.resume()}catch{}}'), "AudioContext patch must work with double quotes");

  // Execute patched TT end-to-end in vm sandbox
  const activeIds = new Set();
  const clearedIds = [];
  const webNotifs = [];
  const navigated = [];
  let badgeCount = 0;
  let clickCb = null;
  let showBehavior = async (p) => {
    for (const old of [...activeIds]) if (old.startsWith(p.groupKey + ":")) activeIds.delete(old);
    activeIds.add(p.id);
    return true;
  };
  let popoutOpen = false;
  let focused = false;
  let currentMode = "notifications-and-sound";
  let focusHandler = null;
  let badgeClearHandler = null;
  const ttCtx = vm.createContext({
    navigator: { platform: "MacIntel" },
    document: { visibilityState: "hidden", hasFocus: () => focused },
    window: {
      focus: () => {},
      addEventListener: (ev, fn) => { if (ev === "focus") focusHandler = fn; },
      removeEventListener: (ev, fn) => { if (ev === "focus" && focusHandler === fn) focusHandler = null; },
      desktopBridge: {
        showGlassNotification: (p) => showBehavior(p),
        clearGlassNotifications: async (id) => { clearedIds.push(id); activeIds.delete(id); },
        onNotificationBadgeClear: (fn) => { badgeClearHandler = fn; return () => { badgeClearHandler = null; }; },
        onGlassNotificationClick: (fn) => { clickCb = fn; return () => { clickCb = null; }; },
        revealWindow: async () => {},
      },
    },
    Notification: class FakeNotif {
      static permission = "granted";
      constructor(title, opts) { webNotifs.push({ title, opts }); }
      addEventListener() {}
      close() {}
    },
    cT: (m) => m !== "off",
    so: () => ({ notificationMode: currentMode }),
    $o: () => true,
    fT: (env, id) => `${env}:${id}`,
    hT: (cnt) => { badgeCount = cnt; },
    Br: () => popoutOpen,
  });
  const tt = vm.runInContext(`${patchedMainJs}\nTT({}, { navigate: (x) => __nav.push(x) })`, Object.assign(ttCtx, { __nav: navigated }));
  tt.sync();

  // 1. Consecutive notifications on the SAME thread: old close() must NEVER delete the new card
  tt.dispatch("env1", { thread: { id: "th1", title: "Step 1" }, status: "ready" }, "completion");
  await new Promise(r => setImmediate(r));
  tt.dispatch("env1", { thread: { id: "th1", title: "Step 2" }, status: "approval" }, "input");
  await new Promise(r => setImmediate(r));
  assert.deepEqual([...activeIds], ["env1:th1:2"], "second same-thread notification must survive old handle.close()");
  assert.equal(clearedIds.includes("env1:th1:1"), true);
  assert.equal(badgeCount, 1);

  // 2. Main returns false (another app window focused): must NOT increment Dock badge
  badgeCount = 0;
  showBehavior = async () => false;
  tt.dispatch("env1", { thread: { id: "th2", title: "Suppressed" }, status: "ready" }, "completion");
  await new Promise(r => setImmediate(r));
  assert.equal(badgeCount, 0, "suppressed HUD must not increment Dock badge");

  // 3. IPC rejection falls back cleanly to Web Notification
  showBehavior = () => Promise.reject(new Error("IPC unavailable"));
  tt.dispatch("env1", { thread: { id: "th3", title: "Fallback" }, status: "ready" }, "completion");
  await new Promise(r => setImmediate(r));
  assert.equal(webNotifs.length, 1, "rejected IPC must fall back to native Web Notification");
  assert.equal(webNotifs[0].opts.body, "Fallback");

  // 3b. Delayed rejection of an older request on the SAME thread must NOT evict newer HUD or fire stale Web Notification
  let rejectOld = null;
  showBehavior = (p) => {
    if (p.body === "Old pending") return new Promise((_res, rej) => { rejectOld = rej; });
    for (const old of [...activeIds]) if (old.startsWith(p.groupKey + ":")) activeIds.delete(old);
    activeIds.add(p.id);
    return Promise.resolve(true);
  };
  const webCountBefore = webNotifs.length;
  tt.dispatch("env1", { thread: { id: "th4", title: "Old pending" }, status: "ready" }, "completion");
  tt.dispatch("env1", { thread: { id: "th4", title: "Newer wins" }, status: "approval" }, "input");
  await new Promise(r => setImmediate(r));
  const newerId = [...activeIds].find(id => id.startsWith("env1:th4:"));
  assert.ok(newerId, "newer notification must be active");
  rejectOld(new Error("late IPC error"));
  await new Promise(r => setImmediate(r));
  assert.equal(activeIds.has(newerId), true, "late rejection of superseded request must not clear newer HUD");
  assert.equal(webNotifs.length, webCountBefore, "late rejection of superseded request must not spawn stale Web Notification");

  // 3c. Turning notificationMode to "off" while an IPC request is in flight invalidates BOTH resolve & reject
  let rejectAfterOff = null;
  showBehavior = () => new Promise((_res, rej) => { rejectAfterOff = rej; });
  tt.dispatch("env1", { thread: { id: "th5", title: "Disabled midflight" }, status: "ready" }, "completion");
  currentMode = "off";
  rejectAfterOff(new Error("late reject after off"));
  await new Promise(r => setImmediate(r));
  assert.equal(webNotifs.length, webCountBefore, "in-flight rejection after notificationMode=off must not fall back to Web Notification");
  currentMode = "notifications-and-sound";

  // 3d. Focus/badge clear while IPC is in flight invalidates BOTH late resolve (no stale badge) AND late reject (no stale Web Notification)
  assert.ok(focusHandler && badgeClearHandler, "focus and badge clear handlers must be registered");
  let resolveAfterFocus = null;
  showBehavior = () => new Promise((res) => { resolveAfterFocus = res; });
  tt.dispatch("env1", { thread: { id: "th6", title: "Focus race resolve" }, status: "ready" }, "completion");
  focused = true;
  focusHandler();
  focused = false;
  assert.equal(badgeCount, 0);
  resolveAfterFocus(true);
  await new Promise(r => setImmediate(r));
  assert.equal(badgeCount, 0, "late IPC resolve after focus clear must not restore Dock badge");
  assert.equal(tt.tracked.size, 0, "late IPC resolve after focus clear must not re-add tracked notification");

  let rejectAfterFocus = null;
  showBehavior = () => new Promise((_res, rej) => { rejectAfterFocus = rej; });
  tt.dispatch("env1", { thread: { id: "th7", title: "Focus race reject" }, status: "ready" }, "completion");
  badgeClearHandler();
  rejectAfterFocus(new Error("late reject after clear"));
  await new Promise(r => setImmediate(r));
  assert.equal(webNotifs.length, webCountBefore, "late IPC reject after badge clear must not spawn stale Web Notification");

  // 4. Click listener respects popout window guard Br() before navigating main router
  assert.ok(clickCb, "onGlassNotificationClick listener must be wired");
  popoutOpen = true;
  clickCb({ environmentId: "env1", threadId: "th1" });
  assert.equal(navigated.length, 0, "open popout thread must activate popout instead of hijacking main router");
  popoutOpen = false;
  clickCb({ environmentId: "env1", threadId: "th1" });
  assert.equal(navigated.length, 1);
  assert.equal(navigated[0].params.threadId, "th1");

  // 5. Settings permission bypass + settings hydration bridge (including re-patching previously patched bundle)
  const settingsPanelFixture = `function Bn(){return Notification.requestPermission()}`;
  const patchedSettingsPanel = patchSettingsNotificationBundle(settingsPanelFixture);
  assert.ok(patchedSettingsPanel.includes('window.desktopBridge?.showGlassNotification?Promise.resolve("granted"):Notification.requestPermission()'));
  assert.equal(patchSettingsNotificationBundle(patchedSettingsPanel), patchedSettingsPanel);

  const fullSettingsSrc =
    `var m$=\`pending\`,q3n=0,W3n={notificationMode:\`off\`};` +
    `const s={notificationMode:UUe.pipe(W(M(\`off\`))),boringSidebarEnabled:R.pipe(W(M(!1)))};` +
    `function g$(){return W3n}function _$(e){W3n=e}` +
    `function r6n(e,t=t6n){let n=m$!==\`ready\`||q3n>0;return n?q3n+=1:_$({...g$(),...e}),n6n(async()=>{if(n)try{m$!==\`ready\`&&await b$()}finally{--q3n}let r=g$();Object.entries(e).every(([e,t])=>r[e]===t)||_$({...r,...e}),await t(g$())}).catch(e=>{console.error(\`persist failed\`,{e})})}`;
  // Simulate previously patched bundle that already had __t3NativeUpdateSettings without __t3NativeSettingsBridge
  const prevPatchedSettings = `${fullSettingsSrc}globalThis.__t3NativeUpdateSettings=r6n;`;
  const upgradedSettings = patchSidebarFocusSettingsBundle(prevPatchedSettings);
  assert.ok(upgradedSettings.includes('notificationMode:UUe.pipe(W(M("notifications-and-sound")))'));
  assert.ok(upgradedSettings.includes("globalThis.__t3NativeSettingsBridge="), "must expose hydration-aware bridge even on previously patched bundle");
  assert.equal(patchSidebarFocusSettingsBundle(upgradedSettings), upgradedSettings);

  // Execute runtime tryInitDesktopNotif against async hydration + persist failure retry
  const runtimeJs = buildInjectedAssets("zh").runtimeJsText;
  const initStart = runtimeJs.indexOf("let notifInitRunning = false;");
  const initEnd = runtimeJs.indexOf("window.setTimeout(tryInitDesktopNotif, 900);", initStart);
  assert.ok(initStart !== -1 && initEnd > initStart, "tryInitDesktopNotif must exist in runtime JS");
  const initSnippet = runtimeJs.slice(initStart, initEnd);

  let hydratedReady = false;
  let persistShouldFail = true;
  let storedSettings = { notificationMode: "off" };
  const ls = new Map();
  const sCtx = vm.createContext({
    UUe: { pipe: (x) => x }, W: (x) => x, M: (x) => x, R: { pipe: (x) => x },
    n6n: (fn) => Promise.resolve().then(fn),
    b$: async () => {
      if (!hydratedReady) throw new Error("still hydrating");
      sCtx.m$ = "ready";
      sCtx.W3n = { ...storedSettings };
    },
    t6n: async (next) => {
      if (persistShouldFail) throw new Error("disk error");
      storedSettings = { ...next };
    },
    console: { error: () => {} },
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
    window: {
      desktopBridge: { showGlassNotification: async () => true },
      localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
    },
  });
  vm.runInContext(`${upgradedSettings}\nwindow.__t3NativeSettingsBridge=globalThis.__t3NativeSettingsBridge;\n${initSnippet}\nthis.__tryInit=tryInitDesktopNotif;`, sCtx);

  // Attempt 1: hydration fails -> must NOT set migration flag
  await sCtx.__tryInit();
  assert.equal(ls.get("t3-glass:notif-init:v1"), undefined);

  // Attempt 2: hydration ready, persist fails -> must NOT set migration flag
  hydratedReady = true;
  await sCtx.__tryInit();
  assert.equal(ls.get("t3-glass:notif-init:v1"), undefined);

  // Attempt 3: persist succeeds -> upgrades to notifications-and-sound and sets migration flag
  persistShouldFail = false;
  await sCtx.__tryInit();
  assert.equal(storedSettings.notificationMode, "notifications-and-sound");
  assert.equal(ls.get("t3-glass:notif-init:v1"), "1");

  // 5b. Merged bundle atomicity: main + SettingsPanels + diffRendering in ONE file preserves all markers without overwriting
  const mergedBundle = `${mainJsFixture}\n${settingsPanelFixture}\n${prevPatchedSettings}`;
  let mergedPatched = patchMainNotificationBundle(mergedBundle);
  mergedPatched = patchSettingsNotificationBundle(mergedPatched);
  mergedPatched = patchNotificationSettingsBundle(mergedPatched);
  assert.ok(mergedPatched.includes("__t3GlassNotifPatched"), "merged bundle must preserve main notification patch");
  assert.ok(mergedPatched.includes('showGlassNotification?Promise.resolve("granted"):Notification.requestPermission()'), "merged bundle must preserve SettingsPanels patch");
  assert.ok(mergedPatched.includes("__t3NativeSettingsBridge="), "merged bundle must preserve settings bridge");
  assert.ok(mergedPatched.includes('notificationMode:UUe.pipe(W(M("notifications-and-sound")))'), "merged bundle must preserve schema default");

  // Attempt 4: user explicitly turns notifications back to "off" -> never overwritten again
  storedSettings.notificationMode = "off";
  sCtx.W3n = { notificationMode: "off" };
  await sCtx.__tryInit();
  assert.equal(storedSettings.notificationMode, "off", "explicit user off preference must never be overwritten after one-time init");

  // Attempt 5 (fresh run): first persist fails, then user actively changes mode to "sound" -> retry MUST NOT overwrite user's "sound"!
  ls.clear();
  storedSettings = { notificationMode: "off" };
  persistShouldFail = true;
  const sCtx2 = vm.createContext({
    UUe: { pipe: (x) => x }, W: (x) => x, M: (x) => x, R: { pipe: (x) => x },
    n6n: (fn) => Promise.resolve().then(fn),
    b$: async () => { sCtx2.m$ = "ready"; sCtx2.W3n = { ...storedSettings }; },
    t6n: async (next) => {
      if (persistShouldFail) throw new Error("disk error");
      storedSettings = { ...next };
    },
    console: { error: () => {} },
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
    window: {
      desktopBridge: { showGlassNotification: async () => true },
      localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
    },
  });
  vm.runInContext(`${upgradedSettings}\nwindow.__t3NativeSettingsBridge=globalThis.__t3NativeSettingsBridge;\n${initSnippet}\nthis.__tryInit=tryInitDesktopNotif;`, sCtx2);
  await sCtx2.__tryInit(); // Attempt 1: persist fails, optimistic W3n becomes notifications-and-sound
  assert.equal(ls.get("t3-glass:notif-init:v1"), undefined);
  // User actively selects "sound" and persists it
  persistShouldFail = false;
  await sCtx2.window.__t3NativeSettingsBridge.update({ notificationMode: "sound" });
  assert.equal(storedSettings.notificationMode, "sound");
  // Retry fires -> sees user changed setting -> must keep "sound" and stop migrating!
  await sCtx2.__tryInit();
  assert.equal(storedSettings.notificationMode, "sound", "migration retry must never overwrite user's active choice");
  assert.equal(ls.get("t3-glass:notif-init:v1"), "1");

  // Attempt 6 (cross-restart & pre-900ms user off): migration fails -> user saves "off" -> page reloads -> "off" survives!
  ls.clear();
  storedSettings = { notificationMode: "off" };
  persistShouldFail = true;
  const makeSettingsPage = () => {
    const pCtx = vm.createContext({
      UUe: { pipe: (x) => x }, W: (x) => x, M: (x) => x, R: { pipe: (x) => x },
      n6n: (fn) => Promise.resolve().then(fn),
      b$: async () => { pCtx.m$ = "ready"; pCtx.W3n = { ...storedSettings }; },
      t6n: async (next) => {
        if (persistShouldFail) throw new Error("disk error");
        storedSettings = { ...next };
      },
      console: { error: () => {} },
      localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
      window: {
        desktopBridge: { showGlassNotification: async () => true },
        localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
      },
    });
    vm.runInContext(`${upgradedSettings}\nwindow.__t3NativeSettingsBridge=globalThis.__t3NativeSettingsBridge;\n${initSnippet}\nthis.__tryInit=tryInitDesktopNotif;this.__userUpdate=r6n;`, pCtx);
    return pCtx;
  };
  const page1 = makeSettingsPage();
  await page1.__tryInit(); // migration persist fails
  assert.equal(ls.get("t3-glass:notif-init:v1"), undefined);
  persistShouldFail = false;
  await page1.__userUpdate({ notificationMode: "off" }); // user explicitly saves "off"
  assert.equal(ls.get("t3-glass:notif-init:v1"), "1", "user setting notificationMode must mark migration done immediately");
  const page2 = makeSettingsPage(); // restart before next timer
  await page2.__tryInit();
  assert.equal(storedSettings.notificationMode, "off", "explicit user off must survive across page restart");

  // Pre-900ms user off on fresh install (before tryInitDesktopNotif ever runs)
  ls.clear();
  storedSettings = { notificationMode: "off" };
  persistShouldFail = false;
  const page3 = makeSettingsPage();
  await page3.__userUpdate({ notificationMode: "off" });
  await page3.__tryInit();
  assert.equal(storedSettings.notificationMode, "off", "explicit user off before 900ms timer must never be overwritten");
});

test("v0.1.17 bundles patch cleanly: ChatView without usage.providers, React Compiler sidebarFocus, merged server+publisher, and Option-based Antigravity guards", () => {
  // 1. ChatView v0.1.17 (usage omits providers, lifted composer form Xh, right sidebar cwd:e.gitCwd)
  const cv17 = [
    "var $w=po(null);",
    "function eT(e){let _=au(m!==null&&g!==null?g:$w)??l;return _}",
    "function IF(e){return e.usageLimitsShowUsed}",
    "function MF(e){let {environmentId:n,cwd:o}=e,u=Cr(au(gs.providersValueAtom(n))??Hs,o),d=Es(IF);return [u,d]}",
    "var eP=(0,Z.memo)(function(e){let t=(0,Q.c)(102),{activeThreadEnvironmentId:n}=e;return null});",
    "var _M=(0,Z.memo)(function(e){let t=(0,Q.c)(1445),n=wr(),r=ru(),{composerDraftTarget:i,environmentId:a,routeThreadRef:m,activeThread:b,activeThreadRuns:x,phase:E,canInterrupt:D}=e;",
    'let Zh;Zh=(0,$.jsxs)(`form`,{ref:vo,"data-chat-composer-form":`true`,...Jm,children:[Ym,nh,rh,Xh]}),t[1426]=qu;return Zh});',
    "function ChatView(){",
    "let ld=vF({providers:nc,driverKind:sc,instanceId:cc,lockedInstanceId:null});",
    "const head=(0,$.jsx)(eP,{activeThreadEnvironmentId:t.environmentId,activeThreadId:t.id,x:1});",
    "let x0=1,Rv;t[602]!==rs?(Rv=Bd?(0,$.jsx)(_M,{canOperateThread:x,reportedModelSelection:Me,routeThreadRef:O,activeThread:qr,activeThreadRuns:q?.runs??AR}):null):Rv=t[603];",
    "const det=(0,$.jsx)(fL,{usage:{providerInstanceId:cc,model:uc,sources:vs?.usageLimitSources??ER,contextWindow:dl},taskList:K0}),(0,$.jsx)(J5,{threadKey:ua,environmentId:B0,threadId:V0});",
    "const blocks={relationships:t===`full`&&!e.draftId&&(n.lineage||n.sideChats)?(0,$.jsx)(bI,{environmentId:e.environmentId,threadId:e.threadId,showLineage:n.lineage,showSideChats:n.sideChats}):null,usage:n.usage?(0,$.jsx)(MF,{...e.usage,environmentId:e.environmentId,cwd:e.gitCwd}):null,context:n.context&&e.usage.contextWindow?(0,$.jsx)(RF,{usage:e.usage.contextWindow}):null};",
    "return [head,Rv,det,blocks];}",
  ].join("");
  const patchedCv17 = patchChatTopbarBundle(cv17);
  assert.ok(patchedCv17.includes("function __t3UseShowUsed(){return Es(IF)}"), "v0.1.17 quotaDirection must bind Es(IF)");
  assert.ok(patchedCv17.includes("function __t3UseLiveProviders(envId,cwd,fallback){const __raw=au(envId?gs.providersValueAtom(envId):$w);const __arr=Cr(__raw??Hs,cwd??null);"), "v0.1.17 telemetry & sidebar must subscribe to live gs.providersValueAtom(envId)");
  assert.ok(patchedCv17.includes("usage:{activeModel:qr?.modelSelection?.model??null,providers:nc,providerInstanceId:cc,model:uc,"), "v0.1.17 ChatView usage object must receive activeModel and providers:nc");
  assert.ok(patchedCv17.includes("children:[Ym,nh,rh,Xh,(0,$.jsx)(__T3ComposerTelemetryStrip,"), "v0.1.17 lifted composer form must mount telemetry strip");
  assert.ok(patchedCv17.includes("usage:n.usage?(0,$.jsx)(__T3LedQuotaSidebar,{...e.usage,environmentId:e.environmentId,threadId:e.threadId,cwd:e.gitCwd,Fallback:MF}):null"), "v0.1.17 right sidebar must pass threadId and cwd to __T3LedQuotaSidebar");
  assert.ok(patchedCv17.includes("subscribeComposerLive"), "__T3LedQuotaSidebar must subscribe to live composer providers updates");
  assert.ok(patchedCv17.includes("relationships:!e.draftId&&(n.lineage||n.sideChats)?"), "Side chats permanence must apply on v0.1.17");

  // 2. main.js v0.1.17 (wider pinnedThreads..projectFolders destructure + React Compiler lifted Cs header)
  const main17 = [
    "function xfe(e){return e.boringSidebarEnabled}",
    "function KM(){",
    "let de=kl(xfe),[a,o]=(0,Z.useState)(``),[s,c]=(0,Z.useState)(null);",
    "let {pinnedThreads:Hn,draggableThreadKeys:Un,activeThreads:Wn,workingThreads:Gn,snoozedThreads:Kn,settledThreads:qn,visibleThreads:Jn,inboxReturnAt:Yn,workingShelfEnabled:Xn,snoozeNow:Zn,searchableThreads:Qn,settledVisibleCount:$n,settledCount:er,olderSettledShelf:tr,olderSettledFailed:nr,hiddenSettledCount:rr,showMoreSettled:ir,settledShelfExpanded:ar,toggleSettledShelf:or,snoozedShelfExpanded:sr,toggleSnoozedShelf:cr,workingShelfExpanded:lr,toggleWorkingShelf:ur,projectFolders:dr,toggleProjectFolder:fr,toggleProjectFolderShowAll:pr,renderedSettledThreads:mr,visibleSnoozedThreads:_r,visibleWorkingThreads:vr,orderedThreadKeys:yr,threadByKey:br,settledThreadKeys:xr,snoozedThreadKeys:Sr,sectionByThreadKey:Cr,pinnedKeys:wr}=ode();",
    "let {outlines:Lr,groupOutlines:Rr,groupOutlinesByGroup:zr}=lce();",
    "let s1=o&&!r.group&&yne(n)?`working`:`active`;",
    "let s2=u?q_(o.map(e=>({...e,lastVisitedAt:1}))):null;",
    "let s3={orderedThreadKeys:ae.map(IX),threadByKey:new Map};",
    "let Cs;t[383]!==gs||t[384]!==Ss?(Cs=(0,Q.jsx)(fC,{className:`z-[1]`,onBlur:gs,children:Ss}),t[383]=gs,t[384]=Ss,t[385]=Cs):Cs=t[385];",
    "let list=(()=>{let a=[];for(let r of e.threads)a.push(t(r,`active`,n));case`settled-placeholder`:a.push((0,Q.jsx)(EX,{},`settled-placeholder`))}return a})(),rest;",
    "return [Cs,list];}",
  ].join("");
  const patchedMain17 = patchSidebarFocusBundle(main17);
  assert.ok(patchedMain17.includes("const Cs=(0,Z.useMemo)(()=>(0,Q.jsxs)(fC,{className:\"z-[1] t3-sb-hdr-row\",onBlur:gs,children:[Ss,(0,Q.jsx)(__T3SidebarFocusBar,"), "v0.1.17 lifted Cs must wrap focus bar in useMemo depending on boringSidebarEnabled");
  assert.ok(patchedMain17.includes("t3-sb-shelf"), "v0.1.17 sidebar hierarchy must mount shelf");
  assert.equal(patchSidebarFocusBundle(patchedMain17), patchedMain17, "v0.1.17 sidebarFocus patch must be idempotent");

  // 3. server.mjs v0.1.17 (merged makeAntigravityProvider + publishEnrichedSnapshot, Option.none() cfg guard)
  const srv17 = [
    "const sM=U(`makeManagedServerProvider`)(function*(e){let l=yield*u4({});let v=U(`publishEnrichedSnapshot`)(function*(e,t){let n=yield*h4(l,n=>{if(n.enrichmentGeneration!==e)return[null,n];let r=withUsageLimits(t,n.snapshot.usageLimits);return n.published&&rs(n.snapshot,r)?[null,n]:[r,{...n,snapshot:r,published:!0}]});});return{}});",
    "const FN=U(`makeAntigravityProvider`)(function*(e,t){let c=yield*r2({draft:s,authRevision:0,supportsAudioInput:!1});let g=M(function*(){let h=yield*t2(c);yield*i2(c,e=>e.draft.auth.status===`unauthenticated`?e:{...e,draft:{...e.draft,x:1}})});",
    "let w=U(`AntigravityProvider.refreshUsage`)(function*(e=!1){if(!t.probeUsage)return;if(!(yield*b))return yield*E;});",
    "let k=yield*sM({resolveMaintenance:()=>O,enrichSnapshot:({getSnapshot:e,publishSnapshot:n})=>Op(a2(c)).pipe(Rf(H(function*({draft:r}){let i=yield*e;i.usageLimits?.windows.length&&i.auth.email!==r.auth.email||(yield*n(yield*t.stampIdentity(r)))})))});",
    "let ss=U(`AntigravityProvider.onSessionStarted`)(function*(n){let D=$y(c,e=>{let{message:i,...c}=e.draft,m=S;return[b,{draft:{...c,models:buildAntigravityModelsFromSession(n.sessionSetupResult,f),...isOtherAccount(c,m)?{usageLimits:void 0}:{}}}]});});",
    "let co=U(`AntigravityProvider.onConfigOptionsUpdated`)(function*(e,t){yield*e2(c,t=>{if(t.draft.auth.status!==`authenticated`)return Gs();let r=buildAntigravityModelsFromSession({configOptions:e},f);return rs(t.draft.models,r)?Gs():Xo({...t,draft:{...t.draft,models:r}})})});",
    "let re=U(`AntigravityProvider.clearAccountMetadata`)(function*(){if(yield*T,!e.enabled)return;});",
    "});",
    "let Te=yield*GN({profileDirectory:ee,authMethod:w.authMethod}),Ee=yield*FN(C,{environment:E});",
    "let q1=ul({try:()=>new Promise((r)=>r())}),q2=yield*wl([a,b],{concurrency:`unbounded`});",
  ].join("");
  const srv17AfterServer = patchServerBundle(srv17);
  assert.ok(srv17AfterServer.includes("quotaFromProviderDraft:!0"), "v0.1.17 makeAntigravityProvider must enable quotaFromProviderDraft");
  assert.ok(srv17AfterServer.includes("profileDirectory:ee,environment:E"), "v0.1.17 caller must forward profileDirectory");
  assert.ok(srv17AfterServer.includes("if(r.length===0)return Gs();/*__t3AgyCfgGuard*/"), "v0.1.17 onConfigOptionsUpdated guard must return Option.none() Gs(), never undefined");
  assert.ok(srv17AfterServer.includes("__t3AgyM"), "v0.1.17 onSessionStarted guard must preserve models with isOtherAccount(c,m)");
  const srv17AfterPub = patchQuotaPublisherBundle(srv17AfterServer);
  assert.ok(srv17AfterPub.includes("__t3QuotaFromDraft?"), "merged v0.1.17 server bundle must still patch publishEnrichedSnapshot even after quotaFromProviderDraft:!0 is injected");
  assert.equal(patchQuotaPublisherBundle(srv17AfterPub), srv17AfterPub, "v0.1.17 quota publisher patch must be idempotent");
});

test("Scheme G Zen Fluid Ribbon CSS and runtime orchestrator hide redundant buttons, parse rolling digits cleanly, and toggle drawers", () => {
  const assets = buildInjectedAssets("zh");
  const css = assets.cssText;
  const js = assets.runtimeJsText;

  // 1. CSS invariants for Scheme G (Light + Dark, zero-reflow drawers, hidden native details toggle, no bottom dock clutter)
  assert.ok(css.includes('html[data-t3-zen="on"] [data-slot="sidebar-wrapper"]'), "Zen light warm pearl canvas must be scoped to data-t3-zen=on");
  assert.ok(css.includes('html[data-t3-zen="on"].dark [data-slot="sidebar-wrapper"]'), "Zen dark velvet canvas must be scoped to dark + data-t3-zen=on");
  assert.ok(css.includes('html[data-t3-zen="on"] [data-slot="sidebar"][data-side="left"] [data-slot="sidebar-gap"]'), "Zen must zero sidebar-gap to avoid layout reflow");
  assert.ok(css.includes('html[data-t3-zen="on"]:not([data-t3-zen-left="open"]) [data-slot="sidebar"][data-side="left"] [data-slot="sidebar-container"]'), "Closed left Zen drawer must hide with visibility:hidden");
  assert.ok(css.includes('html[data-t3-zen="on"]:not([data-t3-zen-right="open"]) [data-thread-details-panel="inline"]'), "Closed right Zen drawer must hide with visibility:hidden");
  assert.ok(css.includes('html[data-t3-zen="on"] [data-thread-panel-toggle]'), "Zen must hide redundant native thread details button");
  assert.ok(css.includes("--chat-lane-inset-end: 0px !important;"), "Zen must zero --chat-lane-inset-end on [data-chat-canvas] so Scroll-to-bottom and banners stay centered");
  assert.ok(!css.includes(".t3-zen-dock-launcher"), "Removed bottom-left floating buttons must stay absent");
  assert.ok(css.includes("@keyframes t3-zen-thread-glide"), "Zen 240ms GPU thread glide animation must exist");
  assert.ok(js.includes("initZenFluidRibbon();"), "bootQuotaUiRuntime must boot initZenFluidRibbon()");

  // 2. Execute initZenFluidRibbon() in an isolated DOM sandbox with real __T3RollNum odometer drums
  const start = js.indexOf("function initZenFluidRibbon()");
  const end = js.indexOf("let __t3RuntimeBooted = false;");
  assert.ok(start > 0 && end > start, "initZenFluidRibbon source must exist");
  const zenSrc = js.slice(start, end);

  class MiniEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.className = "";
      this.attrs = Object.create(null);
      this.style = {};
      this.children = [];
      this.childNodes = this.children;
      this.parentNode = null;
      this.isConnected = true;
      this.listeners = new Map();
      this._text = "";
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    hasAttribute(k) { return k in this.attrs; }
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
    removeChild(c) {
      const idx = this.children.indexOf(c);
      if (idx >= 0) this.children.splice(idx, 1);
      c.parentNode = null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      if (!this.listeners.has(type)) return;
      this.listeners.set(type, this.listeners.get(type).filter((x) => x !== fn));
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent || "").join("");
    }
    set textContent(v) {
      this._text = String(v);
      this.children.length = 0;
    }
    querySelector(sel) {
      const walk = (n) => {
        for (const c of n.children) {
          if (c.nodeType !== 1) continue;
          if (sel === ".t3-tel-ctx-card .t3-roll-num" && c.className.includes("t3-roll-num") && c.parentNode?.className?.includes("t3-tel-ctx-card")) return c;
          if (sel === ".t3-tel-speed-big .t3-roll-num" && c.className.includes("t3-roll-num") && c.parentNode?.className?.includes("t3-tel-speed-big")) return c;
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(this);
    }
  }

  const mkText = (s) => ({ nodeType: 3, nodeValue: String(s), textContent: String(s) });
  const mkRoll = (label) => {
    const roll = new MiniEl("span");
    roll.className = "t3-roll-num";
    roll.setAttribute("aria-label", label);
    const hiddenDrum = new MiniEl("span");
    hiddenDrum.className = "t3-roll-col";
    hiddenDrum.setAttribute("aria-hidden", "true");
    hiddenDrum.appendChild(mkText("01234567890123456789"));
    roll.appendChild(hiddenDrum);
    return roll;
  };

  const docEl = new MiniEl("html");
  const body = new MiniEl("body");
  const inlinePanel = new MiniEl("div");

  // Simulate real __T3RollNum odometer DOM that previously caused "789%" & "01234567890123456789 tok/s"
  const detailsCard = new MiniEl("div");
  const ctxCard = new MiniEl("div");
  ctxCard.className = "t3-tel-ctx-card";
  ctxCard.appendChild(mkText("上下文 "));
  ctxCard.appendChild(mkRoll("44%"));
  const spdWrap = new MiniEl("div");
  spdWrap.className = "t3-tel-speed-big";
  spdWrap.appendChild(mkRoll("29"));
  spdWrap.appendChild(mkText(" tok/s"));
  const quotaWrap = new MiniEl("div");
  quotaWrap.appendChild(mkText("Gemini · 每周额度 "));
  quotaWrap.appendChild(mkRoll("95%"));
  detailsCard.appendChild(ctxCard);
  detailsCard.appendChild(spdWrap);
  detailsCard.appendChild(quotaWrap);

  const titleControls = new MiniEl("div");
  titleControls.getBoundingClientRect = () => ({ left: 1120, width: 100 });
  const chatCol = new MiniEl("div");
  let chatColRect = { left: 0, right: 1280, width: 1280 };
  chatCol.getBoundingClientRect = () => chatColRect;

  const storage = new Map();
  const docListeners = new Map();
  const winListeners = new Map();
  const timers = [];

  const doc = {
    hidden: false,
    documentElement: docEl,
    body,
    createElement: (t) => new MiniEl(t),
    createTextNode: mkText,
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      if (docListeners.has(type)) docListeners.set(type, docListeners.get(type).filter((x) => x !== fn));
    },
    querySelector: (sel) => {
      if (sel === "[data-chat-column]") return chatCol;
      if (sel === '[data-thread-details-panel="inline"]') return inlinePanel;
      if (sel === "[data-thread-details-card]") return detailsCard;
      if (sel === "[data-workspace-titlebar-controls]") return titleControls;
      return null;
    },
  };
  const win = {
    innerWidth: 1280,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener: () => {},
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
  };

  const sandbox = { window: win, document: doc, globalThis: { __t3QuotaUi: { isZh: () => true } }, Set, Map, Math, String, Boolean, Number, parseInt };
  vm.runInNewContext(`${zenSrc}\ninitZenFluidRibbon();`, sandbox);

  assert.equal(docEl.getAttribute("data-t3-zen"), "on", "Zen mode must default to on");
  assert.equal(docEl.getAttribute("data-t3-zen-left"), "closed");
  assert.equal(docEl.getAttribute("data-t3-zen-right"), "closed");
  assert.equal(body.children.some((c) => c.className.includes("t3-zen-dock-launcher")), false, "Bottom-left dock buttons must not be mounted");

  // Verify whisper telemetry reads aria-label from __T3RollNum and NEVER leaks 0123456789 / 789%
  win.__t3ZenController.syncWhisper();
  const whisperWrap = body.children.find((c) => c.className === "t3-zen-whisper-wrap");
  const whisperBtn = whisperWrap.children[0];
  assert.equal(whisperWrap.style.right, "170px", "When Right Panel is closed, whisper bar sits 10px left of native titlebar controls");
  assert.equal(whisperBtn.textContent, "上下文 44% · 29 tok/s · Gemini 95%", "Whisper bar must display exact rolling values without odometer digit leak");
  assert.ok(!whisperBtn.textContent.includes("0123456789"), "Must never leak odometer drum digits");

  // When Right Panel (file viewer/preview tabs) opens side-by-side, whisper anchors inside chat column (zero tab overlap!)
  chatColRect = { left: 0, right: 720, width: 720 };
  win.__t3ZenController.syncWhisper();
  assert.equal(whisperWrap.style.display, "");
  assert.equal(whisperWrap.style.right, "572px", "When Right Panel is open side-by-side, whisper must stay inside chat column (1280 - (720 - 12))");

  // When Right Panel is maximized away over chat, whisper hides cleanly so it never covers the Right Panel tab strip
  chatCol.setAttribute("data-chat-column-maximized-away", "true");
  win.__t3ZenController.syncWhisper();
  assert.equal(whisperWrap.style.display, "none", "When Right Panel is maximized, whisper bar must hide cleanly");
  chatCol.removeAttribute("data-chat-column-maximized-away");
  chatColRect = { left: 0, right: 1280, width: 1280 };
  win.__t3ZenController.syncWhisper();
  assert.equal(whisperWrap.style.display, "");

  // Right / Left mutual exclusion + Escape dismiss + Cmd+B toggle
  win.__t3ZenController.setRight(true);
  assert.equal(docEl.getAttribute("data-t3-zen-right"), "open");
  for (const fn of docListeners.get("keydown") || []) fn({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(docEl.getAttribute("data-t3-zen-right"), "closed", "Escape must close open right drawer");

  for (const fn of docListeners.get("keydown") || []) fn({ key: "b", metaKey: true, shiftKey: false, altKey: false, preventDefault() {}, stopPropagation() {} });
  assert.equal(docEl.getAttribute("data-t3-zen-left"), "open", "Cmd+B must open left floating Glass drawer");
  win.__t3ZenController.setLeft(false);

  // macOS Auto-Hide Dock style left-edge hover auto-peek & auto-retract
  const beforeTimers = timers.length;
  for (const fn of docListeners.get("pointermove") || []) fn({ clientX: 4, clientY: 220, buttons: 0 });
  assert.ok(timers.length > beforeTimers, "Left-edge hover within 8px must schedule 180ms auto-peek timer");
  timers[timers.length - 1]();
  assert.equal(docEl.getAttribute("data-t3-zen-left"), "open", "180ms left-edge dwell must auto-open floating left sidebar");
  const retractBefore = timers.length;
  for (const fn of docListeners.get("pointermove") || []) fn({ clientX: 420, clientY: 220, buttons: 0 });
  assert.ok(timers.length > retractBefore, "Moving pointer out of unpinned sidebar must schedule 260ms auto-retract");
  timers[timers.length - 1]();
  assert.equal(docEl.getAttribute("data-t3-zen-left"), "closed", "260ms pointer leave must auto-retract unpinned sidebar");

  // Toggle Classic mode and verify persistence + clean dispose
  win.__t3ZenController.setZen(false);
  assert.equal(docEl.getAttribute("data-t3-zen"), "off");
  assert.equal(storage.get("t3-glass-zen-mode"), "off");
  win.__t3ZenController.dispose();
  assert.equal(docEl.getAttribute("data-t3-zen"), null);
});

test("patchRouterViewTransitionBundle enables directional Apple GPU View Transitions and full-app Apple spring physics CSS", () => {
  const sample = 'function Cye(e){return z6({routeTree:Sye,history:loe(e),context:{},defaultPreload:`intent`})}';
  const patched = patchRouterViewTransitionBundle(sample);
  assert.ok(patched.includes('defaultViewTransition:{types:function(e)'), "must inject defaultViewTransition into TanStack Router");
  assert.ok(patched.includes('["t3-apple-forward"]') && patched.includes('["t3-apple-back"]') && patched.includes('["t3-apple-route"]'), "must emit directional Apple view transition types");
  assert.equal(patchRouterViewTransitionBundle(patched), patched, "patchRouterViewTransitionBundle must be idempotent");

  // Must also upgrade an existing v1 bundle (t3-apple-route only) cleanly in-place
  const v1Sample = 'function Cye(e){return z6({routeTree:Sye,history:loe(e),context:{},defaultPreload:`intent`,defaultViewTransition:{types:function(e){try{return["t3-apple-route"]}catch{return!1}}}})}';
  const upgraded = patchRouterViewTransitionBundle(v1Sample);
  assert.ok(upgraded.includes('["t3-apple-forward"]'), "must upgrade v1 view transition snippet to directional v2");
  assert.equal(patchRouterViewTransitionBundle(upgraded), upgraded, "upgraded v2 snippet must be idempotent");

  // Execute injected types(info) predicate to verify directional semantics & same-path suppression
  let capturedCfg = null;
  const ctx = {
    Sye: {},
    loe: () => ({}),
    z6: (cfg) => { capturedCfg = cfg; return cfg; },
    document: { hidden: false },
    window: { matchMedia: () => ({ matches: false }) },
    String,
  };
  vm.runInNewContext(`${patched}\nCye();`, ctx);
  assert.ok(capturedCfg && typeof capturedCfg.defaultViewTransition?.types === "function");
  assert.equal(capturedCfg.defaultViewTransition.types({ pathChanged: false }), false, "same-path search/hash updates must NOT flash");
  assert.deepEqual(
    Array.from(capturedCfg.defaultViewTransition.types({ pathChanged: true, fromLocation: { pathname: "/" }, toLocation: { pathname: "/env/t1" } })),
    ["t3-apple-route"],
    "empty <-> thread switches must use t3-apple-route"
  );
  assert.deepEqual(
    Array.from(capturedCfg.defaultViewTransition.types({ pathChanged: true, fromLocation: { pathname: "/env/t1" }, toLocation: { pathname: "/settings/general" } })),
    ["t3-apple-forward"],
    "entering settings/usage/issues/PRs must use t3-apple-forward"
  );
  assert.deepEqual(
    Array.from(capturedCfg.defaultViewTransition.types({ pathChanged: true, fromLocation: { pathname: "/usage" }, toLocation: { pathname: "/env/t1" } })),
    ["t3-apple-back"],
    "returning from usage/settings to chat must use t3-apple-back"
  );
  ctx.document.hidden = true;
  assert.equal(capturedCfg.defaultViewTransition.types({ pathChanged: true, fromLocation: { pathname: "/" }, toLocation: { pathname: "/usage" } }), false, "hidden document must skip view transition");

  // Full-app Apple spring physics & component motion CSS invariants
  const css = buildInjectedAssets("zh").cssText;
  assert.ok(css.includes("--apple-spring-smooth: linear("), "must define SwiftUI-calibrated linear() smooth spring token");
  assert.ok(css.includes("--apple-spring-snappy: linear("), "must define SwiftUI-calibrated linear() snappy spring token");
  assert.ok(css.includes("--apple-spring-bouncy: linear("), "must define SwiftUI-calibrated linear() bouncy spring token");
  assert.ok(css.includes('html:active-view-transition-type(t3-apple-forward) [data-slot="sidebar-inset"]'), "forward view-transition-name must only activate during transition");
  assert.ok(css.includes('html:active-view-transition-type(t3-apple-back) [data-slot="sidebar-inset"]'), "back view-transition-name must only activate during transition");
  assert.ok(css.includes('[data-slot="command-dialog-popup"]'), "Spotlight command palette must have Apple spring transition");
  assert.ok(css.includes('[data-slot="switch"]:active:not(:disabled) [data-slot="switch-thumb"]'), "Apple Switch must include squishy horizontal thumb stretch on press");
  assert.ok(css.includes(".chat-scroll-to-bottom button"), "Scroll-to-bottom floating pill must have frosted spring motion");
  assert.ok(css.includes("pointer-events: none !important;"), "view transition overlay must stay click-through for rapid interruptible switching");
});
