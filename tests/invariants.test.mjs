import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Lightweight balanced-brace CSS parser (zero external deps).
 * Returns top-level rules and nested rules inside @media blocks.
 */
function parseCssRules(rawCss) {
  const css = stripCssComments(rawCss);
  const rules = [];
  let i = 0;
  const n = css.length;

  function skipWs() {
    while (i < n && /\s/.test(css[i])) i++;
  }

  function readBlock(mediaCtx = null) {
    while (i < n) {
      skipWs();
      if (i >= n) break;
      if (css[i] === "}") {
        i++;
        return;
      }
      const headerStart = i;
      while (i < n && css[i] !== "{" && css[i] !== ";" && css[i] !== "}") i++;
      if (i >= n || css[i] === "}") continue;
      if (css[i] === ";") {
        i++;
        continue;
      }
      const header = css.slice(headerStart, i).trim();
      i++; // consume '{'
      if (header.startsWith("@media")) {
        readBlock(header);
      } else if (header.startsWith("@keyframes") || header.startsWith("@-webkit-keyframes") || header.startsWith("@property") || header.startsWith("@supports")) {
        let depth = 1;
        while (i < n && depth > 0) {
          if (css[i] === "{") depth++;
          else if (css[i] === "}") depth--;
          i++;
        }
      } else {
        const bodyStart = i;
        let depth = 1;
        while (i < n && depth > 0) {
          if (css[i] === "{") depth++;
          else if (css[i] === "}") depth--;
          i++;
        }
        const body = css.slice(bodyStart, i - 1);
        const decls = [];
        for (const rawDecl of body.split(";")) {
          const idx = rawDecl.indexOf(":");
          if (idx === -1) continue;
          const prop = rawDecl.slice(0, idx).trim().toLowerCase();
          const val = rawDecl.slice(idx + 1).trim();
          if (prop) decls.push({ prop, val });
        }
        const selectors = header
          .split(",")
          .map(s => s.replace(/\s+/g, " ").trim())
          .filter(Boolean);
        rules.push({ media: mediaCtx, selectors, decls });
      }
    }
  }

  readBlock(null);
  return rules;
}

test("syntax check: all .mjs files pass node --check and all .sh files pass bash -n", () => {
  const mjsFiles = [
    "scripts/patch-asar.mjs",
    "scripts/apply-source-patches.mjs",
    "tests/gemini-sidebar.test.mjs",
    "tests/invariants.test.mjs",
    "tests/update.test.mjs",
  ];
  for (const rel of mjsFiles) {
    execFileSync(process.execPath, ["--check", path.join(ROOT, rel)], { stdio: "pipe" });
  }
  for (const rel of ["install.sh", "uninstall.sh"]) {
    execFileSync("bash", ["-n", path.join(ROOT, rel)], { stdio: "pipe" });
  }
});

test("zero external runtime dependencies: .mjs files only import node:* or local paths", () => {
  const mjsFiles = [
    "scripts/patch-asar.mjs",
    "scripts/apply-source-patches.mjs",
    "tests/gemini-sidebar.test.mjs",
    "tests/invariants.test.mjs",
    "tests/update.test.mjs",
  ];
  const importRe = /^\s*import\s+(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/gm;
  for (const rel of mjsFiles) {
    const src = read(rel);
    for (const m of src.matchAll(importRe)) {
      const spec = m[1];
      assert.ok(
        spec.startsWith("node:") || spec.startsWith("./") || spec.startsWith("../"),
        `${rel} imports external package "${spec}" (repo must remain zero-dependency)`,
      );
    }
  }
});

test("checksums.sha256 matches live SHA-256 digests of all 5 tracked payload files", () => {
  const expectedFiles = [
    "install.sh",
    "uninstall.sh",
    "scripts/patch-asar.mjs",
    "scripts/apply-source-patches.mjs",
    "scripts/stardust/v9-stardust.css",
  ];
  const lines = read("checksums.sha256").trim().split(/\r?\n/).filter(Boolean);
  assert.equal(lines.length, expectedFiles.length, "checksums.sha256 entry count mismatch");
  const seen = [];
  for (const line of lines) {
    const m = /^([0-9a-f]{64})  (.+)$/.exec(line);
    assert.ok(m, `Malformed checksum line: ${line}`);
    const [, expectedHash, relPath] = m;
    seen.push(relPath);
    const actualHash = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, relPath))).digest("hex");
    assert.equal(actualHash, expectedHash, `SHA-256 mismatch for ${relPath} — regenerate checksums.sha256`);
  }
  assert.deepEqual(seen, expectedFiles);
});

test("Chromium Backdrop Root CSS invariant: 4 Liquid Glass hosts never create backdrop roots", () => {
  const css = read("scripts/stardust/v9-stardust.css");
  const rules = parseCssRules(css);

  // Exact direct-host matchers (excluding pseudo-elements ::before/::after and descendant targets)
  const isDirectGlassHost = sel => {
    if (/::(?:before|after)\b/.test(sel)) return false;
    const stripped = sel
      .replace(/^(?:\.dark|\[data-theme="dark"\])\s+/, "")
      .replace(/:(?:hover|focus-within|focus|active|not\([^)]*\)|has\([^)]*\))+/g, m => (m.startsWith(":has(") ? m : ""))
      .trim();
    return [
      "[data-thread-details-card]",
      '[data-thread-details-panel="popover"] [data-thread-details-card]',
      '[data-slot="popover-popup"]:has([data-model-picker-content])',
      '[data-slot="popover-popup"]:has([data-thread-details-panel="popover"])',
      '[data-slot="composer-host"]',
      '[data-slot="composer-host"]:has([data-t3-working="true"])',
      '[data-slot="sidebar"][data-side="left"] [data-slot="sidebar-inner"]',
    ].includes(stripped);
  };

  for (const rule of rules) {
    if (rule.media && /prefers-reduced-motion/.test(rule.media)) continue;
    const matchedHosts = rule.selectors.filter(isDirectGlassHost);
    if (matchedHosts.length === 0) continue;

    for (const { prop, val } of rule.decls) {
      const cleanVal = val.replace(/\s*!important\s*$/i, "").trim().toLowerCase();
      if (prop === "opacity") {
        const num = Number(cleanVal);
        assert.ok(Number.isFinite(num) && num >= 1, `Backdrop-root violation: ${matchedHosts[0]} sets opacity: ${val}`);
      }
      if (prop === "clip-path") {
        assert.equal(cleanVal, "none", `Backdrop-root violation: ${matchedHosts[0]} sets clip-path: ${val}`);
      }
      if (prop === "transform") {
        assert.equal(cleanVal, "none", `Backdrop-root violation: ${matchedHosts[0]} sets transform: ${val}`);
      }
      if (prop === "scale") {
        assert.ok(cleanVal === "none" || cleanVal === "1", `Backdrop-root violation: ${matchedHosts[0]} sets scale: ${val}`);
      }
      if (prop === "isolation") {
        assert.equal(cleanVal, "auto", `Backdrop-root violation: ${matchedHosts[0]} sets isolation: ${val}`);
      }
      if (prop === "mix-blend-mode") {
        assert.equal(cleanVal, "normal", `Backdrop-root violation: ${matchedHosts[0]} sets mix-blend-mode: ${val}`);
      }
      if (prop === "will-change") {
        assert.equal(cleanVal, "auto", `Backdrop-root violation: ${matchedHosts[0]} sets will-change: ${val}`);
      }
      if (prop === "animation" || prop === "animation-fill-mode") {
        assert.ok(!/\b(?:forwards|both)\b/.test(cleanVal), `Backdrop-root violation: ${matchedHosts[0]} uses fill-mode forwards/both in ${prop}: ${val}`);
      }
    }
  }
});

test("Liquid Glass SVG refraction filters match 1-to-1 between v9-stardust.css and patch-asar.mjs", () => {
  const css = read("scripts/stardust/v9-stardust.css");
  const js = read("scripts/patch-asar.mjs");

  const cssIds = new Set([...css.matchAll(/url\(#(t3-lg-[a-zA-Z0-9_-]+)\)/g)].map(m => m[1]));
  const jsIds = new Set([...js.matchAll(/(?:mkFilter|mkSidebarPrismFilter)\(\s*["'](t3-lg-[a-zA-Z0-9_-]+)["']/g)].map(m => m[1]));

  assert.ok(cssIds.size >= 10, `Expected >= 10 SVG refraction filter refs, got ${cssIds.size}`);
  assert.deepEqual([...cssIds].sort(), [...jsIds].sort(), "Mismatch between CSS url(#t3-lg-*) and JS filter definitions");

  // Every ::before layer referencing a Liquid Glass SVG filter must keep background: transparent (zero muddy gray)
  const rules = parseCssRules(css);
  const beforeGlassRules = rules.filter(
    r =>
      r.selectors.some(s => /::before$/.test(s)) &&
      r.decls.some(d => d.prop === "filter" && /url\(#t3-lg-(?:popover|sidebar|composer|left)-/.test(d.val)),
  );
  assert.ok(beforeGlassRules.length >= 4, "Expected >= 4 primary Liquid Glass ::before refraction rules");
  for (const r of beforeGlassRules) {
    const bg = r.decls.find(d => d.prop === "background" || d.prop === "background-color");
    if (bg) {
      assert.match(bg.val, /^transparent(?:\s*!important)?$/i, `Muddy-gray violation on ${r.selectors[0]}: background=${bg.val}`);
    }
  }
});

test("zero-idle power & prefers-reduced-motion: all infinite animations are active-gated and every animation is reduced-motion neutralized", () => {
  const css = read("scripts/stardust/v9-stardust.css");
  const rules = parseCssRules(css);

  const animatedSelectors = new Set();
  const reducedAnimSelectors = new Set();
  const reducedTransSelectors = new Set();

  for (const rule of rules) {
    const isReduced = Boolean(rule.media && /prefers-reduced-motion\s*:\s*reduce/.test(rule.media));
    for (const { prop, val } of rule.decls) {
      const cleanVal = val.replace(/\s*!important\s*$/i, "").trim().toLowerCase();
      if (isReduced) {
        if (prop === "animation" && cleanVal === "none") {
          for (const s of rule.selectors) reducedAnimSelectors.add(s);
        }
        if (prop === "transition" && cleanVal === "none") {
          for (const s of rule.selectors) reducedTransSelectors.add(s);
        }
      } else if (prop === "animation" && cleanVal !== "none") {
        for (const s of rule.selectors) {
          animatedSelectors.add(s);
          if (/\binfinite\b/.test(cleanVal)) {
            assert.ok(
              s.includes('[data-t3-working="true"]') || s.includes(".t3-shimmer-text"),
              `Idle-power violation: infinite animation on non-working selector "${s}"`,
            );
          }
        }
      }
    }
  }

  assert.ok(animatedSelectors.size > 0, "Expected animated selectors in v9-stardust.css");
  for (const sel of animatedSelectors) {
    const baseSel = sel.replace(/^(?:\.dark|\[data-theme="dark"\])\s+/, "");
    assert.ok(
      reducedAnimSelectors.has(sel) || reducedAnimSelectors.has(baseSel),
      `Accessibility violation: animated selector "${sel}" is missing animation: none in @media (prefers-reduced-motion: reduce)`,
    );
  }

  for (const requiredTrans of [
    "[data-lg-thumb]",
    ".t3-roll-strip",
    ".t3-inspora-hover-pill",
    ".t3-inspora-active-pill",
    ".t3-seg-glider",
    ".t3-tel-led-cell",
    '[data-slot="collapsible-panel"]',
  ]) {
    assert.ok(
      reducedTransSelectors.has(requiredTrans),
      `Accessibility violation: "${requiredTrans}" is missing transition: none in @media (prefers-reduced-motion: reduce)`,
    );
  }
});

test("layout & regression guardrails: no ScrollArea width overflow, preserved roll suffix whitespace, zero Compact resurrection, zero stabilizer setInterval", () => {
  const css = read("scripts/stardust/v9-stardust.css");
  const js = read("scripts/patch-asar.mjs");

  // 1. Base UI ScrollArea horizontal clipping guard
  assert.doesNotMatch(css, /width\s*:\s*calc\(\s*100%\s*\+/, "width: calc(100% + ...) clips inside Base UI ScrollArea");

  // 2. Flex leading-space preservation for odometer suffixes like " tok/s"
  const rules = parseCssRules(css);
  const rollSfxRule = rules.find(
    r => !r.media && r.selectors.includes(".t3-roll-sfx") && r.decls.some(d => d.prop === "white-space" && /^pre\b/i.test(d.val)),
  );
  assert.ok(rollSfxRule, ".t3-roll-sfx must declare white-space: pre to prevent leading-space collapse");

  // 3. No resurrected 1-click Compact button hooks or styles
  assert.doesNotMatch(css, /t3-tel-compact/, "Removed t3-tel-compact CSS class must not reappear");
  assert.doesNotMatch(js, /t3-tel-compact|一键压缩/, "Removed 1-click Compact button must not reappear in patch-asar.mjs");

  // 4. Zero-timer client-side quota stabilizer (__t3StabilizeQuotaProviders)
  const stabStart = js.indexOf("function __t3StabilizeQuotaProviders(");
  const stabEnd = js.indexOf("function __T3RollNum(", stabStart);
  assert.ok(stabStart !== -1 && stabEnd > stabStart, "Could not locate __t3StabilizeQuotaProviders block");
  const stabBlock = js.slice(stabStart, stabEnd);
  assert.doesNotMatch(stabBlock, /\bsetInterval\s*\(/, "__t3StabilizeQuotaProviders must remain zero-timer (no setInterval)");
});

test("README.md stays synchronized with code: no removed Compact claims, matching version, complete directory tree", () => {
  const readme = read("README.md");
  const installSh = read("install.sh");

  // 1. Version parity between install.sh banner and README.md badge
  const installVer = /T3 Code Glass (v\d+\.\d+\.\d+)/.exec(installSh)?.[1];
  const readmeVer = /Version-(v\d+\.\d+\.\d+)/.exec(readme)?.[1];
  assert.ok(installVer && readmeVer, "Could not parse version strings from install.sh / README.md");
  assert.equal(readmeVer, installVer, `README.md (${readmeVer}) and install.sh (${installVer}) versions drifted`);

  // 2. No stale references to removed 1-click Compact button
  assert.doesNotMatch(readme, /一键压缩|1-click Compact/i, "README.md still mentions removed 1-click Compact feature");

  // 3. Repository tree lists core tracked files including tests
  for (const requiredRef of [
    "install.sh",
    "uninstall.sh",
    "checksums.sha256",
    "patch-asar.mjs",
    "apply-source-patches.mjs",
    "v9-stardust.css",
    "gemini-sidebar.test.mjs",
    "invariants.test.mjs",
    "update.test.mjs",
  ]) {
    assert.ok(readme.includes(requiredRef), `README.md directory tree is missing ${requiredRef}`);
  }
});
