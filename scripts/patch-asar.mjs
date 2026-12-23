#!/usr/bin/env node
/**
 * T3 Code Quota & Compact UI Patcher v1.2.0 (macOS app.asar in-place enhancer)
 *
 * Upstream projects & credits:
 * - Official T3 Code: https://github.com/pingdotgg/t3code (MIT License, Copyright (c) 2026 T3 Tools Inc.)
 * - Restrained Telemetry UI fork: https://github.com/nanami-0713/t3code (MIT License)
 * - T3 Stardust UX inspiration (Topbar Quota Pills, Model Picker Quota Badges, Burn-rate Forecast):
 *   https://github.com/zds-xiaoxin/xiaoxin-t3code (MIT License)
 *
 * Features applied by this patcher:
 * 1. Compact 2-Column Limits Grid + Dense Single-Card Pairing (e.g. Cursor + Grok side-by-side on one row).
 * 2. Multi-Account Side-by-Side Columns (e.g. Antigravity 1 on left, Antigravity 2 on right for instant 20x comparison).
 * 3. Verified Dynamic Multi-Account Credential Isolation & Sync: exact 35-char OAuth client secret boundary + OAuth verification + per-instance file isolation without breaking browser sign-in.
 * 4. Custom API Endpoint Visibility: surfaces custom Claude API endpoints cleanly in the Usage -> Limits panel.
 * 5. Instant Currency Switcher (¥ CNY / $ USD) with localStorage persistence & clean rounded RMB chart axes.
 * 6. Instant Language Switcher (中 / EN) + Full Usage (Cost / Tokens / Limits) Localization without app restart.
 * 7. Topbar Quota Pills: live compact multi-pool remaining % & reset countdown pills in the chat header (click to jump to Usage -> Limits).
 * 8. Model Picker Quota Badges: color-coded remaining % badges right inside the model picker & provider sidebar.
 * 9. Burn-rate Forecast: real-time depletion pace & time-to-cap forecast on every Usage -> Limits window card.
 *
 * SPDX-License-Identifier: MIT
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const __STARDUST_V9_CSS = fs.existsSync(path.join(__SCRIPT_DIR, "stardust/v9-stardust.css"))
  ? fs.readFileSync(path.join(__SCRIPT_DIR, "stardust/v9-stardust.css"), "utf8")
  : "";

function parseArgs(argv) {
  const opts = {
    app: "",
    lang: "zh",
    dryRun: false,
    requireCore: false,
    diagnoseAgy: false,
    profile: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--app" && argv[i + 1]) {
      opts.app = argv[++i];
    } else if (arg.startsWith("--app=")) {
      opts.app = arg.slice("--app=".length);
    } else if (arg === "--lang" && argv[i + 1]) {
      opts.lang = argv[++i].toLowerCase();
    } else if (arg.startsWith("--lang=")) {
      opts.lang = arg.slice("--lang=".length).toLowerCase();
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--require-core") {
      opts.requireCore = true;
    } else if (arg === "--diagnose-agy") {
      opts.diagnoseAgy = true;
    } else if (arg === "--profile" && argv[i + 1]) {
      opts.profile = argv[++i];
    } else if (arg.startsWith("--profile=")) {
      opts.profile = arg.slice("--profile=".length);
    }
  }
  if (!opts.diagnoseAgy && !opts.app) {
    throw new Error("Missing required --app <path-to-T3-Code.app>");
  }
  if (opts.lang !== "zh" && opts.lang !== "en") {
    throw new Error(`Unsupported --lang "${opts.lang}". Expected "zh" or "en".`);
  }
  return opts;
}

const BLOCK_SIZE = 4 * 1024 * 1024;

function computeIntegrity(buf) {
  const hash = crypto.createHash("sha256").update(buf).digest("hex");
  const blocks = [];
  for (let i = 0; i < buf.length; i += BLOCK_SIZE) {
    blocks.push(
      crypto
        .createHash("sha256")
        .update(buf.subarray(i, i + BLOCK_SIZE))
        .digest("hex"),
    );
  }
  return {
    algorithm: "SHA256",
    hash,
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

function getFileNode(header, relPath) {
  const parts = relPath.split("/").filter(Boolean);
  let cur = header;
  for (const part of parts) {
    if (!cur || !cur.files || !(part in cur.files)) return null;
    cur = cur.files[part];
  }
  return cur;
}

function listFilesRecursive(node, prefix = "", out = []) {
  if (!node || !node.files) return out;
  for (const [name, child] of Object.entries(node.files)) {
    const rel = prefix ? `${prefix}/${name}` : name;
    if (child.files) {
      listFilesRecursive(child, rel, out);
    } else if (!child.unpacked && child.offset !== undefined) {
      out.push(rel);
    }
  }
  return out;
}

export function buildInjectedAssets(defaultLang = "zh") {
  const safeDefaultLang = defaultLang === "en" ? "en" : "zh";
  const cssText = `/* T3 Code Quota UI v1.5.0 — Side-by-Side Accounts, Paired Single-Card Providers & Usage Toolbar */
.t3-quota-sections {
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  column-gap: 0.75rem !important;
  row-gap: 0.875rem !important;
  align-items: start !important;
}
@media (min-width: 768px) {
  .t3-quota-sections {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    grid-auto-flow: row dense !important;
  }
  .t3-quota-sections > :not(.t3-quota-col-1) {
    grid-column: 1 / -1 !important;
  }
  .t3-quota-sections > .t3-quota-col-1 {
    grid-column: span 1 / span 1 !important;
  }
}
.t3-quota-section {
  display: flex !important;
  flex-direction: column !important;
  gap: 0.375rem !important;
  min-width: 0 !important;
}
.t3-quota-grid {
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  gap: 0.5rem !important;
}
@media (min-width: 768px) {
  .t3-quota-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
  }
}
.t3-quota-grid-1 {
  display: grid !important;
  grid-template-columns: minmax(0, 1fr) !important;
  gap: 0.5rem !important;
}
.t3-quota-card {
  display: grid !important;
  align-items: center !important;
  column-gap: 0.75rem !important;
  row-gap: 0.375rem !important;
  padding: 0.5rem 0.75rem !important;
  grid-template-columns: 8.5rem minmax(0, 1fr) !important;
}
.t3-usage-yaxis {
  width: 4.25rem !important;
}
.t3-usage-xaxis {
  padding-left: 4.75rem !important;
}
/* v1.2.1: Vivid Model Picker Badges, Full-width Burn-rate Forecast & Draggable Starship Reasoning Effort Slider */
.t3-q-ok {
  color: #10b981;
}
.t3-q-warn {
  color: #f59e0b;
}
.t3-q-danger {
  color: #ef4444;
}
.t3-mp-quota-badge {
  display: inline-flex;
  align-items: center;
  height: 1.22rem;
  padding: 0 0.44rem;
  border-radius: 9999px;
  font-size: 11px;
  line-height: 1;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
  border: 1px solid transparent;
}
.t3-mp-quota-ok {
  color: #10b981;
  background: color-mix(in oklab, #10b981 18%, transparent);
  border-color: color-mix(in oklab, #10b981 42%, transparent);
}
.t3-mp-quota-warn {
  color: #f59e0b;
  background: color-mix(in oklab, #f59e0b 20%, transparent);
  border-color: color-mix(in oklab, #f59e0b 45%, transparent);
}
.t3-mp-quota-danger {
  color: #ef4444;
  background: color-mix(in oklab, #ef4444 20%, transparent);
  border-color: color-mix(in oklab, #ef4444 48%, transparent);
}
.t3-mp-provider-pill {
  position: absolute;
  top: 0px;
  right: 0px;
  z-index: 40;
  pointer-events: none;
  padding: 0 3px;
  height: 12px;
  line-height: 12px;
  border-radius: 9999px;
  font-size: 8.5px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  background: var(--background);
  box-shadow: 0 0 0 1px color-mix(in oklab, currentColor 42%, var(--border));
}
.t3-burn-row {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-top: 0.25rem;
  margin-top: 0.1rem;
  border-top: 1px dashed color-mix(in oklab, var(--border) 62%, transparent);
}
.t3-burn-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.32rem;
  max-width: 100%;
  padding: 0.16rem 0.48rem;
  border-radius: 6px;
  border: 1px solid transparent;
  font-size: 11px;
  line-height: 1.3;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.t3-burn-dot {
  width: 5.5px;
  height: 5.5px;
  border-radius: 999px;
  background: currentColor;
  flex-shrink: 0;
  opacity: 0.9;
}
.t3-burn-ok {
  color: #10b981;
  background: color-mix(in oklab, #10b981 14%, transparent);
  border-color: color-mix(in oklab, #10b981 30%, transparent);
}
.t3-burn-warn {
  color: #f59e0b;
  background: color-mix(in oklab, #f59e0b 15%, transparent);
  border-color: color-mix(in oklab, #f59e0b 34%, transparent);
}
.t3-burn-danger {
  color: #ef4444;
  background: color-mix(in oklab, #ef4444 16%, transparent);
  border-color: color-mix(in oklab, #ef4444 38%, transparent);
}
.t3-burn-muted {
  color: var(--muted-foreground);
  background: color-mix(in oklab, var(--muted) 65%, transparent);
  border-color: color-mix(in oklab, var(--border) 70%, transparent);
}
${__STARDUST_V9_CSS}
`;

  const runtimeJsText = `(function(){
  const LANG_KEY = "t3code:quota-ui-lang";
  const CURR_KEY = "t3code:quota-ui-currency";
  const RATE_KEY = "t3code:quota-ui-fx-rate";
  const __scriptDefaultLang = (typeof document !== "undefined" && document.currentScript && document.currentScript.getAttribute("data-default-lang")) || "${safeDefaultLang}";
  const DEFAULT_LANG = __scriptDefaultLang === "en" ? "en" : "zh";
  const DEFAULT_RATE = 7.25;

  const EN_TO_ZH = {
    "New thread": "新建对话",
    "No project": "无项目",
    "Choose a project": "选择项目",
    "Working": "进行中",
    "Pinned": "已置顶",
    "Projects": "项目",
    "Done": "已完成",
    "Failed": "失败",
    "Cancelled": "已取消",
    "Waiting": "等待中",
    "Approval": "待审批",
    "Setting up": "准备中",
    "Settings": "设置",
    "General": "通用",
    "Appearance": "外观",
    "Chat": "对话",
    "Diffs & PRs": "差异与 PR",
    "Diffs & pull requests": "差异与拉取请求",
    "Keybindings": "快捷键",
    "Providers": "模型提供方",
    "Threads": "线程",
    "Browser": "浏览器",
    "Devices": "设备",
    "Scheduled tasks": "计划任务",
    "Source control": "源代码管理",
    "Worktrees": "工作树",
    "Environments": "运行环境",
    "Sharing & access": "共享与访问",
    "Secrets": "密钥",
    "Maintenance": "维护",
    "About": "关于",
    "Voice": "语音",
    "Archive": "归档",
    "Agents": "代理",
    "Code": "代码",
    "Connections": "连接",
    "Usage": "用量与配额",
    "Usage limits": "配额限制",
    "Limits": "限额",
    "Context": "上下文",
    "Context window": "上下文窗口",
    "Lineage": "分支脉络",
    "Side chats": "旁路会话",
    "Compact": "压缩",
    "Other model pools": "其他模型配额池",
    "Other active subscriptions": "其他活跃订阅",
    "Full limits panel": "完整配额面板",
    "Refresh quota": "刷新配额",
    "Cached context": "已缓存上下文",
    "Uncached context": "未缓存上下文",
    "Used context": "已用上下文",
    "Free space": "剩余空间",
    "Autocompact buffer": "自动压缩缓冲",
    "Prompt cache": "提示词缓存",
    "First answer": "首屏回复",
    "Gen speed": "生成速度",
    "End-to-end": "端到端速度",
    "Duration": "耗时",
    "Wall time": "总耗时",
    "Local": "本地",
    "Worktree": "工作树",
    "Default": "默认",
    "Plan": "规划",
    "Full access": "完全访问",
    "Auto": "自动",
    "Auto-accept edits": "自动接受编辑",
    "Supervised": "受监督",
    "Approval required": "需审批",
    "Check for updates": "检查更新",
    "Check for Updates": "检查更新",
    "Install update": "安装更新",
    "Restart to update": "重启以更新",
    "All environments": "全部环境",
    "All providers": "全部厂商"
  };

  const ZH_TO_EN = {};
  for (const [en, zh] of Object.entries(EN_TO_ZH)) {
    if (!(zh in ZH_TO_EN)) ZH_TO_EN[zh] = en;
  }

  const WINDOW_LABELS_ZH = {
    "Gemini · Weekly": "Gemini · 每周额度",
    "Gemini · 5-hour": "Gemini · 5 小时额度",
    "Session": "当前会话",
    "Weekly": "每周额度",
    "Monthly": "每月额度",
    "Monthly spend": "月度消费",
    "Monthly credit limit": "月度额度上限",
    "Overall": "总配额",
    "Cursor Models": "Cursor 模型",
    "Other Models": "第三方模型",
    "Custom API": "自定义 API",
    "Go · Session": "Go · 当前会话",
    "Go · Weekly": "Go · 每周额度",
    "Go · Monthly": "Go · 每月额度",
    "5-hour window": "5小时窗口",
    "7-day window": "7天窗口",
    "5-hour reset": "5小时重置券",
    "Weekly reset": "每周重置券",
    "Full reset": "全量重置券"
  };

  function getLang() {
    try {
      const v = window.localStorage.getItem(LANG_KEY);
      if (v === "zh" || v === "en") return v;
    } catch {}
    return DEFAULT_LANG;
  }

  function getCurrency() {
    try {
      const v = window.localStorage.getItem(CURR_KEY);
      if (v === "CNY" || v === "USD") return v;
    } catch {}
    return "USD";
  }

  function getRate() {
    try {
      const raw = window.localStorage.getItem(RATE_KEY);
      if (raw !== null) {
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0) return n;
      }
    } catch {}
    return DEFAULT_RATE;
  }

  function translateWindowLabel(label) {
    if (!label || typeof label !== "string" || getLang() !== "zh") return label;
    if (label in WINDOW_LABELS_ZH) return WINDOW_LABELS_ZH[label];
    let out = label;
    out = out.replace(/Claude\\s*&\\s*GPT\\s*\\(shared\\)/gi, "Claude / GPT 共享");
    out = out.replace(/^Weekly\\s*·\\s*/, "每周额度 · ");
    out = out.replace(/^Session\\s*·\\s*/, "当前会话 · ");
    out = out.replace(/\\s*·\\s*5-hour$/i, " · 5小时");
    out = out.replace(/\\s*·\\s*5h$/i, " · 5小时");
    out = out.replace(/\\s*·\\s*7-day$/i, " · 7天");
    out = out.replace(/\\s*·\\s*7d$/i, " · 7天");
    out = out.replace(/\\s*·\\s*Weekly$/i, " · 每周");
    out = out.replace(/\\s*·\\s*Monthly$/i, " · 每月");
    out = out.replace(/\\s*·\\s*Quota$/i, " · 配额");
    return out;
  }

  const SKIP_SELECTOR = "[data-quota-ui-managed], .chat-markdown, .composer-tiptap, pre, code, [data-thread-terminal-drawer], [data-file-explorer], script, style, textarea, input";
  const origNodeMap = new WeakMap();

  function applyDomI18n(root) {
    if (!root) return;
    const zhMode = getLang() === "zh";
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const val = node.nodeValue;
      if (!val) continue;
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP_SELECTOR)) continue;
      const trimmed = val.trim();
      if (!trimmed) continue;
      if (zhMode) {
        if (trimmed in EN_TO_ZH) {
          const replacement = EN_TO_ZH[trimmed];
          if (replacement && trimmed !== replacement) {
            if (!origNodeMap.has(node)) origNodeMap.set(node, val);
            node.nodeValue = val.replace(trimmed, replacement);
          }
        }
      } else {
        if (origNodeMap.has(node)) {
          const orig = origNodeMap.get(node);
          origNodeMap.delete(node);
          if (val !== orig) node.nodeValue = orig;
        } else if (trimmed in ZH_TO_EN) {
          const replacement = ZH_TO_EN[trimmed];
          if (replacement && trimmed !== replacement) {
            origNodeMap.set(node, val);
            node.nodeValue = val.replace(trimmed, replacement);
          }
        }
      }
    }
  }

  function syncDataset() {
    const lang = getLang();
    const curr = getCurrency();
    document.documentElement.dataset.quotaUiLang = lang;
    document.documentElement.dataset.quotaUiCurrency = curr;
  }

  function emitChange() {
    syncDataset();
    if (document.body) applyDomI18n(document.body);
    window.dispatchEvent(
      new CustomEvent("t3-quota-ui:change", {
        detail: { lang: getLang(), currency: getCurrency(), rate: getRate() }
      })
    );
  }

  function fmtDurShort(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const zh = getLang() === "zh";
    const mins = Math.max(1, Math.round(ms / 60000));
    if (mins < 60) return zh ? mins + "分" : mins + "m";
    const hrs = Math.round(mins / 60);
    if (hrs < 48) return zh ? hrs + "h" : hrs + "h";
    const days = Math.round(hrs / 24);
    return zh ? days + "天" : days + "d";
  }

  function fmtDurLong(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    const zh = getLang() === "zh";
    const totalMins = Math.max(1, Math.round(ms / 60000));
    if (totalMins < 60) return zh ? totalMins + "分钟" : totalMins + "m";
    const totalHrs = Math.floor(totalMins / 60);
    const remMins = totalMins % 60;
    if (totalHrs < 24) {
      if (zh) return remMins > 0 ? totalHrs + "小时" + remMins + "分" : totalHrs + "小时";
      return remMins > 0 ? totalHrs + "h " + remMins + "m" : totalHrs + "h";
    }
    const days = Math.floor(totalHrs / 24);
    const remHrs = totalHrs % 24;
    if (zh) return remHrs > 0 ? days + "天" + remHrs + "小时" : days + "天";
    return remHrs > 0 ? days + "d " + remHrs + "h" : days + "d";
  }

  function inferWindowDurationMs(win, remMs) {
    if (win && Number.isFinite(win.windowDurationMs) && win.windowDurationMs > 0) return win.windowDurationMs;
    const kind = String(win?.kind || "").toLowerCase();
    const lbl = String(win?.label || "").toLowerCase();
    if (kind === "session" || /5[- ]?hour|5h|session|会话/.test(lbl)) return 5 * 3600000;
    if (kind === "weekly" || /7[- ]?day|7d|weekly|每周/.test(lbl)) return 7 * 86400000;
    if (kind === "monthly" || /month|每月|月度/.test(lbl)) return 30 * 86400000;
    if (Number.isFinite(remMs) && remMs > 0) {
      if (remMs <= 6 * 3600000) return 5 * 3600000;
      if (remMs <= 8 * 86400000) return 7 * 86400000;
      if (remMs <= 32 * 86400000) return 30 * 86400000;
    }
    return 0;
  }

  function computeBurnForecast(poolOrWin, nowInput) {
    if (!poolOrWin) return null;
    const zh = getLang() === "zh";
    const now = Number.isFinite(nowInput) ? nowInput : Date.now();
    const firstWin = Array.isArray(poolOrWin.columns)
      ? (poolOrWin.columns.find((c) => c && c.window)?.window || null)
      : poolOrWin;
    const rawRem = Number.isFinite(poolOrWin.remainingPercent)
      ? poolOrWin.remainingPercent
      : (firstWin && Number.isFinite(firstWin.usedPercent) ? Math.round(100 - firstWin.usedPercent) : null);
    if (rawRem === null || !Number.isFinite(rawRem)) return null;
    const remaining = Math.max(0, Math.min(100, rawRem));
    const used = 100 - remaining;

    if (firstWin && firstWin.id === "custom_api") return null;
    if (remaining >= 99) {
      return {
        tone: "ok",
        text: zh ? "满血可用" : "Full capacity",
        title: zh ? "当前窗口额度几乎未消耗" : "Window quota is at full capacity"
      };
    }
    if (remaining <= 0) {
      return {
        tone: "danger",
        text: zh ? "已触顶 · 等待重置" : "Depleted · awaiting reset",
        title: zh ? "当前窗口额度已耗尽" : "Window quota is depleted"
      };
    }

    const resetsAtMs = firstWin?.resetsAt ? Date.parse(firstWin.resetsAt) : NaN;
    const remMs = Number.isFinite(resetsAtMs) ? resetsAtMs - now : NaN;
    const durMs = inferWindowDurationMs({
      windowDurationMs:
        firstWin?.windowDurationMs ??
        (Number.isFinite(firstWin?.windowDurationMins) ? firstWin.windowDurationMins * 60000 : undefined),
      kind: poolOrWin.kind || firstWin?.kind,
      label: poolOrWin.label || firstWin?.label
    }, remMs);

    if (!Number.isFinite(remMs) || remMs <= 0 || !durMs || durMs <= remMs) {
      const tone = remaining >= 50 ? "ok" : remaining >= 20 ? "warn" : "danger";
      return {
        tone,
        text: zh ? (remaining >= 50 ? "节奏平稳 · 余量充足" : remaining >= 20 ? "注意消耗节奏" : "余量偏低") : (remaining >= 50 ? "Healthy headroom" : remaining >= 20 ? "Watch pace" : "Low quota"),
        title: ""
      };
    }

    const elapsedMs = durMs - remMs;
    if (elapsedMs < 120000) {
      return {
        tone: "ok",
        text: zh ? "新窗口刚重置" : "Fresh window",
        title: zh ? "窗口刚刚开始，暂无足够消耗样本" : "Window just reset"
      };
    }

    const ratePerMs = used / elapsedMs;
    const ttfMs = ratePerMs > 0 ? remaining / ratePerMs : Infinity;
    if (ttfMs < remMs * 0.92) {
      const durStr = fmtDurLong(ttfMs);
      const tone = ttfMs < remMs * 0.5 || remaining <= 20 ? "danger" : "warn";
      return {
        tone,
        text: zh ? "消耗偏快 · 约 " + durStr + " 后触顶" : "Fast · ~" + durStr + " to cap",
        title: zh
          ? "按当前消耗速率，预计将在重置前约 " + durStr + " 耗尽额度"
          : "At current burn rate, quota will hit 0% in ~" + durStr + " before reset"
      };
    }

    const projectedLeft = Math.max(0, Math.min(100, Math.round(remaining - ratePerMs * remMs)));
    return {
      tone: "ok",
      text: zh ? "节奏平稳 · 重置前够用 (余~" + projectedLeft + "%)" : "Steady · ~" + projectedLeft + "% at reset",
      title: zh
        ? "按当前速率，窗口重置时预计仍剩约 " + projectedLeft + "%"
        : "At current burn rate, ~" + projectedLeft + "% will remain at reset"
    };
  }

  function toneForRemaining(rem) {
    return rem <= 10 ? "danger" : rem <= 20 ? "warn" : "ok";
  }

  function extractWindows(entry) {
    if (!entry || entry.enabled === false || entry.available === false || entry.auth?.status === "unauthenticated") return [];
    const ul = entry?.usageLimits || entry?.snapshot?.usageLimits;
    if (!ul || ul.unavailable || !Array.isArray(ul.windows)) return [];
    return ul.windows.filter((w) => w && w.id !== "custom_api" && Number.isFinite(w.usedPercent));
  }

  function pickWindowForModel(windows, modelSlug, entry) {
    if (!windows || windows.length === 0) return null;
    let pool = windows;
    if (modelSlug) {
      const bareModel = String(modelSlug).split("/").pop().toLowerCase();
      const drv = String(entry?.driver || entry?.driverKind || entry?.provider || "").toLowerCase();
      const isAgy = drv === "antigravity" || windows.some((w) => /^(?:gemini|claude|gpt|3p)-/i.test(String(w?.id || "")));
      const isCur = drv === "cursor" || windows.some((w) => w?.id === "autoPercentUsed" || w?.id === "apiPercentUsed");
      const matchesModel = (w) => {
        if (Array.isArray(w.modelIds) && w.modelIds.length > 0) {
          return w.modelIds.some((m) => {
            const ml = String(m).split("/").pop().toLowerCase();
            return ml === bareModel || bareModel.includes(ml) || ml.includes(bareModel);
          });
        }
        if (isAgy) {
          const mFam = bareModel.match(/^(gemini|claude|gpt)-/)?.[1]
            || (bareModel.includes("gemini") ? "gemini" : bareModel.includes("claude") ? "claude" : bareModel.includes("gpt") ? "gpt" : "");
          const wid = String(w.id || "").toLowerCase();
          const wFam = wid.match(/^(gemini|claude|gpt|3p)-/)?.[1]
            || (wid.includes("gemini") ? "gemini" : wid.includes("claude") ? "claude" : wid.includes("gpt") ? "gpt" : "");
          if (mFam && wFam) return wFam === mFam || (wFam === "3p" && (mFam === "claude" || mFam === "gpt"));
        }
        if (isCur) {
          const isAuto = /^(auto|default|grok|composer)/.test(bareModel);
          if (w.id === "autoPercentUsed") return isAuto;
          if (w.id === "apiPercentUsed") return !isAuto;
        }
        return false;
      };
      const matched = windows.filter(matchesModel);
      if (matched.length > 0) {
        pool = matched;
        if (isAgy) {
          const prioritized = matched.filter((w) => {
            const wid = String(w.id || "").toLowerCase();
            if (bareModel.includes("argon") && wid.startsWith("gemini-argon-")) return true;
            if (bareModel.includes("carbon") && wid.startsWith("gemini-carbon-")) return true;
            if (bareModel.includes("flash") && wid.includes("flash")) return true;
            if (bareModel.includes("pro") && wid.includes("pro")) return true;
            return false;
          });
          if (prioritized.length > 0) pool = prioritized;
        }
      }
    }
    const kindOrder = { session: 0, weekly: 1, monthly: 2, other: 3 };
    return pool.slice().sort((a, b) => {
      const kd = (kindOrder[a.kind] ?? 3) - (kindOrder[b.kind] ?? 3);
      if (kd !== 0) return kd;
      return b.usedPercent - a.usedPercent;
    })[0] || null;
  }

  function inferPoolTag(entry, win, allWins, zh) {
    if (!win || !Array.isArray(allWins) || allWins.length < 2) return "";
    const drv = String(entry?.driver || entry?.driverKind || entry?.provider || "").toLowerCase();
    const wid = String(win.id || "").toLowerCase();
    const wlbl = String(win.label || "").toLowerCase();
    const isAgy = drv === "antigravity" || allWins.some((w) => /^(?:gemini|claude|gpt|3p)-/i.test(String(w?.id || "")));
    if (isAgy) {
      const hasMultiFam = new Set(allWins.map((w) => String(w?.id || "").toLowerCase().match(/^(gemini|claude|gpt|3p)/)?.[1]).filter(Boolean)).size > 1;
      if (!hasMultiFam) return "";
      if (wid.startsWith("gemini") || wlbl.includes("gemini")) return zh ? "Gemini 池" : "Gemini";
      if (wid.startsWith("claude") || wlbl.includes("claude")) return zh ? "Claude 池" : "Claude";
      if (wid.startsWith("gpt") || wlbl.includes("gpt")) return zh ? "GPT 池" : "GPT";
      if (wid.startsWith("3p")) return zh ? "第三方池" : "3P";
    }
    return "";
  }

  function getProviderQuota(entry, modelSlug, nowInput) {
    const wins = extractWindows(entry);
    if (wins.length === 0) return null;
    const now = Number.isFinite(nowInput) ? nowInput : Date.now();
    const target = pickWindowForModel(wins, modelSlug, entry);
    if (!target) return null;
    const remaining = Math.max(0, Math.min(100, Math.round(100 - target.usedPercent)));
    const remMs = target.resetsAt ? Date.parse(target.resetsAt) - now : NaN;
    const resetShort = Number.isFinite(remMs) && remMs > 0 ? fmtDurShort(remMs) : "";
    const zh = getLang() === "zh";
    const poolLabel = modelSlug ? inferPoolTag(entry, target, wins, zh) : "";
    const lines = wins.map((w) => {
      const r = Math.max(0, Math.min(100, Math.round(100 - w.usedPercent)));
      const wRemMs = w.resetsAt ? Date.parse(w.resetsAt) - now : NaN;
      const wReset = Number.isFinite(wRemMs) && wRemMs > 0 ? " · ↻ " + fmtDurLong(wRemMs) : "";
      const fc = computeBurnForecast(w, now);
      const fcTxt = fc ? " (" + fc.text + ")" : "";
      return translateWindowLabel(w.label || w.kind || w.id) + ": " + r + "%" + (zh ? " 剩余" : " left") + wReset + fcTxt;
    });
    const headerName = (entry.displayName || entry.driverKind || entry.provider || "") + (poolLabel ? " · " + poolLabel : "");
    return {
      remaining,
      tone: toneForRemaining(remaining),
      resetShort,
      poolLabel,
      windowId: target.id || "",
      tooltip: headerName + "\\n" + lines.join("\\n")
    };
  }

  let __activePopover = { id: null, el: null, cleanup: null };
  function closeActivePopover() {
    if (__activePopover.cleanup) { try { __activePopover.cleanup(); } catch {} }
    if (__activePopover.el) { try { __activePopover.el.remove(); } catch {} }
    __activePopover = { id: null, el: null, cleanup: null };
  }

  function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + " GB";
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + " MB";
    if (bytes >= 1024) return (bytes / 1024).toFixed(1) + " KB";
    return Math.round(bytes) + " B";
  }

  function __placePopover(pop, anchorEl, preferredSide) {
    const margin = 12;
    const gap = 8;
    const rect = anchorEl?.getBoundingClientRect?.();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const popW = pop.offsetWidth || 304;
    let left = rect ? rect.left + rect.width / 2 - popW / 2 : vw - popW - 24;
    if (preferredSide === "top-end" && rect) left = rect.right - popW;
    else if (preferredSide === "top-start" && rect) left = rect.left;
    left = Math.max(margin, Math.min(vw - popW - margin, left));

    const naturalH = pop.scrollHeight || pop.offsetHeight || 220;
    let topPos = 44;
    let maxH = vh - margin * 2;
    if (rect) {
      const spaceBelow = Math.max(0, vh - rect.bottom - margin - gap);
      const spaceAbove = Math.max(0, rect.top - margin - gap);
      const preferTop = preferredSide === "top" || preferredSide === "top-end" || preferredSide === "top-start";
      const openAbove = preferTop
        ? (spaceAbove >= naturalH || spaceAbove >= spaceBelow)
        : (spaceBelow < naturalH && spaceAbove > spaceBelow);
      if (openAbove) {
        maxH = Math.max(140, Math.min(vh - margin * 2, spaceAbove));
        const usedH = Math.min(naturalH, maxH);
        topPos = Math.max(margin, rect.top - usedH - gap);
      } else {
        maxH = Math.max(140, Math.min(vh - margin * 2, spaceBelow));
        const usedH = Math.min(naturalH, maxH);
        topPos = Math.max(margin, Math.min(vh - usedH - margin, rect.bottom + gap));
      }
    }
    pop.style.maxHeight = Math.round(maxH) + "px";
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(topPos) + "px";
  }

  function __el(tag, opts, ...children) {
    const node = document.createElement(tag);
    if (opts) {
      if (opts.className) node.className = opts.className;
      if (opts.style) node.style.cssText = opts.style;
      if (opts.text !== undefined) node.textContent = String(opts.text);
      if (opts.attrs) {
        for (const [k, v] of Object.entries(opts.attrs)) {
          if (v !== undefined && v !== null) node.setAttribute(k, String(v));
        }
      }
    }
    for (const c of children) {
      if (c === null || c === undefined || c === false) continue;
      node.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    }
    return node;
  }

  function openCacheCleaner() {
    const existing = document.getElementById("t3-cache-cleaner-modal");
    if (existing) existing.remove();
    const zh = getLang() === "zh";
    const backdrop = document.createElement("div");
    backdrop.id = "t3-cache-cleaner-modal";
    backdrop.className = "t3-cache-modal-backdrop";
    backdrop.setAttribute("data-quota-ui-managed", "true");
    const modal = document.createElement("div");
    modal.className = "t3-cache-modal";
    backdrop.appendChild(modal);
    const closeModal = () => {
      if (state.cleaning) return;
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeModal();
      }
    };
    document.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeModal(); });
    document.body.appendChild(backdrop);

    let state = { loading: true, cleaning: false, error: "", data: null, selected: new Set(), result: null };

    const makeLinearIcon = (size, pathDs) => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("width", String(size));
      svg.setAttribute("height", String(size));
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "1.8");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
      svg.setAttribute("aria-hidden", "true");
      svg.style.flexShrink = "0";
      for (let i = 0; i < pathDs.length; i += 1) {
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        p.setAttribute("d", pathDs[i]);
        svg.appendChild(p);
      }
      return svg;
    };

    function render() {
      modal.replaceChildren();
      const head = __el(
        "div",
        { style: "display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;" },
        __el(
          "div",
          null,
          __el(
            "div",
            { style: "display:flex;align-items:center;gap:7px;font-size:15px;font-weight:700;" },
            makeLinearIcon(16, ["M3 6h18", "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2", "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6", "M10 11v6", "M14 11v6"]),
            zh ? "macOS 磁盘缓存清理中心" : "macOS Disk Cache Cleaner"
          ),
          __el("div", { style: "font-size:11.5px;color:var(--v9-fg-2);margin-top:2px;", text: zh ? "先预览各目录占用再确认清理 · 绝不触碰会话数据库、项目与账号凭证" : "Preview exact sizes before cleaning · never touches databases, threads, or auth tokens" })
        )
      );
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "t3-pin-bar-btn";
      closeBtn.textContent = zh ? "关闭" : "Close";
      closeBtn.disabled = state.cleaning;
      closeBtn.onclick = () => closeModal();
      head.appendChild(closeBtn);
      modal.appendChild(head);

      if (state.loading) {
        const p = document.createElement("div");
        p.style.cssText = "padding:24px 0;text-align:center;font-size:12.5px;color:var(--v9-fg-2);";
        p.textContent = zh ? "正在扫描本机安全缓存目录…" : "Scanning safe cache directories…";
        modal.appendChild(p);
        return;
      }
      if (state.error) {
        const err = document.createElement("div");
        err.style.cssText = "padding:12px;border-radius:10px;background:var(--v9-bad-bg);color:var(--v9-bad);font-size:12px;";
        err.textContent = state.error;
        modal.appendChild(err);
        return;
      }
      if (state.result) {
        const ok = document.createElement("div");
        ok.style.cssText = "display:flex;align-items:center;gap:7px;padding:10px 12px;border-radius:8px;margin-bottom:10px;background:var(--v9-ok-bg);color:var(--v9-ok);font-size:12px;font-weight:600;";
        ok.appendChild(makeLinearIcon(14, ["M20 6 9 17l-5-5"]));
        ok.appendChild(document.createTextNode(
          zh
            ? "清理完成：已释放 " + fmtBytes(state.result.freedBytes) + "（共清理 " + state.result.removedFiles + " 个缓存文件）"
            : "Cleaned " + fmtBytes(state.result.freedBytes) + " (" + state.result.removedFiles + " files removed)"
        ));
        modal.appendChild(ok);
      }

      const items = state.data?.items || [];
      const list = document.createElement("div");
      list.style.cssText = "display:flex;flex-direction:column;gap:8px;margin-bottom:14px;";
      for (const item of items) {
        const row = document.createElement("label");
        row.className = "t3-cache-row";
        row.style.cursor = item.bytes > 0 ? "pointer" : "default";
        const left = document.createElement("div");
        left.style.cssText = "display:flex;align-items:flex-start;gap:8px;min-width:0;";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = state.selected.has(item.id);
        cb.disabled = item.bytes <= 0 || state.cleaning;
        cb.style.marginTop = "3px";
        cb.onchange = () => {
          if (cb.checked) state.selected.add(item.id);
          else state.selected.delete(item.id);
          render();
        };
        const info = __el(
          "div",
          { style: "min-width:0;" },
          __el("div", { style: "font-size:12.5px;font-weight:600;", text: zh ? item.labelZh : item.labelEn }),
          __el("div", { style: "font-size:11px;color:var(--v9-fg-2);margin-top:1px;", text: zh ? item.descZh : item.descEn }),
          __el("div", { style: "font-size:10.5px;color:var(--v9-fg-3);margin-top:2px;word-break:break-all;", text: item.displayPath || "" })
        );
        left.appendChild(cb);
        left.appendChild(info);
        const right = __el(
          "div",
          { style: "text-align:right;flex-shrink:0;" },
          __el("div", { style: "font-size:12.5px;font-weight:700;font-variant-numeric:tabular-nums;", text: fmtBytes(item.bytes) }),
          __el("div", { style: "font-size:10.5px;color:var(--v9-fg-3);", text: String(item.files || 0) + (zh ? " 个文件" : " files") })
        );
        row.appendChild(left);
        row.appendChild(right);
        list.appendChild(row);
      }
      modal.appendChild(list);

      let selBytes = 0;
      for (const it of items) { if (state.selected.has(it.id)) selBytes += it.bytes; }
      const foot = document.createElement("div");
      foot.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:10px;border-top:0.5px solid var(--v9-hair);";
      const summary = __el(
        "div",
        { style: "font-size:12px;color:var(--v9-fg-2);" },
        zh ? "已选可释放：" : "Selected to free: ",
        __el("b", { style: "color:var(--v9-fg);", text: fmtBytes(selBytes) })
      );
      const actions = document.createElement("div");
      actions.style.cssText = "display:flex;gap:8px;";
      const rescanBtn = document.createElement("button");
      rescanBtn.type = "button";
      rescanBtn.className = "t3-pin-bar-btn";
      rescanBtn.textContent = zh ? "重新扫描" : "Rescan";
      rescanBtn.disabled = state.cleaning;
      rescanBtn.onclick = () => scan();
      const cleanBtn = document.createElement("button");
      cleanBtn.type = "button";
      cleanBtn.className = "t3-pin-bar-btn send";
      cleanBtn.disabled = state.cleaning || state.selected.size === 0 || selBytes <= 0;
      cleanBtn.textContent = state.cleaning ? (zh ? "清理中…" : "Cleaning…") : (zh ? "确认清理所选 (" + fmtBytes(selBytes) + ")" : "Clean Selected (" + fmtBytes(selBytes) + ")");
      cleanBtn.onclick = async () => {
        state.cleaning = true;
        state.result = null;
        render();
        try {
          const ids = Array.from(state.selected).join(",");
          const resp = await fetch("/api/assets/__t3_cache_clean?confirm=1&ids=" + encodeURIComponent(ids), {
            method: "POST",
            headers: { "x-t3-quota-ui": "1" }
          });
          const json = await resp.json();
          if (!resp.ok) throw new Error(json.error || "Clean failed");
          state.result = json;
          state.data = json;
          state.selected = new Set((json.items || []).filter((x) => x.bytes > 0 && x.defaultSelected !== false).map((x) => x.id));
        } catch (e) {
          state.error = String(e.message || e);
        } finally {
          state.cleaning = false;
          render();
        }
      };
      actions.appendChild(rescanBtn);
      actions.appendChild(cleanBtn);
      foot.appendChild(summary);
      foot.appendChild(actions);
      modal.appendChild(foot);
    }

    async function scan() {
      state.loading = true;
      state.error = "";
      render();
      try {
        const resp = await fetch("/api/assets/__t3_cache_scan", {
          headers: { "x-t3-quota-ui": "1" }
        });
        const json = await resp.json();
        if (!resp.ok) throw new Error(json.error || "Scan failed");
        state.data = json;
        state.selected = new Set((json.items || []).filter((x) => x.bytes > 0 && x.defaultSelected !== false).map((x) => x.id));
      } catch (e) {
        state.error = String(e.message || e);
      } finally {
        state.loading = false;
        render();
      }
    }
    scan();
  }

  let __pinState = { active: false, pins: [], overlay: null, listeners: new Set() };
  function notifyPinListeners() {
    for (const fn of __pinState.listeners) { try { fn({ active: __pinState.active, count: __pinState.pins.length }); } catch {} }
  }
  function clearPinOverlay() {
    if (__pinState.overlay) { __pinState.overlay.remove(); __pinState.overlay = null; }
    __pinState.active = false;
    __pinState.pins = [];
    notifyPinListeners();
  }
  function renderPinOverlay() {
    const ov = __pinState.overlay;
    if (!ov) return;
    ov.replaceChildren();
    const zh = getLang() === "zh";
    __pinState.pins.forEach((pin, idx) => {
      const m = document.createElement("button");
      m.type = "button";
      m.className = "t3-pin-marker";
      m.style.left = pin.xPct.toFixed(1) + "%";
      m.style.top = pin.yPct.toFixed(1) + "%";
      m.textContent = String(idx + 1);
      m.title = pin.note || (zh ? "点击编辑批注" : "Click to edit note");
      m.onclick = (ev) => { ev.stopPropagation(); pin.editing = !pin.editing; renderPinOverlay(); };
      ov.appendChild(m);
      if (pin.editing) {
        const pop = document.createElement("div");
        pop.className = "t3-pin-popover";
        pop.style.left = Math.min(72, Math.max(4, pin.xPct)) + "%";
        pop.style.top = Math.min(76, Math.max(8, pin.yPct + 2)) + "%";
        pop.onclick = (ev) => ev.stopPropagation();
        const ta = document.createElement("textarea");
        ta.placeholder = zh ? "输入针对此处的修改意见…" : "Describe change for this spot…";
        ta.value = pin.note || "";
        ta.oninput = () => { pin.note = ta.value; };
        const bar = document.createElement("div");
        bar.style.cssText = "display:flex;justify-content:space-between;gap:6px;margin-top:6px;";
        const del = document.createElement("button");
        del.type = "button";
        del.className = "t3-pin-bar-btn";
        del.textContent = zh ? "删除" : "Delete";
        del.onclick = () => { __pinState.pins.splice(idx, 1); renderPinOverlay(); notifyPinListeners(); };
        const ok = document.createElement("button");
        ok.type = "button";
        ok.className = "t3-pin-bar-btn send";
        ok.textContent = zh ? "保存" : "Done";
        ok.onclick = () => { pin.editing = false; renderPinOverlay(); };
        bar.appendChild(del);
        bar.appendChild(ok);
        pop.appendChild(ta);
        pop.appendChild(bar);
        ov.appendChild(pop);
        setTimeout(() => ta.focus(), 10);
      }
    });
  }
  function findComposerEditor() {
    return document.querySelector('[data-testid="composer-editor"][contenteditable="true"], .composer-tiptap[contenteditable="true"], .composer-tiptap [contenteditable="true"], [data-chat-composer-form] [contenteditable="true"], [data-slot="composer"] [contenteditable="true"], [data-slot="composer"] textarea');
  }
  function findActivePreviewViewport(anchorEl) {
    const all = Array.from(document.querySelectorAll("[data-preview-viewport]"));
    if (all.length === 0) return null;
    if (all.length === 1) return all[0];
    const isVisible = (el) => {
      try {
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden" || Number.parseFloat(cs.opacity) === 0 || cs.pointerEvents === "none") return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      } catch {
        return false;
      }
    };
    const visible = all.filter(isVisible);
    const activeVisible = visible.filter((el) => el.getAttribute("data-preview-rendering") === "active");
    const pool = activeVisible.length > 0 ? activeVisible : (visible.length > 0 ? visible : all.filter((el) => el.getAttribute("data-preview-rendering") === "active"));
    const candidates = pool.length > 0 ? pool : all;
    if (candidates.length === 1 || !anchorEl || typeof anchorEl.getBoundingClientRect !== "function") {
      return candidates[0];
    }
    const ar = anchorEl.getBoundingClientRect();
    const ax = ar.left + ar.width / 2;
    let best = candidates[0];
    let bestScore = Infinity;
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      const insideX = ax >= r.left - 8 && ax <= r.right + 8;
      const dx = insideX ? 0 : Math.min(Math.abs(ax - r.left), Math.abs(ax - r.right));
      const dy = Math.abs(r.top - ar.bottom);
      const score = dx * 4 + dy;
      if (score < bestScore) { bestScore = score; best = el; }
    }
    return best;
  }
  function togglePreviewPins(anchorEl) {
    if (__pinState.active) { clearPinOverlay(); return; }
    const vp = findActivePreviewViewport(anchorEl);
    if (!vp) return;
    if (getComputedStyle(vp).position === "static") vp.style.position = "relative";
    const ov = document.createElement("div");
    ov.className = "t3-pin-overlay";
    ov.setAttribute("data-quota-ui-managed", "true");
    ov.addEventListener("click", (ev) => {
      const rect = ov.getBoundingClientRect();
      const xPct = Math.max(2, Math.min(98, ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 100));
      const yPct = Math.max(4, Math.min(96, ((ev.clientY - rect.top) / Math.max(1, rect.height)) * 100));
      __pinState.pins.forEach((p) => { p.editing = false; });
      __pinState.pins.push({ xPct, yPct, note: "", editing: true });
      renderPinOverlay();
      notifyPinListeners();
    });
    vp.appendChild(ov);
    __pinState.overlay = ov;
    __pinState.active = true;
    __pinState.pins = [];
    notifyPinListeners();
  }
  function sendPreviewPins(onCapture) {
    if (__pinState.pins.length === 0) return;
    const zh = getLang() === "zh";
    const lines = __pinState.pins.map((p, i) => (i + 1) + ". Pin #" + (i + 1) + " (" + p.xPct.toFixed(0) + "%, " + p.yPct.toFixed(0) + "%): " + (p.note?.trim() || (zh ? "请优化此处视觉/布局" : "Inspect and refine this spot")));
    const header = zh ? "[内置预览图钉批注]" : "[Preview Pin Annotations]";
    const payload = header + "\\n" + lines.join("\\n");
    if (typeof onCapture === "function") { try { onCapture(false); } catch {} }
    const ed = findComposerEditor();
    if (ed) {
      ed.focus();
      const textToInsert = ((ed.value ?? ed.textContent)?.trim() ? "\\n\\n" : "") + payload;
      let inserted = false;
      if (ed.tagName === "TEXTAREA" || ed.tagName === "INPUT") {
        try {
          const proto = ed.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          const nextVal = (ed.value || "") + textToInsert;
          if (setter) setter.call(ed, nextVal);
          else ed.value = nextVal;
          ed.dispatchEvent(new Event("input", { bubbles: true }));
          inserted = true;
        } catch {}
      } else {
        const beforeText = ed.textContent || "";
        try {
          const dt = new DataTransfer();
          dt.setData("text/plain", textToInsert);
          ed.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
          if ((ed.textContent || "").length > beforeText.length) inserted = true;
        } catch {}
        if (!inserted) {
          try {
            ed.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: textToInsert, bubbles: true, cancelable: true }));
            if ((ed.textContent || "").length > beforeText.length) inserted = true;
          } catch {}
        }
        if (!inserted) {
          try { inserted = Boolean(document.execCommand("insertText", false, textToInsert)); } catch {}
        }
      }
      if (!inserted && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(payload).catch(() => {});
      }
    } else if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(payload).catch(() => {});
    }
    clearPinOverlay();
  }
  function subscribePreviewPins(fn) {
    __pinState.listeners.add(fn);
    fn({ active: __pinState.active, count: __pinState.pins.length });
    return () => __pinState.listeners.delete(fn);
  }

  // ---- MIT Restrained Telemetry Engine (ported from nanami-0713/t3code for official v0.1.11+) ----
  function __parseTs(v) {
    if (v == null) return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string") {
      const ms = Date.parse(v);
      return Number.isFinite(ms) ? ms : null;
    }
    if (v instanceof Date) {
      const ms = v.getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof v === "object") {
      if (Number.isFinite(v.epochMilliseconds)) return v.epochMilliseconds;
      if (Number.isFinite(v.epochMillis)) return v.epochMillis;
      if (typeof v.toJSON === "function") {
        const j = v.toJSON();
        if (typeof j === "string") {
          const ms = Date.parse(j);
          if (Number.isFinite(ms)) return ms;
        }
      }
      if (typeof v.toISOString === "function") {
        const ms = Date.parse(v.toISOString());
        return Number.isFinite(ms) ? ms : null;
      }
    }
    return null;
  }
  function __nonNegNum(v) {
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  }
  function __unionIntervalsMs(intervals) {
    const valid = intervals
      .filter((x) => Number.isFinite(x.start) && Number.isFinite(x.end) && x.end > x.start)
      .sort((a, b) => a.start - b.start);
    if (valid.length === 0) return 0;
    let total = 0, s = valid[0].start, e = valid[0].end;
    for (let i = 1; i < valid.length; i += 1) {
      const cur = valid[i];
      if (cur.start <= e) { if (cur.end > e) e = cur.end; }
      else { total += e - s; s = cur.start; e = cur.end; }
    }
    return total + (e - s);
  }
  function __readTurnUsage(pt) {
    const t = pt?.turnTokenUsage;
    const n = pt?.tokenUsage;
    return {
      inputTokens: __nonNegNum(t?.inputTokens) ?? __nonNegNum(n?.inputTokens),
      cachedInputTokens: __nonNegNum(t?.cachedInputTokens) ?? __nonNegNum(n?.cachedInputTokens),
      cacheCreationTokens: __nonNegNum(t?.cacheCreationTokens) ?? __nonNegNum(n?.cacheCreationTokens),
      outputTokens: __nonNegNum(t?.outputTokens) ?? __nonNegNum(n?.outputTokens),
      reasoningTokens: __nonNegNum(t?.reasoningTokens) ?? __nonNegNum(n?.reasoningOutputTokens),
      usageStatus: t?.usageStatus ?? (n === void 0 ? null : "complete")
    };
  }
  function __calcTurnMetrics(inp) {
    const MIN_GEN_MS = 100, MAX_TTFT_MS = 3600000;
    let firstGen = null, firstOther = null, firstAns = null;
    const genSpans = [], toolSpans = [];
    for (const it of inp.items || []) {
      const tp = it?.type;
      if (tp === "user_message" || tp === "notification" || tp === "system_notice" || tp === "handoff" || tp === "fork" || tp === "checkpoint" || tp === "compaction") continue;
      const st = __parseTs(it.startedAt);
      const en = __parseTs(it.completedAt);
      if (tp === "reasoning" || tp === "assistant_message") {
        if (st !== null && (firstGen === null || st < firstGen)) firstGen = st;
        if (tp === "assistant_message" && st !== null && (firstAns === null || st < firstAns)) firstAns = st;
        if (st !== null && en !== null && en > st) genSpans.push({ start: st, end: en });
      } else {
        if (st !== null && (firstOther === null || st < firstOther)) firstOther = st;
        if (st !== null && en !== null && en > st) toolSpans.push({ start: st, end: en });
      }
    }
    const firstAct = firstGen ?? firstOther;
    const rawTtft = inp.startMs !== null && firstAct !== null ? Math.max(0, firstAct - inp.startMs) : null;
    const ttftMs = rawTtft !== null && rawTtft <= MAX_TTFT_MS ? rawTtft : null;
    const rawAns = inp.startMs !== null && firstAns !== null ? Math.max(0, firstAns - inp.startMs) : null;
    const firstAnswerMs = rawAns !== null && rawAns <= MAX_TTFT_MS && (ttftMs === null || Math.abs(rawAns - ttftMs) >= 250) ? rawAns : null;
    const totalDurationMs = inp.startMs !== null && inp.endMs !== null && inp.endMs > inp.startMs ? inp.endMs - inp.startMs : null;
    const genMsSum = __unionIntervalsMs(genSpans);
    const generationDurationMs = genMsSum > 0 ? genMsSum : null;
    const toolMsSum = __unionIntervalsMs(toolSpans);
    const toolDurationMs = toolMsSum > 0 ? toolMsSum : null;
    const denom = generationDurationMs !== null && generationDurationMs >= MIN_GEN_MS ? generationDurationMs : totalDurationMs;
    const effectiveGenerationMs = denom !== null && denom >= MIN_GEN_MS ? denom : null;
    const calcTps = (toks, ms) => (toks === null || toks <= 0 || ms === null || ms < MIN_GEN_MS ? null : toks / (ms / 1000));
    const generationTps = calcTps(inp.outputTokens, effectiveGenerationMs);
    const endToEndTps = calcTps(inp.outputTokens, totalDurationMs);
    const cacheHitPercent = inp.inputTokens !== null && inp.inputTokens > 0 && inp.cachedInputTokens !== null
      ? Math.min(100, (inp.cachedInputTokens / inp.inputTokens) * 100)
      : null;
    return {
      providerTurnId: inp.providerTurnId,
      runId: inp.runId,
      status: inp.status,
      ttftMs,
      firstAnswerMs,
      generationDurationMs,
      effectiveGenerationMs,
      toolDurationMs,
      totalDurationMs,
      inputTokens: inp.inputTokens,
      cachedInputTokens: inp.cachedInputTokens,
      cacheCreationTokens: inp.cacheCreationTokens,
      cacheHitPercent,
      outputTokens: inp.outputTokens,
      reasoningTokens: inp.reasoningTokens,
      generationTps,
      endToEndTps,
      usageStatus: inp.usageStatus
    };
  }
  function computeThreadTelemetry(detail) {
    const byProviderTurnId = new Map();
    const byRunId = new Map();
    const empty = {
      byProviderTurnId,
      byRunId,
      latest: null,
      latestWithCache: null,
      latestWithSpeed: null,
      sessionCacheHitPercent: null,
      sessionCacheTurnCount: 0,
      sessionAvgGenerationTps: null,
      sessionAvgEndToEndTps: null,
      sessionMinGenerationTps: null,
      sessionMaxGenerationTps: null,
      sessionAvgTtftMs: null,
      sessionSpeedSeries: [],
      sessionSpeedTurnCount: 0,
      sessionTotalOutputTokens: 0,
      sessionTotalGenMs: 0,
      turnCount: 0,
      toolCallCount: 0,
      skillCount: 0
    };
    if (!detail || !Array.isArray(detail.providerTurns) || detail.providerTurns.length === 0) {
      if (detail && Array.isArray(detail.runs)) empty.turnCount = detail.runs.length;
      return empty;
    }
    const runsById = new Map((detail.runs || []).map((r) => [r.id, r]));
    const attemptsById = new Map((detail.attempts || []).map((a) => [a.id, a]));
    const itemsByPt = new Map();
    const itemsByRun = new Map();
    let toolCallCount = 0, skillCount = 0;
    for (const it of detail.turnItems || []) {
      if (it.providerTurnId != null) {
        let arr = itemsByPt.get(it.providerTurnId);
        if (!arr) { arr = []; itemsByPt.set(it.providerTurnId, arr); }
        arr.push(it);
      }
      if (it.runId != null) {
        let arr = itemsByRun.get(it.runId);
        if (!arr) { arr = []; itemsByRun.set(it.runId, arr); }
        arr.push(it);
      }
      const tp = String(it?.type || "");
      if (tp === "tool_call" || tp === "command_execution" || tp === "mcp_tool_call" || tp === "file_change" || tp === "web_search" || tp === "subagent") toolCallCount += 1;
      else if (tp === "skill" || tp === "skill_invocation") skillCount += 1;
    }
    const ptsByRun = new Map();
    let latest = null, latestTs = -1, latestWithCache = null, latestCacheTs = -1, latestWithSpeed = null, latestSpeedTs = -1;
    let totalIn = 0, totalCached = 0, cacheTurns = 0;
    let totalSpeedOut = 0, totalSpeedGenMs = 0, speedTurns = 0;
    let minSpeedTps = null, maxSpeedTps = null;
    const speedSamples = [];
    let totalE2eOut = 0, totalE2eMs = 0;
    let totalTtftMs = 0, ttftTurns = 0;
    for (const pt of detail.providerTurns) {
      const att = pt.runAttemptId == null ? void 0 : attemptsById.get(pt.runAttemptId);
      const run = att === void 0 ? void 0 : runsById.get(att.runId);
      const runId = run?.id ?? att?.runId ?? null;
      const startMs = __parseTs(pt.startedAt) ?? __parseTs(att?.startedAt) ?? __parseTs(run?.startedAt) ?? __parseTs(run?.requestedAt);
      const endMs = __parseTs(pt.completedAt) ?? __parseTs(att?.completedAt);
      const u = __readTurnUsage(pt);
      const m = __calcTurnMetrics({
        providerTurnId: pt.id,
        runId,
        status: pt.status,
        startMs,
        endMs,
        items: itemsByPt.get(pt.id) || [],
        ...u
      });
      byProviderTurnId.set(pt.id, m);
      const ts = endMs ?? startMs ?? 0;
      if (ts >= latestTs) { latestTs = ts; latest = m; }
      if (m.cacheHitPercent !== null && m.inputTokens !== null && m.inputTokens > 0) {
        totalIn += m.inputTokens;
        totalCached += m.cachedInputTokens ?? 0;
        cacheTurns += 1;
        if (ts >= latestCacheTs) { latestCacheTs = ts; latestWithCache = m; }
      }
      const isFinalTurn = m.status !== "running" && m.status !== "pending";
      if (isFinalTurn && m.generationTps !== null && m.effectiveGenerationMs !== null && m.outputTokens !== null && m.outputTokens > 0) {
        totalSpeedOut += m.outputTokens;
        totalSpeedGenMs += m.effectiveGenerationMs;
        speedTurns += 1;
        if (minSpeedTps === null || m.generationTps < minSpeedTps) minSpeedTps = m.generationTps;
        if (maxSpeedTps === null || m.generationTps > maxSpeedTps) maxSpeedTps = m.generationTps;
        speedSamples.push({ ts, tps: m.generationTps, out: m.outputTokens, ms: m.effectiveGenerationMs });
        if (ts >= latestSpeedTs) { latestSpeedTs = ts; latestWithSpeed = m; }
      }
      if (isFinalTurn && m.endToEndTps !== null && m.totalDurationMs !== null && m.totalDurationMs >= 100 && m.outputTokens !== null && m.outputTokens > 0) {
        totalE2eOut += m.outputTokens;
        totalE2eMs += m.totalDurationMs;
      }
      if (isFinalTurn && m.ttftMs !== null) {
        totalTtftMs += m.ttftMs;
        ttftTurns += 1;
      }
      if (runId !== null) {
        let arr = ptsByRun.get(runId);
        if (!arr) { arr = []; ptsByRun.set(runId, arr); }
        arr.push(pt);
      }
    }
    for (const [runId, pts] of ptsByRun) {
      if (pts.length === 1) {
        const m = byProviderTurnId.get(pts[0].id);
        if (m) byRunId.set(runId, m);
        continue;
      }
      const sorted = [...pts].sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
      const first = sorted[0], last = sorted[sorted.length - 1];
      const run = runsById.get(runId);
      const startMs = __parseTs(first.startedAt) ?? __parseTs(first.runAttemptId == null ? void 0 : attemptsById.get(first.runAttemptId)?.startedAt) ?? __parseTs(run?.startedAt) ?? __parseTs(run?.requestedAt);
      const endMs = __parseTs(last.completedAt) ?? __parseTs(run?.completedAt);
      let inT = null, cInT = null, cCrT = null, outT = null, rT = null, st = null;
      for (const p of sorted) {
        const u = __readTurnUsage(p);
        if (u.inputTokens !== null) inT = (inT ?? 0) + u.inputTokens;
        if (u.cachedInputTokens !== null) cInT = (cInT ?? 0) + u.cachedInputTokens;
        if (u.cacheCreationTokens !== null) cCrT = (cCrT ?? 0) + u.cacheCreationTokens;
        if (u.outputTokens !== null) outT = (outT ?? 0) + u.outputTokens;
        if (u.reasoningTokens !== null) rT = (rT ?? 0) + u.reasoningTokens;
        if (u.usageStatus === "complete") st ??= "complete";
        else if (u.usageStatus === "partial") st = "partial";
        else if (u.usageStatus === "unavailable" && st === null) st = "unavailable";
      }
      byRunId.set(runId, __calcTurnMetrics({
        providerTurnId: last.id,
        runId,
        status: last.status,
        startMs,
        endMs,
        items: itemsByRun.get(runId) || [],
        inputTokens: inT,
        cachedInputTokens: cInT,
        cacheCreationTokens: cCrT,
        outputTokens: outT,
        reasoningTokens: rT,
        usageStatus: st
      }));
    }
    const sessionSpeedSeries = speedSamples
      .sort((a, b) => a.ts - b.ts)
      .slice(-8)
      .map(({ tps, out, ms }) => ({ tps, out, ms }));
    return {
      byProviderTurnId,
      byRunId,
      latest,
      latestWithCache,
      latestWithSpeed,
      sessionCacheHitPercent: totalIn > 0 ? Math.min(100, (totalCached / totalIn) * 100) : null,
      sessionCacheTurnCount: cacheTurns,
      sessionAvgGenerationTps: totalSpeedGenMs >= 100 && totalSpeedOut > 0 ? totalSpeedOut / (totalSpeedGenMs / 1000) : null,
      sessionAvgEndToEndTps: totalE2eMs >= 100 && totalE2eOut > 0 ? totalE2eOut / (totalE2eMs / 1000) : null,
      sessionMinGenerationTps: minSpeedTps,
      sessionMaxGenerationTps: maxSpeedTps,
      sessionAvgTtftMs: ttftTurns > 0 ? totalTtftMs / ttftTurns : null,
      sessionSpeedSeries,
      sessionSpeedTurnCount: speedTurns,
      sessionTotalOutputTokens: totalSpeedOut,
      sessionTotalGenMs: totalSpeedGenMs,
      turnCount: Array.isArray(detail.runs) && detail.runs.length > 0 ? detail.runs.length : detail.providerTurns.length,
      toolCallCount,
      skillCount
    };
  }
  const __telemetryStore = new Map();
  const __telemetrySourceCache = new WeakMap();
  const __telemetryListeners = new Set();
  function __threadRefKey(refOrEnv, maybeId) {
    if (!refOrEnv) return "";
    if (typeof refOrEnv === "string") return maybeId ? refOrEnv + "::" + maybeId : refOrEnv;
    if (refOrEnv.environmentId && refOrEnv.threadId) return refOrEnv.environmentId + "::" + refOrEnv.threadId;
    return "";
  }
  function publishThreadTelemetry(threadRef, detail) {
    const key = __threadRefKey(threadRef);
    if (!key || !detail) return null;
    let snap = __telemetrySourceCache.get(detail);
    if (!snap) {
      snap = computeThreadTelemetry(detail);
      __telemetrySourceCache.set(detail, snap);
    }
    const prev = __telemetryStore.get(key);
    if (prev !== snap) {
      __telemetryStore.set(key, snap);
      if (__telemetryStore.size > 40) {
        const firstKey = __telemetryStore.keys().next().value;
        if (firstKey) __telemetryStore.delete(firstKey);
      }
      queueMicrotask(() => {
        for (const fn of __telemetryListeners) { try { fn(key); } catch {} }
      });
    }
    return snap;
  }
  function getThreadTelemetry(refOrEnv, maybeId) {
    const key = __threadRefKey(refOrEnv, maybeId);
    return key ? (__telemetryStore.get(key) || null) : null;
  }
  function getTurnTelemetry(refOrEnv, providerTurnId, runId) {
    const snap = getThreadTelemetry(refOrEnv);
    if (!snap) return null;
    if (providerTurnId && snap.byProviderTurnId.has(providerTurnId)) return snap.byProviderTurnId.get(providerTurnId);
    if (runId && snap.byRunId.has(runId)) return snap.byRunId.get(runId);
    return null;
  }
  function subscribeTelemetry(fn) {
    __telemetryListeners.add(fn);
    return () => __telemetryListeners.delete(fn);
  }
  const __composerLiveStore = new Map();
  const __composerLiveListeners = new Set();
  function publishComposerLive(threadRef, state) {
    const key = __threadRefKey(threadRef);
    if (!key || !state) return;
    const prev = __composerLiveStore.get(key);
    if (
      prev &&
      prev.threadDetail === state.threadDetail &&
      prev.contextWindow === state.contextWindow &&
      prev.providers === state.providers &&
      prev.providerInstanceId === state.providerInstanceId &&
      prev.activeModel === state.activeModel
    ) {
      return;
    }
    __composerLiveStore.set(key, state);
    if (__composerLiveStore.size > 40) {
      const firstKey = __composerLiveStore.keys().next().value;
      if (firstKey) __composerLiveStore.delete(firstKey);
    }
    if (state.threadDetail) {
      publishThreadTelemetry(threadRef, state.threadDetail);
    }
    queueMicrotask(() => {
      for (const fn of __composerLiveListeners) { try { fn(key); } catch {} }
    });
  }
  function getComposerLive(threadRef) {
    const key = __threadRefKey(threadRef);
    return key ? (__composerLiveStore.get(key) || null) : null;
  }
  function subscribeComposerLive(fn) {
    if (typeof fn !== "function") return () => {};
    __composerLiveListeners.add(fn);
    return () => __composerLiveListeners.delete(fn);
  }
  function fmtDurationMs(ms) {
    if (!Number.isFinite(ms) || ms < 0) return "";
    if (ms < 1000) return Math.round(ms) + "ms";
    const s = ms / 1000;
    if (s < 9.95) return s.toFixed(1) + "s";
    const totalS = Math.round(s);
    if (totalS < 60) return totalS + "s";
    const m = Math.floor(totalS / 60);
    const remS = totalS % 60;
    return remS > 0 ? m + "m " + remS + "s" : m + "m";
  }
  function fmtTpsNum(tps) {
    if (!Number.isFinite(tps) || tps <= 0) return "";
    return tps >= 10 ? String(Math.round(tps)) : tps.toFixed(1);
  }
  function fmtTps(tps, compact) {
    const n = fmtTpsNum(tps);
    if (!n) return "";
    return n + (compact ? " t/s" : " tok/s");
  }
  function fmtCompactTok(n, lower) {
    if (!Number.isFinite(n) || n < 0) return null;
    if (n >= 1e6) return Number((n / 1e6).toFixed(n >= 1e7 ? 1 : 2)) + (lower ? "m" : "M");
    if (n >= 1e3) return Number((n / 1e3).toFixed(n >= 1e5 ? 0 : 1)) + (lower ? "k" : "K");
    return String(Math.round(n));
  }
  function computeContextSplit(usage, telSnap) {
    const maxTok = usage?.maxTokens > 0 ? usage.maxTokens : null;
    const usedTok = Number.isFinite(usage?.usedTokens) ? Math.max(0, usage.usedTokens) : 0;
    const usedPct = maxTok
      ? Math.min(100, Math.round((usedTok / maxTok) * 100))
      : (Number.isFinite(usage?.usedPercentage) ? Math.round(usage.usedPercentage) : null);
    const lt = telSnap?.latestWithCache || telSnap?.latest || null;
    let cachedTok = 0;
    if (Number.isFinite(lt?.cachedInputTokens) && lt.cachedInputTokens > 0 && usedTok > 0) {
      if (lt.cachedInputTokens >= usedTok && Number.isFinite(lt.inputTokens) && lt.inputTokens > lt.cachedInputTokens) {
        cachedTok = Math.min(usedTok, Math.round(usedTok * (lt.cachedInputTokens / lt.inputTokens)));
      } else {
        cachedTok = Math.min(usedTok, lt.cachedInputTokens);
      }
    } else if (Number.isFinite(usage?.cachedInputTokens) && usage.cachedInputTokens > 0 && usedTok > 0) {
      cachedTok = Math.min(usedTok, usage.cachedInputTokens);
    }
    const uncachedTok = Math.max(0, usedTok - cachedTok);
    const bufTok = maxTok && Number.isFinite(usage?.autoCompactThreshold) && usage.autoCompactThreshold > 0 && usage.autoCompactThreshold < maxTok
      ? Math.max(0, maxTok - usage.autoCompactThreshold)
      : 0;
    const freeTok = maxTok ? Math.max(0, maxTok - usedTok - bufTok) : null;
    const pct = (v) => (maxTok && maxTok > 0 ? Math.max(0, Math.min(100, (v / maxTok) * 100)) : 0);
    const fmtPct = (v) => {
      if (!maxTok || maxTok <= 0) return "";
      const p = pct(v);
      return v > 0 && p < 1 ? "<1%" : Math.round(p) + "%";
    };
    return { maxTok, usedTok, usedPct, lt, cachedTok, uncachedTok, bufTok, freeTok, pct, fmtPct };
  }
  function splitProviderWindows(prov, activeModel, maxInline = 2) {
    const ul = prov?.usageLimits;
    const all = (ul && !ul.unavailable && Array.isArray(ul.windows))
      ? ul.windows.filter((w) => w && w.id !== "custom_api" && Number.isFinite(w.usedPercent))
      : [];
    if (all.length === 0) return { inline: [], sibling: [], all: [], overflowCount: 0 };
    const drv = String(prov?.driver || prov?.driverKind || "").toLowerCase();
    const bareModel = String(activeModel || "").split("/").pop().toLowerCase();
    const kindOrder = { session: 0, weekly: 1, monthly: 2, other: 3 };
    const matchesModel = (w) => {
      if (!bareModel) return true;
      if (Array.isArray(w.modelIds) && w.modelIds.length > 0) {
        return w.modelIds.some((m) => String(m).toLowerCase() === bareModel || bareModel.includes(String(m).toLowerCase()));
      }
      if (drv === "antigravity") {
        const mFam = bareModel.match(/^(gemini|claude|gpt)-/)?.[1];
        const wFam = String(w.id || "").toLowerCase().match(/^(gemini|claude|gpt|3p)-/)?.[1];
        if (mFam && wFam) return wFam === mFam || (wFam === "3p" && (mFam === "claude" || mFam === "gpt"));
      }
      if (drv === "cursor") {
        const isAuto = /^(auto|default|grok|composer)/.test(bareModel);
        if (w.id === "autoPercentUsed") return isAuto;
        if (w.id === "apiPercentUsed") return !isAuto;
      }
      return true;
    };
    const modelPriority = (w) => {
      if (drv !== "antigravity" || !bareModel) return 0;
      const wid = String(w.id || "").toLowerCase();
      if ((bareModel.includes("argon") && wid.startsWith("gemini-argon-")) || (bareModel.includes("carbon") && wid.startsWith("gemini-carbon-"))) return -1;
      return 0;
    };
    const matched = all.filter(matchesModel);
    const pool = (matched.length > 0 ? matched : all).slice().sort((a, b) => {
      const kd = (kindOrder[a.kind] ?? 3) - (kindOrder[b.kind] ?? 3);
      if (kd !== 0) return kd;
      const pd = modelPriority(a) - modelPriority(b);
      if (pd !== 0) return pd;
      return (100 - a.usedPercent) - (100 - b.usedPercent);
    });
    const inline = [];
    const seenKinds = new Set();
    for (const w of pool) {
      if (inline.length >= maxInline) break;
      if (!seenKinds.has(w.kind)) { inline.push(w); seenKinds.add(w.kind); }
    }
    for (const w of pool) {
      if (inline.length >= maxInline) break;
      if (!inline.some((x) => x.id === w.id)) inline.push(w);
    }
    const inlineIds = new Set(inline.map((w) => w.id));
    const sibling = all.filter((w) => !inlineIds.has(w.id));
    return { inline, sibling, all, overflowCount: sibling.length };
  }
  function splitSidebarWindows(prov, activeModel, maxInline) {
    const split = splitProviderWindows(prov, activeModel, maxInline);
    const gemini = prov?.usageLimits?.geminiQuotaWindows;
    if (gemini?.length) {
      const isGeminiAggregate = w => ["gemini-session", "gemini-pro-session", "gemini-flash-session"].includes(w.id);
      const inline = [];
      for (const w of split.inline) {
        if (!isGeminiAggregate(w)) inline.push([w]);
        else if (!inline.includes(gemini)) inline.push(gemini);
      }
      if (!inline.includes(gemini)) inline.push(gemini);
      return { inline, sibling: split.sibling.filter(w => !isGeminiAggregate(w)) };
    }
    const drv = String(prov?.driver || prov?.driverKind || prov?.provider || "").toLowerCase();
    if (drv === "codex" || drv === "openai") {
      const weekly = split.all.find(w => w.kind === "weekly" || /7[- ]?day|7d|weekly|每周/i.test(String(w.label || "")));
      const session = split.all.find(w => w !== weekly && (w.kind === "session" || /5[- ]?hour|5h|session|会话/i.test(String(w.label || ""))));
      if (weekly) {
        const group = session ? [weekly, session] : [weekly];
        const groupIds = new Set(group.map(w => w.id));
        return { inline: [group], sibling: split.all.filter(w => !groupIds.has(w.id)) };
      }
    }
    return { inline: split.inline.map(w => [w]), sibling: split.sibling };
  }
  function computeWindowGauge(win, nowInput) {
    const now = Number.isFinite(nowInput) ? nowInput : Date.now();
    const used = Math.max(0, Math.min(100, Number.isFinite(win?.usedPercent) ? win.usedPercent : 0));
    const remaining = Math.round(100 - used);
    const resetsAtMs = win?.resetsAt ? Date.parse(win.resetsAt) : NaN;
    const resetsInMs = Number.isFinite(resetsAtMs) ? Math.max(0, resetsAtMs - now) : null;
    const durMs = inferWindowDurationMs({
      windowDurationMs: Number.isFinite(win?.windowDurationMins) ? win.windowDurationMins * 60000 : win?.windowDurationMs,
      kind: win?.kind,
      label: win?.label
    }, resetsInMs ?? NaN);
    let timeRemaining = null, pace = null, headroomDelta = null;
    if (resetsInMs !== null && durMs > 0 && durMs >= resetsInMs) {
      timeRemaining = Math.max(0, Math.min(100, Math.round((resetsInMs / durMs) * 100)));
      const elapsedPct = 100 - timeRemaining;
      headroomDelta = remaining - timeRemaining;
      const diff = used - elapsedPct;
      pace = diff > 5 ? "ahead" : diff < -5 ? "under" : "on";
    }
    const tone = remaining <= 10 ? "danger" : remaining <= 20 ? "warn" : "ok";
    const paceTone = pace === "ahead" || (headroomDelta !== null && headroomDelta <= -10)
      ? "fast"
      : pace === "under" || (headroomDelta !== null && headroomDelta >= 8)
      ? "good"
      : "neutral";
    const shortTag = (() => {
      const lbl = String(win?.label || win?.kind || win?.id || "");
      if (/5[- ]?hour|5h|session|会话/i.test(lbl)) return "5h";
      if (/7[- ]?day|7d|weekly|每周/i.test(lbl)) return "7d";
      if (/month|每月|月度/i.test(lbl)) return "30d";
      return translateWindowLabel(lbl).slice(0, 8);
    })();
    let paceHint = "";
    if (timeRemaining !== null && durMs - resetsInMs >= 120000 && used > 0 && resetsInMs > 0) {
      const elapsed = durMs - resetsInMs;
      const perHour = used * 3600000 / elapsed;
      const rate = perHour < 0.1 ? "<0.1" : perHour.toFixed(1);
      const zh = getLang() === "zh";
      paceHint = zh ? "平均每小时消耗 " + rate + "%" : "Average usage " + rate + "%/h";
      const toCap = (100 - used) * elapsed / used;
      if (toCap > 0 && toCap < resetsInMs) {
        paceHint += zh ? " · 预计 " + fmtDurLong(toCap) + " 后用尽" : " · ~" + fmtDurLong(toCap) + " to cap";
      }
    }
    return { used: Math.round(used), remaining, resetsInMs, timeRemaining, pace, headroomDelta, tone, paceTone, shortTag, paceHint };
  }
  function formatProbeFailure(unavailable, zhInput) {
    const zh = typeof zhInput === "boolean" ? zhInput : getLang() === "zh";
    const raw = String(unavailable?.message || "").trim();
    const m = raw.match(/^\\[agy-quota:([a-z0-9-]+)\\]\\s*(.*)$/i);
    const stage = m ? m[1].toLowerCase() : "";
    const detail = raw || (zh ? "无法读取配额限制" : "Could not read limits");
    const map = {
      "no-profile-dir": zh ? ["缺目录", "缺少 profileDirectory"] : ["no-dir", "Missing profile directory"],
      "no-refresh-token": zh ? ["缺令牌", "未找到 OAuth refresh_token"] : ["no-token", "No OAuth refresh_token"],
      "no-oauth-client": zh ? ["缺Client", "未提取到 OAuth Client 凭证"] : ["no-client", "Missing OAuth client credentials"],
      "oauth-token-network": zh ? ["OAuth超时", "OAuth 刷新网络失败（检查代理/网络）"] : ["oauth-net", "OAuth token network error"],
      "oauth-token-http": zh ? ["OAuth失败", "OAuth Token 刷新失败"] : ["oauth-err", "OAuth token refresh failed"],
      "cloudcode-api-error": zh ? ["接口失败", "Google Cloud Code 接口失败"] : ["api-err", "Cloud Code API failed"],
      "empty-models": zh ? ["空模型", "Google 返回模型列表为空"] : ["empty", "Google returned 0 models"],
      "no-quota-info": zh ? ["无quotaInfo", "Google 返回不含 quotaInfo"] : ["no-quota", "No quotaInfo in models"],
      "missing-quota-fields": zh ? ["缺配额字段", "Google 返回缺少 remainingFraction"] : ["no-fields", "Missing remainingFraction"],
      "unmatched-model-slugs": zh ? ["未匹配模型", "模型名未匹配配额池"] : ["unmatched", "Unmatched quota model slugs"],
      "unexpected-error": zh ? ["查询异常", "配额查询异常"] : ["err", "Quota query error"],
    };
    const hit = map[stage];
    return {
      stage: stage || "probe-failed",
      shortTag: hit ? hit[0] : (zh ? "读取失败" : "failed"),
      title: hit ? hit[1] : (zh ? "配额查询失败" : "Quota probe failed"),
      detail,
    };
  }
  function openFxRatePopover(anchorEl) {
    const id = "__t3_fx_rate_pop";
    if (__activePopover.id === id && __activePopover.el && document.body.contains(__activePopover.el)) {
      closeActivePopover();
      return;
    }
    closeActivePopover();
    const zh = getLang() === "zh";
    const pop = __el("div", { className: "t3-topbar-pop", style: "width:248px;", attrs: { "data-quota-ui-managed": "true" } });
    pop.appendChild(
      __el(
        "div",
        { className: "t3-topbar-pop-head" },
        __el("span", { className: "t3-topbar-pop-title", text: zh ? "自定义美元/人民币汇率" : "Custom USD/CNY Rate" }),
        __el("span", { className: "t3-topbar-pop-tag", text: "1 USD" })
      )
    );
    const input = document.createElement("input");
    input.type = "number";
    input.step = "0.01";
    input.min = "0.01";
    input.max = "1000";
    input.value = String(getRate());
    input.style.cssText = "width:100%;height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--v9-hair);background:var(--background);color:var(--foreground);font-size:12.5px;font-family:var(--font-mono);outline:none;margin-bottom:8px;";
    const errEl = __el("div", { style: "display:none;font-size:11px;color:#ef4444;margin:-4px 0 8px;" });
    const commitRate = () => {
      const n = Number(input.value);
      if (!Number.isFinite(n) || n < 0.01 || n > 1000) {
        errEl.style.display = "block";
        errEl.textContent = zh ? "请输入 0.01 ~ 1000 之间的有效数字" : "Enter a valid rate (0.01 – 1000)";
        return;
      }
      api.setRate(Number(n.toFixed(4)));
      closeActivePopover();
    };
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); commitRate(); }
      else if (ev.key === "Escape") { ev.preventDefault(); closeActivePopover(); }
    });
    const resetBtn = __el("button", { className: "t3-pin-bar-btn", text: zh ? "恢复 " + DEFAULT_RATE : "Reset " + DEFAULT_RATE, attrs: { type: "button" } });
    resetBtn.onclick = () => { api.resetRate(); closeActivePopover(); };
    const saveBtn = __el("button", { className: "t3-pin-bar-btn send", text: zh ? "保存" : "Save", attrs: { type: "button" } });
    saveBtn.onclick = commitRate;
    const foot = __el("div", { style: "display:flex;justify-content:space-between;gap:6px;" }, resetBtn, saveBtn);
    pop.appendChild(input);
    pop.appendChild(errEl);
    pop.appendChild(foot);
    document.body.appendChild(pop);
    __placePopover(pop, anchorEl, "auto");
    setTimeout(() => { input.focus(); input.select(); }, 10);
    const onDown = (ev) => { if (!pop.contains(ev.target) && !(anchorEl && anchorEl.contains(ev.target))) closeActivePopover(); };
    const onKey = (ev) => { if (ev.key === "Escape") closeActivePopover(); };
    setTimeout(() => {
      document.addEventListener("pointerdown", onDown, true);
      document.addEventListener("keydown", onKey, true);
    }, 0);
    __activePopover = {
      id,
      el: pop,
      cleanup: () => {
        document.removeEventListener("pointerdown", onDown, true);
        document.removeEventListener("keydown", onKey, true);
      }
    };
  }

  const __minListeners = new Set();
  let __minTimer = null;
  function subscribeMinute(listener) {
    if (typeof listener !== "function") return () => {};
    __minListeners.add(listener);
    if (!__minTimer) {
      __minTimer = setInterval(() => {
        const ts = Date.now();
        for (const fn of __minListeners) { try { fn(ts); } catch {} }
      }, 60000);
    }
    return () => {
      __minListeners.delete(listener);
      if (__minListeners.size === 0 && __minTimer) {
        clearInterval(__minTimer);
        __minTimer = null;
      }
    };
  }

  // ---- Real 1-Click Permission Mode Switcher ----
  function selectPermissionMode(modeId, onDone) {
    const trig = document.querySelector("[data-composer-permissions-trigger]");
    if (!trig) return false;
    const matchModeItem = () => {
      const items = Array.from(document.querySelectorAll('[data-composer-permissions] [role="menuitemradio"]'));
      if (items.length === 0) return null;
      const byDesc = items.find((el) => (el.getAttribute("aria-describedby") || "").endsWith("-" + modeId));
      if (byDesc) return byDesc;
      return items.find((el) => {
        const lbl = ((el.getAttribute("aria-label") || el.textContent || "")).toLowerCase();
        if (modeId === "full-access") return /full|完全/.test(lbl);
        if (modeId === "auto-accept-edits") return /edit|编辑/.test(lbl);
        if (modeId === "approval-required") return /supervised|ask|approval|监督|询问|审批/.test(lbl);
        return (/\\bauto\\b|自动/.test(lbl)) && !/edit|编辑/.test(lbl);
      }) || null;
    };
    const clearSwitchFlag = () => { delete document.documentElement.dataset.t3PermSwitching; };
    const clickIfReady = () => {
      const target = matchModeItem();
      if (!target) return false;
      if (target.getAttribute("aria-disabled") === "true" || target.disabled) {
        if (document.querySelector("[data-composer-permissions]")) trig.click();
        clearSwitchFlag();
        return true;
      }
      if (target.getAttribute("aria-checked") !== "true") target.click();
      else trig.click();
      setTimeout(clearSwitchFlag, 60);
      if (typeof onDone === "function") setTimeout(onDone, 40);
      return true;
    };
    if (clickIfReady()) return true;
    document.documentElement.dataset.t3PermSwitching = "1";
    trig.click();
    let done = false;
    let timer = 0;
    const finish = () => {
      if (done) return;
      if (clickIfReady()) {
        done = true;
        obs.disconnect();
        if (timer) clearTimeout(timer);
      }
    };
    const obs = new MutationObserver(() => finish());
    obs.observe(document.body, { childList: true, subtree: true });
    requestAnimationFrame(() => finish());
    timer = setTimeout(() => {
      if (!done) {
        if (!clickIfReady() && document.querySelector("[data-composer-permissions]")) trig.click();
        done = true;
        obs.disconnect();
        clearSwitchFlag();
      }
    }, 450);
    return true;
  }

  const api = {
    getLang,
    isZh: () => getLang() === "zh",
    setLang: (next) => {
      const v = next === "en" ? "en" : "zh";
      try { window.localStorage.setItem(LANG_KEY, v); } catch {}
      try { if (typeof window.__t3NativeSetLocale === "function") window.__t3NativeSetLocale(v); } catch {}
      emitChange();
    },
    toggleLang: () => {
      api.setLang(getLang() === "zh" ? "en" : "zh");
    },
    getCurrency,
    isCny: () => getCurrency() === "CNY",
    getRate,
    setRate: (next) => {
      const n = Number(next);
      if (!Number.isFinite(n) || n < 0.01 || n > 1000) return false;
      try { window.localStorage.setItem(RATE_KEY, String(n)); } catch {}
      emitChange();
      return true;
    },
    resetRate: () => {
      try { window.localStorage.removeItem(RATE_KEY); } catch {}
      emitChange();
    },
    openFxRatePopover,
    subscribeMinute,
    selectPermissionMode,
    setCurrency: (next) => {
      const v = next === "CNY" ? "CNY" : "USD";
      try { window.localStorage.setItem(CURR_KEY, v); } catch {}
      emitChange();
    },
    toggleCurrency: () => {
      api.setCurrency(getCurrency() === "CNY" ? "USD" : "CNY");
    },
    translateWindowLabel,
    fmtDurShort,
    fmtDurLong,
    computeBurnForecast,
    getProviderQuota,
    openCacheCleaner,
    togglePreviewPins,
    sendPreviewPins,
    subscribePreviewPins,
    computeThreadTelemetry,
    publishThreadTelemetry,
    getThreadTelemetry,
    getTurnTelemetry,
    subscribeTelemetry,
    publishComposerLive,
    getComposerLive,
    subscribeComposerLive,
    fmtDurationMs,
    fmtTpsNum,
    fmtTps,
    fmtCompactTok,
    computeContextSplit,
    splitProviderWindows,
    splitSidebarWindows,
    computeWindowGauge,
    formatProbeFailure,
    attachLiquidGlassDocument: (targetDoc) => attachLiquidGlassDocument(targetDoc),
    testDesktopNotification: (opts) => {
      const zh = getLang() === "zh";
      const b = typeof window !== "undefined" ? window.desktopBridge : null;
      if (!b || typeof b.showGlassNotification !== "function") return Promise.resolve(false);
      const o = opts && typeof opts === "object" ? opts : {};
      const delayMs = Number.isFinite(o.delayMs) ? Math.max(0, Number(o.delayMs)) : 0;
      const fire = () => b.showGlassNotification({
        id: typeof o.id === "string" && o.id ? o.id : "t3-test-" + Date.now(),
        kind: o.kind === "input" ? "input" : "completion",
        status: typeof o.status === "string" ? o.status : "ready",
        title: typeof o.title === "string" && o.title ? o.title : (zh ? "对话已完成" : "Thread completed"),
        body: typeof o.body === "string" ? o.body : (zh ? "T3 Code 后台任务已完成，点击立即返回对话" : "Background task finished. Click to open thread."),
        environmentId: typeof o.environmentId === "string" ? o.environmentId : "",
        threadId: typeof o.threadId === "string" ? o.threadId : "",
        ttlMs: Number.isFinite(o.ttlMs) ? Number(o.ttlMs) : 7000,
      });
      if (delayMs > 0) {
        return new Promise((resolve) => window.setTimeout(() => resolve(fire()), delayMs));
      }
      return fire();
    },
    subscribe: (listener) => {
      const onUpdate = () => listener({ lang: getLang(), currency: getCurrency(), rate: getRate() });
      window.addEventListener("t3-quota-ui:change", onUpdate);
      window.addEventListener("storage", onUpdate);
      return () => {
        window.removeEventListener("t3-quota-ui:change", onUpdate);
        window.removeEventListener("storage", onUpdate);
      };
    }
  };

  window.__t3QuotaUi = api;
  syncDataset();

  // Liquid Glass optical refraction engine (adapted from rdev/liquid-glass-react & shuding/liquid-glass, MIT License)
  let __t3LgSvgDefsHtml = "";
  const __t3AttachedGlassDocs = new WeakSet();

  function buildLiquidGlassDefsHtml() {
    if (__t3LgSvgDefsHtml) return __t3LgSvgDefsHtml;
    if (typeof document === "undefined") return "";
    try {
      const smoothStep = (a, b, t) => {
        const x = Math.max(0, Math.min(1, (t - a) / (b - a)));
        return x * x * (3 - 2 * x);
      };
      const roundedRectSDF = (x, y, w, h, r) => {
        const qx = Math.abs(x) - w + r;
        const qy = Math.abs(y) - h + r;
        return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
      };
      const genShaderMap = (w, h) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) return "";
        const raw = new Float32Array(w * h * 2);
        let maxScale = 0;
        let p = 0;
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const ix = x / w - 0.5;
            const iy = y / h - 0.5;
            const d = roundedRectSDF(ix, iy, 0.3, 0.2, 0.6);
            const disp = smoothStep(0.8, 0, d - 0.15);
            const sc = smoothStep(0, 1, disp);
            const dx = (ix * sc + 0.5) * w - x;
            const dy = (iy * sc + 0.5) * h - y;
            maxScale = Math.max(maxScale, Math.abs(dx), Math.abs(dy));
            raw[p++] = dx;
            raw[p++] = dy;
          }
        }
        maxScale = Math.max(maxScale, 1);
        const img = ctx.createImageData(w, h);
        const data = img.data;
        p = 0;
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const dx = raw[p++];
            const dy = raw[p++];
            const edgeFactor = Math.min(1, Math.min(x, y, w - x - 1, h - y - 1) / 2);
            const idx = (y * w + x) * 4;
            const rv = Math.max(0, Math.min(255, ((dx * edgeFactor) / maxScale + 0.5) * 255));
            const gv = Math.max(0, Math.min(255, ((dy * edgeFactor) / maxScale + 0.5) * 255));
            data[idx] = rv;
            data[idx + 1] = gv;
            data[idx + 2] = gv;
            data[idx + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        return c.toDataURL();
      };
      const mkFilter = (id, url, scale, ab) => {
        const gScale = (scale * (1 - ab * 0.055)).toFixed(2);
        const bScale = (scale * (1 - ab * 0.11)).toFixed(2);
        return (
          '<filter id="' + id + '" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">' +
          '<feImage x="0" y="0" width="100%" height="100%" result="DM" href="' + url + '" preserveAspectRatio="none" />' +
          '<feDisplacementMap in="SourceGraphic" in2="DM" scale="' + scale + '" xChannelSelector="R" yChannelSelector="B" result="R_DISP" />' +
          '<feColorMatrix in="R_DISP" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="R_CH" />' +
          '<feDisplacementMap in="SourceGraphic" in2="DM" scale="' + gScale + '" xChannelSelector="R" yChannelSelector="B" result="G_DISP" />' +
          '<feColorMatrix in="G_DISP" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="G_CH" />' +
          '<feDisplacementMap in="SourceGraphic" in2="DM" scale="' + bScale + '" xChannelSelector="R" yChannelSelector="B" result="B_DISP" />' +
          '<feColorMatrix in="B_DISP" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="B_CH" />' +
          '<feBlend in="G_CH" in2="B_CH" mode="screen" result="GB" />' +
          '<feBlend in="R_CH" in2="GB" mode="screen" result="RGB" />' +
          "</filter>"
        );
      };
      const genEdgeBezelMap = (w, h, bezelFrac) => {
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        const ctx = c.getContext("2d");
        if (!ctx) return null;
        const img = ctx.createImageData(w, h);
        const d = img.data;
        const minSide = Math.min(w, h);
        const bezel = minSide * bezelFrac;
        const r = Math.min(22, minSide * 0.20);
        const disp = new Float32Array(w * h * 2);
        let maxD = 0.0001;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const px = Math.abs(x - (w - 1) / 2) - ((w - 1) / 2 - r);
            const py = Math.abs(y - (h - 1) / 2) - ((h - 1) / 2 - r);
            const ax = Math.max(px, 0);
            const ay = Math.max(py, 0);
            const distOut = Math.hypot(ax, ay) + Math.min(Math.max(px, py), 0) - r;
            const distIn = -distOut;
            if (distIn > 0 && distIn < bezel) {
              const t = 1 - distIn / bezel;
              const mag = Math.pow(Math.sin(t * Math.PI), 1.25) * (0.45 + 0.55 * t);
              let nx = 0;
              let ny = 0;
              if (px > 0 && py > 0) {
                const len = Math.hypot(px, py) || 1;
                nx = (x < w / 2 ? -1 : 1) * (px / len);
                ny = (y < h / 2 ? -1 : 1) * (py / len);
              } else if (px > py) {
                nx = x < w / 2 ? -1 : 1;
              } else {
                ny = y < h / 2 ? -1 : 1;
              }
              const idx = (y * w + x) * 2;
              disp[idx] = nx * mag;
              disp[idx + 1] = ny * mag;
              const m = Math.hypot(disp[idx], disp[idx + 1]);
              if (m > maxD) maxD = m;
            }
          }
        }
        for (let i = 0; i < w * h; i++) {
          const dx = disp[i * 2] / maxD;
          const dy = disp[i * 2 + 1] / maxD;
          d[i * 4] = Math.max(0, Math.min(255, Math.round(128 + dx * 127)));
          d[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 127)));
          d[i * 4 + 2] = 128;
          d[i * 4 + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return c.toDataURL();
      };
      const mkSidebarPrismFilter = (id, url, scale, spread) => {
        const rScale = (scale + spread).toFixed(1);
        const gScale = scale.toFixed(1);
        const bScale = Math.max(1, scale - spread).toFixed(1);
        return (
          '<filter id="' + id + '" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">' +
          '<feImage x="0" y="0" width="100%" height="100%" result="DM" href="' + url + '" preserveAspectRatio="none" />' +
          '<feDisplacementMap in="SourceGraphic" in2="DM" scale="' + rScale + '" xChannelSelector="R" yChannelSelector="G" result="R_DISP" />' +
          '<feColorMatrix in="R_DISP" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="R_CH" />' +
          '<feDisplacementMap in="SourceGraphic" in2="DM" scale="' + gScale + '" xChannelSelector="R" yChannelSelector="G" result="G_DISP" />' +
          '<feColorMatrix in="G_DISP" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="G_CH" />' +
          '<feDisplacementMap in="SourceGraphic" in2="DM" scale="' + bScale + '" xChannelSelector="R" yChannelSelector="G" result="B_DISP" />' +
          '<feColorMatrix in="B_DISP" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="B_CH" />' +
          '<feBlend in="R_CH" in2="G_CH" mode="screen" result="RG" />' +
          '<feBlend in="RG" in2="B_CH" mode="screen" result="RGB" />' +
          "</filter>"
        );
      };
      const popMap = genShaderMap(152, 200);
      const capMap = genShaderMap(92, 56);
      const sideMap = genEdgeBezelMap(110, 250, 0.14);
      const compMap = genEdgeBezelMap(220, 84, 0.26);
      const leftMap = genEdgeBezelMap(100, 260, 0.14);
      if (!popMap || !capMap || !sideMap || !compMap || !leftMap) return "";
      __t3LgSvgDefsHtml =
        "<defs>" +
        mkFilter("t3-lg-popover-dark", popMap, 82, 3.6) +
        mkFilter("t3-lg-popover-light", popMap, 72, 3.2) +
        mkFilter("t3-lg-thumb", capMap, 46, 3.6) +
        mkFilter("t3-lg-pill", capMap, 34, 2.8) +
        mkSidebarPrismFilter("t3-lg-sidebar-light", sideMap, 30, 2.8) +
        mkSidebarPrismFilter("t3-lg-sidebar-dark", sideMap, 34, 3.2) +
        mkSidebarPrismFilter("t3-lg-composer-light", compMap, 34, 3.0) +
        mkSidebarPrismFilter("t3-lg-composer-dark", compMap, 38, 3.4) +
        mkSidebarPrismFilter("t3-lg-left-light", leftMap, 30, 2.8) +
        mkSidebarPrismFilter("t3-lg-left-dark", leftMap, 34, 3.2) +
        "</defs>";
      return __t3LgSvgDefsHtml;
    } catch {
      return "";
    }
  }

  function attachLiquidGlassDocument(targetDoc) {
    const doc = targetDoc || (typeof document !== "undefined" ? document : null);
    if (!doc || !doc.body) return () => {};
    if (__t3AttachedGlassDocs.has(doc)) return () => {};
    const defsHtml = buildLiquidGlassDefsHtml();
    if (!defsHtml) return () => {};
    __t3AttachedGlassDocs.add(doc);
    const win = doc.defaultView || (typeof window !== "undefined" ? window : null);
    let svg = null;
    let rafId = 0;
    let scrollTimer = 0;
    let typingUntil = 0;
    let onMove = null;
    let onScroll = null;
    let onResize = null;
    let onKey = null;
    let stopMotion = null;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      __t3AttachedGlassDocs.delete(doc);
      try {
        if (rafId && win && typeof win.cancelAnimationFrame === "function") win.cancelAnimationFrame(rafId);
        rafId = 0;
        if (scrollTimer && win) win.clearTimeout(scrollTimer);
        scrollTimer = 0;
        if (win && onMove) win.removeEventListener("pointermove", onMove);
        if (win && onScroll) {
          win.removeEventListener("wheel", onScroll, true);
          win.removeEventListener("scroll", onScroll, true);
        }
        if (win && onResize) win.removeEventListener("resize", onResize);
        if (win && onKey) win.removeEventListener("keydown", onKey, true);
        if (typeof stopMotion === "function") stopMotion();
        if (svg && svg.parentNode) svg.parentNode.removeChild(svg);
      } catch {}
    };
    try {
      if (!doc.getElementById("t3-lg-svg-defs")) {
        svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.id = "t3-lg-svg-defs";
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("data-quota-ui-managed", "true");
        svg.style.cssText = "position:fixed;top:0;left:0;width:304px;height:400px;pointer-events:none;opacity:0;z-index:-1;";
        svg.innerHTML = defsHtml;
        doc.body.appendChild(svg);
      }

      // Passive Scroll-Active Fast-Path + Throttled Zero-Layout-Thrash Specular Rim Lighting
      let lastX = 0;
      let lastY = 0;
      let lastAppliedX = -999;
      let lastAppliedY = -999;
      let lastAppliedAt = 0;
      let lastTarget = null;
      const rectCache = new WeakMap();
      onResize = () => { lastAppliedX = -999; lastAppliedY = -999; };
      onScroll = () => {
        if (!doc.documentElement) return;
        if (doc.documentElement.dataset.t3Scrolling !== "1") {
          doc.documentElement.dataset.t3Scrolling = "1";
        }
        if (scrollTimer) win.clearTimeout(scrollTimer);
        scrollTimer = win.setTimeout(() => {
          scrollTimer = 0;
          if (doc.documentElement) delete doc.documentElement.dataset.t3Scrolling;
        }, 140);
      };
      const getCachedRect = (el, now) => {
        const c = rectCache.get(el);
        if (c && now - c.t < 450) return c.r;
        const r = el.getBoundingClientRect();
        rectCache.set(el, { r, t: now });
        return r;
      };
      const applySpecularVars = (el, now) => {
        const r = getCachedRect(el, now);
        if (r.width <= 0 || r.height <= 0) return;
        const ox = Math.max(-50, Math.min(50, ((lastX - (r.left + r.width / 2)) / r.width) * 100));
        const oy = Math.max(-50, Math.min(50, ((lastY - (r.top + r.height / 2)) / r.height) * 100));
        el.style.setProperty("--t3-lg-angle", (135 + ox * 1.2).toFixed(1) + "deg");
        el.style.setProperty("--t3-lg-stop1", Math.max(10, 33 + oy * 0.3).toFixed(1) + "%");
        el.style.setProperty("--t3-lg-stop2", Math.min(90, 66 + oy * 0.4).toFixed(1) + "%");
        el.style.setProperty("--t3-lg-a1", (0.28 + Math.abs(ox) * 0.008).toFixed(3));
        el.style.setProperty("--t3-lg-a2", (0.76 + Math.abs(ox) * 0.008).toFixed(3));
      };
      const updateSpecular = () => {
        rafId = 0;
        if (!doc.documentElement) return;
        if (doc.documentElement.dataset.t3Scrolling === "1") return;
        const now = performance.now();
        if (typingUntil > 0 && now < typingUntil) return;
        if (now - lastAppliedAt < 34) return;
        if (Math.abs(lastX - lastAppliedX) < 5 && Math.abs(lastY - lastAppliedY) < 5) return;
        lastAppliedAt = now;
        lastAppliedX = lastX;
        lastAppliedY = lastY;
        const tgt = lastTarget && lastTarget.closest ? lastTarget : null;
        if (!tgt) return;
        const mp = tgt.closest("[data-model-picker-content]");
        const pop = mp ? mp.closest('[data-slot="popover-popup"]') : null;
        if (pop) applySpecularVars(pop, now);
        const zenActive = Boolean(doc.documentElement && doc.documentElement.getAttribute("data-t3-zen") === "on");
        if (!zenActive) {
          const sideCard = tgt.closest("[data-thread-details-card]");
          if (sideCard) applySpecularVars(sideCard, now);
          const compHost = tgt.closest('[data-slot="composer-host"]');
          if (compHost) applySpecularVars(compHost, now);
          const leftBar = tgt.closest('[data-slot="sidebar-inner"]');
          if (leftBar) applySpecularVars(leftBar, now);
        }
        const pill = tgt.closest('[data-chat-provider-model-picker="true"], [data-composer-model-trigger]');
        if (pill) {
          const pr = getCachedRect(pill, now);
          if (pr.width > 0) {
            const pox = Math.max(-50, Math.min(50, ((lastX - (pr.left + pr.width / 2)) / pr.width) * 100));
            pill.style.setProperty("--t3-lg-pill-angle", (135 + pox * 1.2).toFixed(1) + "deg");
          }
        }
      };
      if (win) {
        onKey = (ev) => {
          if (!ev || ev.metaKey || ev.ctrlKey || ev.altKey) return;
          typingUntil = performance.now() + 180;
        };
        onMove = (ev) => {
          if (doc.documentElement && doc.documentElement.dataset.t3Scrolling === "1") return;
          if (typingUntil > 0 && performance.now() < typingUntil) return;
          lastX = ev.clientX;
          lastY = ev.clientY;
          lastTarget = ev.target;
          if (!rafId && typeof win.requestAnimationFrame === "function") {
            rafId = win.requestAnimationFrame(updateSpecular);
          }
        };
        win.addEventListener("pointermove", onMove, { passive: true });
        win.addEventListener("keydown", onKey, { passive: true, capture: true });
        win.addEventListener("wheel", onScroll, { passive: true, capture: true });
        win.addEventListener("scroll", onScroll, { passive: true, capture: true });
        win.addEventListener("resize", onResize, { passive: true });
        if (typeof document !== "undefined" && doc !== document) {
          stopMotion = initMicroMotionSuite(doc, win);
          win.addEventListener("pagehide", cleanup, { once: true });
        }
      }
    } catch {}
    return cleanup;
  }

  function initLiquidGlass() {
    attachLiquidGlassDocument(typeof document !== "undefined" ? document : null);
  }

  function initInsporaSidebarGlider() {
    try {
      const reducedMotion = () =>
        Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      const ACTIVE_SEL = '[data-sidebar-row][aria-current="page"], [data-sidebar-row][data-active="true"], [data-thread-item][data-active="true"], [data-thread-item][aria-current="page"]';
      let currentHost = null;
      let currentScrollViewport = null;
      let hoverPill = null;
      let activePill = null;
      let activeReady = false;
      let hoverVisible = false;
      let syncRaf = 0;
      let pendingSnap = false;
      let settleTimer = 0;
      let mutObs = null;
      let resObs = null;
      let rowResObs = null;
      let observedActiveRow = null;
      let hostDisposers = [];

      const isLiveVisible = (el, host) => {
        if (!el || !el.isConnected || !host.contains(el)) return false;
        const hidden = el.closest && el.closest('[aria-hidden="true"], [inert], [hidden]');
        if (hidden && host.contains(hidden)) return false;
        return el.offsetWidth > 0 && el.offsetHeight > 0;
      };

      // Compute layout coordinates inside host via the offsetParent chain.
      // Unlike getBoundingClientRect(), offsetTop/offsetLeft ignore in-flight CSS and
      // Web Animations API transforms (e.g. T3 Code's 150ms FLIP translateY animations when
      // threads enter/leave the Working Shelf or folders expand/collapse), preventing the
      // active glider pill from freezing mid-animation between rows.
      const measureInHost = (row, host) => {
        const w = row.offsetWidth;
        const h = row.offsetHeight;
        if (w <= 0 || h <= 0) return null;
        let x = 0;
        let y = 0;
        let cur = row;
        let reached = false;
        let guard = 0;
        while (cur && cur !== host && guard++ < 32) {
          x += cur.offsetLeft || 0;
          y += cur.offsetTop || 0;
          const parent = cur.offsetParent;
          if (!parent) break;
          if (parent === host) {
            reached = true;
            break;
          }
          if (!host.contains(parent)) break;
          x += (parent.clientLeft || 0) - (parent.scrollLeft || 0);
          y += (parent.clientTop || 0) - (parent.scrollTop || 0);
          cur = parent;
        }
        if (reached) {
          return { x, y, width: w, height: h };
        }
        const hr = host.getBoundingClientRect();
        const rr = row.getBoundingClientRect();
        if (rr.width <= 0 || rr.height <= 0 || hr.width <= 0) return null;
        return {
          x: rr.left - hr.left - (host.clientLeft || 0) + (host.scrollLeft || 0),
          y: rr.top - hr.top - (host.clientTop || 0) + (host.scrollTop || 0),
          width: rr.width,
          height: rr.height,
        };
      };

      const placePill = (pill, host, row, snap) => {
        const box = measureInHost(row, host);
        if (!box) {
          pill.style.opacity = "0";
          pill._t3LastBox = "";
          return false;
        }
        const xStr = box.x.toFixed(1);
        const yStr = box.y.toFixed(1);
        const wStr = box.width.toFixed(1);
        const hStr = box.height.toFixed(1);
        const sig = xStr + "|" + yStr + "|" + wStr + "|" + hStr;
        if (pill._t3LastBox === sig && pill.style.opacity === "1") {
          return true;
        }
        pill._t3LastBox = sig;
        if (snap || reducedMotion()) {
          pill.style.setProperty("transition", "none", "important");
          pill.style.transform = "translate3d(" + xStr + "px," + yStr + "px,0)";
          pill.style.width = wStr + "px";
          pill.style.height = hStr + "px";
          void pill.offsetHeight;
          pill.style.removeProperty("transition");
        } else {
          pill.style.transform = "translate3d(" + xStr + "px," + yStr + "px,0)";
          pill.style.width = wStr + "px";
          pill.style.height = hStr + "px";
        }
        pill.style.opacity = "1";
        return true;
      };

      const findActiveRow = (host) => {
        const candidates = host.querySelectorAll(ACTIVE_SEL);
        for (let i = 0; i < candidates.length; i++) {
          const direct = candidates[i];
          if (!isLiveVisible(direct, host)) continue;
          const row = direct.matches('[data-sidebar-row]')
            ? direct
            : (direct.querySelector('[data-sidebar-row]') || direct);
          if (isLiveVisible(row, host)) return row;
        }
        return null;
      };

      const syncActive = (forceSnap) => {
        syncRaf = 0;
        const snapNow = Boolean(forceSnap || pendingSnap);
        pendingSnap = false;
        if (!currentHost || !currentHost.isConnected || !activePill) return;
        const activeRow = findActiveRow(currentHost);
        if (rowResObs && observedActiveRow !== activeRow) {
          rowResObs.disconnect();
          observedActiveRow = activeRow;
          if (activeRow) rowResObs.observe(activeRow);
        }
        if (!activeRow) {
          activePill.style.opacity = "0";
          activePill._t3LastBox = "";
          activeReady = false;
          return;
        }
        const ok = placePill(activePill, currentHost, activeRow, snapNow || !activeReady);
        if (ok) activeReady = true;
      };

      const scheduleSync = (forceSnap) => {
        if (forceSnap) pendingSnap = true;
        if (syncRaf) return;
        syncRaf = window.requestAnimationFrame(() => syncActive(false));
      };

      const scheduleSettle = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          settleTimer = 0;
          scheduleSync(true);
        }, 220);
      };

      const resolveRow = (target, host) => {
        if (!target || !target.closest) return null;
        const row = target.closest('[data-sidebar-row]');
        if (row && isLiveVisible(row, host)) return row;
        const li = target.closest('li[data-thread-item]');
        if (li && isLiveVisible(li, host)) {
          const inner = li.querySelector('[data-sidebar-row]') || li;
          if (isLiveVisible(inner, host)) return inner;
        }
        return null;
      };

      const detach = () => {
        if (syncRaf) { window.cancelAnimationFrame(syncRaf); syncRaf = 0; }
        if (settleTimer) { window.clearTimeout(settleTimer); settleTimer = 0; }
        if (mutObs) { mutObs.disconnect(); mutObs = null; }
        if (resObs) { resObs.disconnect(); resObs = null; }
        if (rowResObs) { rowResObs.disconnect(); rowResObs = null; }
        observedActiveRow = null;
        for (let i = 0; i < hostDisposers.length; i++) {
          try { hostDisposers[i](); } catch {}
        }
        hostDisposers = [];
        if (currentHost) {
          try {
            currentHost.removeAttribute("data-t3-glider-ready");
            if (hoverPill && hoverPill.parentNode === currentHost) hoverPill.remove();
            if (activePill && activePill.parentNode === currentHost) activePill.remove();
          } catch {}
        }
        currentHost = null;
        currentScrollViewport = null;
        hoverPill = null;
        activePill = null;
        activeReady = false;
        hoverVisible = false;
      };

      const attach = (host) => {
        if (!host || host === currentHost) return;
        detach();
        currentHost = host;
        activeReady = false;
        hoverVisible = false;
        host.setAttribute("data-t3-glider-ready", "true");

        // Append pills at the end of host (z-index: 0, position: absolute) so Tailwind's
        // [&>[data-sidebar=group]:first-child]:pt-0 selector stays intact on sidebar-content.
        hoverPill = host.querySelector(':scope > .t3-inspora-hover-pill');
        if (!hoverPill) {
          hoverPill = document.createElement("div");
          hoverPill.className = "t3-inspora-hover-pill";
          hoverPill.setAttribute("data-t3-inspora-pill", "hover");
          hoverPill.setAttribute("data-quota-ui-managed", "true");
          hoverPill.setAttribute("aria-hidden", "true");
          host.appendChild(hoverPill);
        }
        activePill = host.querySelector(':scope > .t3-inspora-active-pill');
        if (!activePill) {
          activePill = document.createElement("div");
          activePill.className = "t3-inspora-active-pill";
          activePill.setAttribute("data-t3-inspora-pill", "active");
          activePill.setAttribute("data-quota-ui-managed", "true");
          activePill.setAttribute("aria-hidden", "true");
          host.appendChild(activePill);
        }

        const on = (el, type, fn, opts) => {
          el.addEventListener(type, fn, opts);
          hostDisposers.push(() => el.removeEventListener(type, fn, opts));
        };

        on(host, "pointerover", (ev) => {
          if (currentHost !== host || !hoverPill) return;
          if (document.documentElement.dataset.t3Scrolling === "1") return;
          const row = resolveRow(ev.target, host);
          if (!row) {
            hoverPill.style.opacity = "0";
            hoverPill._t3LastBox = "";
            hoverVisible = false;
            return;
          }
          const activeRow = findActiveRow(host);
          if (activeRow && (row === activeRow || row.contains(activeRow) || activeRow.contains(row))) {
            hoverPill.style.opacity = "0";
            hoverPill._t3LastBox = "";
            hoverVisible = false;
            return;
          }
          placePill(hoverPill, host, row, !hoverVisible);
          hoverVisible = true;
        }, { passive: true });

        on(host, "pointerleave", () => {
          if (hoverPill) {
            hoverPill.style.opacity = "0";
            hoverPill._t3LastBox = "";
          }
          hoverVisible = false;
        }, { passive: true });

        on(host, "transitionend", (ev) => {
          if (ev.target === hoverPill || ev.target === activePill) return;
          const prop = ev.propertyName || "";
          if (/^(height|max-height|padding|margin|grid-template|flex|transform|top|bottom)/.test(prop)) {
            scheduleSync(true);
          }
        }, { passive: true });

        currentScrollViewport = host.closest && host.closest('[data-slot="scroll-area-viewport"]');
        if (currentScrollViewport) {
          on(currentScrollViewport, "scroll", () => {
            if (hoverVisible && hoverPill) {
              hoverPill.style.opacity = "0";
              hoverPill._t3LastBox = "";
              hoverVisible = false;
            }
          }, { passive: true });
        }

        mutObs = new MutationObserver((records) => {
          let relevant = false;
          for (let i = 0; i < records.length; i++) {
            const t = records[i].target;
            if (t === hoverPill || t === activePill) continue;
            relevant = true;
            break;
          }
          if (!relevant) return;
          scheduleSync(false);
          scheduleSettle();
        });
        mutObs.observe(host, {
          subtree: true,
          childList: true,
          attributes: true,
          attributeFilter: ["aria-current", "data-active", "aria-expanded", "data-state", "data-open", "data-closed", "aria-hidden", "hidden", "inert"],
        });

        if (typeof ResizeObserver === "function") {
          resObs = new ResizeObserver(() => scheduleSync(true));
          resObs.observe(host);
          rowResObs = new ResizeObserver(() => scheduleSync(true));
        }

        if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === "function") {
          document.fonts.ready.then(() => {
            if (currentHost === host) scheduleSync(true);
          });
        }
        scheduleSync(true);
      };

      const findPreferredHost = () => {
        const sidebar = document.querySelector('[data-slot="sidebar"][data-side="left"]');
        if (!sidebar) return null;
        return (
          sidebar.querySelector('[data-slot="sidebar-content"]') ||
          sidebar.querySelector('[data-slot="scroll-area-viewport"]')
        );
      };

      const ensureAttached = () => {
        if (currentHost && currentHost.isConnected && currentHost.getAttribute("data-slot") === "sidebar-content") {
          return;
        }
        const host = findPreferredHost();
        if (host && host !== currentHost) attach(host);
      };

      ensureAttached();
      window.setTimeout(ensureAttached, 350);
      window.setTimeout(ensureAttached, 1200);
      document.addEventListener("pointerover", (ev) => {
        if (currentHost && currentHost.isConnected && currentHost.getAttribute("data-slot") === "sidebar-content") return;
        if (ev.target && ev.target.closest && ev.target.closest('[data-slot="sidebar"][data-side="left"]')) {
          ensureAttached();
        }
      }, { passive: true });
      document.addEventListener("click", (ev) => {
        ensureAttached();
        if (ev.target && ev.target.closest && ev.target.closest('[data-slot="sidebar"][data-side="left"]')) {
          scheduleSync(false);
          scheduleSettle();
        }
      }, { passive: true });
      document.addEventListener("keydown", () => {
        ensureAttached();
      }, { passive: true });
      window.addEventListener("popstate", () => {
        ensureAttached();
        scheduleSync(false);
        scheduleSettle();
      });
      window.addEventListener("resize", () => scheduleSync(true), { passive: true });
    } catch {}
  }

  function initMicroMotionSuite(targetDoc, targetWin) {
    const doc = targetDoc || (typeof document !== "undefined" ? document : null);
    const win = targetWin || (doc && doc.defaultView) || (typeof window !== "undefined" ? window : null);
    if (!doc || !win) return () => {};
    const disposers = [];
    const on = (el, type, fn, opts) => {
      el.addEventListener(type, fn, opts);
      disposers.push(() => { try { el.removeEventListener(type, fn, opts); } catch {} });
    };
    try {
      const reducedMotion = () =>
        Boolean(win.matchMedia && win.matchMedia("(prefers-reduced-motion: reduce)").matches);

      // 1. Codeblock Copy Specular Sweep + Button Pop (zero idle)
      on(doc, "click", (ev) => {
        if (reducedMotion()) return;
        const btn = ev.target && ev.target.closest ? ev.target.closest(".chat-markdown-codeblock-header button") : null;
        if (!btn) return;
        const block = btn.closest(".chat-markdown-codeblock");
        if (!block) return;
        const label = ((btn.getAttribute("aria-label") || "") + " " + (btn.getAttribute("title") || "") + " " + (btn.textContent || "")).toLowerCase();
        const isLastHeaderBtn = btn === block.querySelector(".chat-markdown-codeblock-header button:last-of-type");
        if (!/copy|复制|copied/.test(label) && !isLastHeaderBtn) return;
        btn.removeAttribute("data-t3-copy-pop");
        block.removeAttribute("data-t3-copied");
        void block.offsetWidth;
        btn.setAttribute("data-t3-copy-pop", "true");
        block.setAttribute("data-t3-copied", "true");
        win.setTimeout(() => {
          btn.removeAttribute("data-t3-copy-pop");
          block.removeAttribute("data-t3-copied");
        }, 460);
      }, { passive: true });

      // 2. New User Message Spring Pop-In + Submit Arrow Lift (active ONLY for 1.2s after send)
      let freshWindowUntil = 0;
      let msgObs = null;
      let msgObsTimer = 0;
      const stopMsgObs = () => {
        if (msgObs) { msgObs.disconnect(); msgObs = null; }
        if (msgObsTimer) { win.clearTimeout(msgObsTimer); msgObsTimer = 0; }
      };
      disposers.push(stopMsgObs);
      const hasOpenComposerPopup = () => {
        const popups = doc.querySelectorAll(
          '[data-composer-command-drawer], [data-slot="combobox-popup"], [data-slot="autocomplete-popup"], [data-suggestion-menu], [role="listbox"]'
        );
        for (let i = 0; i < popups.length; i += 1) {
          const p = popups[i];
          if (!p || !p.isConnected) continue;
          if (p.closest && p.closest("[data-model-picker-content]")) continue;
          if (p.hasAttribute("hidden") || p.getAttribute("aria-hidden") === "true" || p.hasAttribute("data-closed")) continue;
          if (p.offsetWidth > 0 && p.offsetHeight > 0) return true;
        }
        return false;
      };
      const triggerSendPulse = (composerHost) => {
        if (reducedMotion()) return;
        const submitBtn = composerHost && composerHost.querySelector
          ? composerHost.querySelector('[data-chat-composer-footer="true"] button[type="submit"]')
          : doc.querySelector('[data-slot="composer-host"] [data-chat-composer-footer="true"] button[type="submit"]');
        if (submitBtn && (submitBtn.disabled || submitBtn.getAttribute("aria-disabled") === "true")) return;
        freshWindowUntil = performance.now() + 1200;
        if (submitBtn) {
          submitBtn.removeAttribute("data-t3-submit-lift");
          void submitBtn.offsetWidth;
          submitBtn.setAttribute("data-t3-submit-lift", "true");
          win.setTimeout(() => submitBtn.removeAttribute("data-t3-submit-lift"), 260);
        }
        stopMsgObs();
        msgObs = new MutationObserver((records) => {
          if (performance.now() > freshWindowUntil) { stopMsgObs(); return; }
          for (let i = 0; i < records.length; i += 1) {
            const added = records[i].addedNodes;
            for (let j = 0; j < added.length; j += 1) {
              const n = added[j];
              if (!n || n.nodeType !== 1) continue;
              const bubble = n.matches && n.matches("[data-user-message-bubble]")
                ? n
                : (n.querySelector ? n.querySelector("[data-user-message-bubble]") : null);
              if (bubble && !bubble.hasAttribute("data-t3-fresh-msg")) {
                bubble.setAttribute("data-t3-fresh-msg", "true");
                win.setTimeout(() => bubble.removeAttribute("data-t3-fresh-msg"), 320);
                stopMsgObs();
                return;
              }
            }
          }
        });
        const observeRoot =
          doc.querySelector("[data-chat-column]") ||
          doc.querySelector('[data-slot="sidebar-inset"]') ||
          doc.body;
        if (observeRoot) msgObs.observe(observeRoot, { childList: true, subtree: true });
        msgObsTimer = win.setTimeout(stopMsgObs, 1250);
      };
      on(doc, "click", (ev) => {
        const submitBtn = ev.target && ev.target.closest
          ? ev.target.closest('[data-slot="composer-host"] [data-chat-composer-footer="true"] button[type="submit"]:not(:disabled)')
          : null;
        if (submitBtn) triggerSendPulse(submitBtn.closest('[data-slot="composer-host"]'));
      }, { passive: true });
      on(doc, "keydown", (ev) => {
        if (ev.key !== "Enter" || ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || ev.isComposing) return;
        const host = ev.target && ev.target.closest ? ev.target.closest('[data-slot="composer-host"]') : null;
        if (!host || hasOpenComposerPopup()) return;
        const submitBtn = host.querySelector('[data-chat-composer-footer="true"] button[type="submit"]');
        if (!submitBtn || submitBtn.disabled || submitBtn.getAttribute("aria-disabled") === "true") return;
        triggerSendPulse(host);
      }, { passive: true });

      // 3. Cross-Thread & Page Route 240ms Micro-Reveal (pathname changes ONLY — prevents replaceState mid-session flicker)
      const getRouteSig = () => {
        if (!win.location) return "";
        return (win.location.pathname || "") + "|" + (win.location.hash || "");
      };
      let lastRouteSig = getRouteSig();
      let threadEnterTimer = 0;
      let lastRevealedEl = null;
      const clearReveal = () => {
        if (threadEnterTimer) { win.clearTimeout(threadEnterTimer); threadEnterTimer = 0; }
        if (lastRevealedEl) {
          try { lastRevealedEl.removeAttribute("data-t3-thread-enter"); } catch {}
          lastRevealedEl = null;
        }
      };
      disposers.push(clearReveal);
      const hasNativeViewTransitions = () =>
        typeof doc.startViewTransition === "function" &&
        Boolean(win.CSS && typeof win.CSS.supports === "function" && win.CSS.supports("selector(:active-view-transition-type(a))"));
      const pickRevealTarget = () => {
        const tl =
          doc.querySelector("[data-chat-column] [data-timeline-root]") ||
          doc.querySelector("[data-timeline-root]") ||
          doc.querySelector("[data-chat-canvas] .messages-timeline-scroll");
        if (tl && !tl.querySelector('[data-slot="composer-host"], [data-thread-details-card]')) return tl;
        const inset = doc.querySelector('[data-slot="sidebar-inset"]');
        if (!inset) return null;
        const main = inset.querySelector("main") || inset.querySelector('[data-slot="scroll-area-viewport"] > div') || inset.firstElementChild;
        if (main && !main.querySelector('[data-slot="composer-host"], [data-thread-details-card]')) return main;
        return null;
      };
      const checkThreadSwitchReveal = () => {
        const curSig = getRouteSig();
        if (!curSig || curSig === lastRouteSig) return;
        lastRouteSig = curSig;
        if (reducedMotion() || hasNativeViewTransitions()) return;
        const applyReveal = () => {
          const target = pickRevealTarget();
          if (!target) return;
          clearReveal();
          void target.offsetWidth;
          target.setAttribute("data-t3-thread-enter", "true");
          lastRevealedEl = target;
          threadEnterTimer = win.setTimeout(() => {
            threadEnterTimer = 0;
            if (lastRevealedEl === target) {
              target.removeAttribute("data-t3-thread-enter");
              lastRevealedEl = null;
            }
          }, 270);
        };
        win.requestAnimationFrame(applyReveal);
      };
      if (win.history && typeof win.history.pushState === "function" && !win.history._t3MotionHooked) {
        const origPush = win.history.pushState.bind(win.history);
        win.history.pushState = function () {
          const res = origPush.apply(win.history, arguments);
          checkThreadSwitchReveal();
          win.setTimeout(scanSegmentedGroups, 120);
          return res;
        };
        win.history._t3MotionHooked = true;
      }
      on(win, "popstate", () => {
        checkThreadSwitchReveal();
        win.setTimeout(scanSegmentedGroups, 120);
      });
      on(win, "hashchange", () => {
        checkThreadSwitchReveal();
        win.setTimeout(scanSegmentedGroups, 120);
      });

      // Shared offsetParent layout box helper for segmented & model-picker gliders.
      // Immune to ancestor popover scale(0.94 -> 1) entrance transforms while still honoring
      // inline translateY/translate3d offsets used by virtualized option rows.
      const parseInlineTranslate = (el) => {
        const tf = el && el.style ? el.style.transform : "";
        if (!tf || tf === "none") return { tx: 0, ty: 0 };
        const m3 = tf.match(/translate3d\\(([-+0-9.]+)px,\\s*([-+0-9.]+)px/);
        if (m3) return { tx: parseFloat(m3[1]) || 0, ty: parseFloat(m3[2]) || 0 };
        const m2 = tf.match(/translate\\(([-+0-9.]+)px(?:,\\s*([-+0-9.]+)px)?/);
        if (m2) return { tx: parseFloat(m2[1]) || 0, ty: parseFloat(m2[2] || "0") || 0 };
        const my = tf.match(/translateY\\(([-+0-9.]+)px/);
        const mx = tf.match(/translateX\\(([-+0-9.]+)px/);
        return {
          tx: mx ? (parseFloat(mx[1]) || 0) : 0,
          ty: my ? (parseFloat(my[1]) || 0) : 0,
        };
      };
      const measureLayoutBox = (el, host) => {
        if (!el || !host || !el.isConnected || !host.contains(el)) return null;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (w <= 0 || h <= 0) return null;
        let x = 0;
        let y = 0;
        let cur = el;
        let reached = false;
        let guard = 0;
        while (cur && cur !== host && guard++ < 32) {
          const tr = parseInlineTranslate(cur);
          x += (cur.offsetLeft || 0) + tr.tx;
          y += (cur.offsetTop || 0) + tr.ty;
          const parent = cur.offsetParent;
          if (!parent) break;
          if (parent === host) {
            reached = true;
            break;
          }
          if (!host.contains(parent)) break;
          x += (parent.clientLeft || 0) - (parent.scrollLeft || 0);
          y += (parent.clientTop || 0) - (parent.scrollTop || 0);
          cur = parent;
        }
        if (reached) {
          return { x, y, width: w, height: h };
        }
        const hr = host.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (er.width <= 0 || er.height <= 0 || hr.width <= 0) return null;
        return {
          x: er.left - hr.left - (host.clientLeft || 0) + (host.scrollLeft || 0),
          y: er.top - hr.top - (host.clientTop || 0) + (host.scrollTop || 0),
          width: er.width,
          height: er.height,
        };
      };
      const applyGliderBox = (glider, box, snap) => {
        if (!box) {
          glider.style.opacity = "0";
          glider._t3BoxSig = "";
          return false;
        }
        const xStr = box.x.toFixed(1);
        const yStr = box.y.toFixed(1);
        const wStr = box.width.toFixed(1);
        const hStr = box.height.toFixed(1);
        const sig = xStr + "|" + yStr + "|" + wStr + "|" + hStr;
        if (glider._t3BoxSig === sig && glider.style.opacity === "1") return true;
        glider._t3BoxSig = sig;
        if (snap || reducedMotion()) {
          glider.style.setProperty("transition", "none", "important");
          glider.style.transform = "translate3d(" + xStr + "px," + yStr + "px,0)";
          glider.style.width = wStr + "px";
          glider.style.height = hStr + "px";
          void glider.offsetHeight;
          glider.style.removeProperty("transition");
        } else {
          glider.style.transform = "translate3d(" + xStr + "px," + yStr + "px,0)";
          glider.style.width = wStr + "px";
          glider.style.height = hStr + "px";
        }
        glider.style.opacity = "1";
        return true;
      };

      // 5. Segmented Toggle-Group Inspora Sliding Pill (Usage / Settings tabs, CNY/USD, 中/EN)
      const attachedGroups = new WeakSet();
      const syncGroup = (group, snap) => {
        if (!group || !group.isConnected) return;
        const glider = group.querySelector(':scope > .t3-seg-glider');
        if (!glider) return;
        const active = group.querySelector('[data-slot="toggle"][data-pressed], [data-slot="toggle"][aria-pressed="true"], button[data-pressed], button[aria-pressed="true"]');
        if (!active) {
          glider.style.opacity = "0";
          glider._t3BoxSig = "";
          glider._t3Ready = false;
          return;
        }
        const ok = applyGliderBox(glider, measureLayoutBox(active, group), Boolean(snap || !glider._t3Ready));
        if (ok) glider._t3Ready = true;
      };
      const attachGroup = (group) => {
        if (!group || attachedGroups.has(group)) return;
        if (group.getAttribute("orientation") === "vertical" || group.dataset.orientation === "vertical") return;
        attachedGroups.add(group);
        group.setAttribute("data-t3-seg-ready", "true");
        let glider = group.querySelector(':scope > .t3-seg-glider');
        if (!glider) {
          glider = doc.createElement("div");
          glider.className = "t3-seg-glider";
          glider.setAttribute("data-quota-ui-managed", "true");
          glider.setAttribute("aria-hidden", "true");
          group.appendChild(glider);
        }
        const mo = new MutationObserver(() => win.requestAnimationFrame(() => syncGroup(group, false)));
        mo.observe(group, { subtree: true, attributes: true, attributeFilter: ["data-pressed", "aria-pressed", "class"] });
        disposers.push(() => mo.disconnect());
        if (typeof ResizeObserver === "function") {
          const ro = new ResizeObserver(() => syncGroup(group, true));
          ro.observe(group);
          disposers.push(() => ro.disconnect());
        }
        win.requestAnimationFrame(() => syncGroup(group, true));
      };
      const scanSegmentedGroups = () => {
        const groups = doc.querySelectorAll('[data-slot="toggle-group"][data-variant="segmented"]');
        for (let i = 0; i < groups.length; i += 1) attachGroup(groups[i]);
      };
      // 5b. Model Picker Sliding Glass Provider Tabs & Shared Row Hover Glider (zero idle)
      const attachedMpTabHosts = new WeakMap();
      const attachMpTabs = (host) => {
        if (!host) return;
        const existingSync = attachedMpTabHosts.get(host);
        if (existingSync) {
          existingSync(true);
          return;
        }
        host.setAttribute("data-t3-mp-tabs-ready", "true");
        let glider = host.querySelector(":scope > .t3-mp-tab-glider");
        if (!glider) {
          glider = doc.createElement("div");
          glider.className = "t3-mp-tab-glider";
          glider.setAttribute("data-quota-ui-managed", "true");
          glider.setAttribute("aria-hidden", "true");
          host.appendChild(glider);
        }
        const syncTabs = (snap) => {
          if (!host.isConnected) return;
          const active = host.querySelector('button[aria-pressed="true"]');
          if (!active) {
            glider.style.opacity = "0";
            glider._t3BoxSig = "";
            glider._t3Ready = false;
            return;
          }
          const ok = applyGliderBox(glider, measureLayoutBox(active, host), Boolean(snap || !glider._t3Ready));
          if (ok) glider._t3Ready = true;
        };
        attachedMpTabHosts.set(host, syncTabs);
        const mo = new MutationObserver(() => win.requestAnimationFrame(() => syncTabs(false)));
        mo.observe(host, { subtree: true, attributes: true, attributeFilter: ["aria-pressed", "class"] });
        disposers.push(() => mo.disconnect());
        if (typeof ResizeObserver === "function") {
          const ro = new ResizeObserver(() => syncTabs(true));
          ro.observe(host);
          disposers.push(() => ro.disconnect());
        }
        win.requestAnimationFrame(() => syncTabs(true));
      };
      const attachedMpLists = new WeakSet();
      const attachMpList = (list) => {
        if (!list || attachedMpLists.has(list)) return;
        attachedMpLists.add(list);
        list.setAttribute("data-t3-mp-list-ready", "true");
        let glider = list.querySelector(":scope > .t3-mp-row-glider");
        if (!glider) {
          glider = doc.createElement("div");
          glider.className = "t3-mp-row-glider";
          glider.setAttribute("data-quota-ui-managed", "true");
          glider.setAttribute("aria-hidden", "true");
          list.appendChild(glider);
        }
        let visible = false;
        const hideRowGlider = () => {
          if (!visible && glider.style.opacity === "0") return;
          glider.style.opacity = "0";
          glider._t3BoxSig = "";
          visible = false;
        };
        on(list, "pointerover", (ev) => {
          if (doc.documentElement && doc.documentElement.dataset.t3Scrolling === "1") return;
          const opt = ev.target && ev.target.closest ? ev.target.closest('[role="option"]') : null;
          if (!opt || !list.contains(opt) || opt.getAttribute("aria-selected") === "true") {
            hideRowGlider();
            return;
          }
          const ok = applyGliderBox(glider, measureLayoutBox(opt, list), !visible);
          visible = ok;
        }, { passive: true });
        on(list, "pointerleave", hideRowGlider, { passive: true });
        const scrollScope = (list.closest && list.closest("[data-model-picker-content]")) || list;
        on(scrollScope, "scroll", hideRowGlider, { passive: true, capture: true });
      };
      const scanModelPickerEnhancements = () => {
        const tabHost = doc.querySelector("[data-model-picker-sidebar] > div:first-child > div");
        if (tabHost) attachMpTabs(tabHost);
        const listHost = doc.querySelector('[data-model-picker-content] [data-slot="combobox-list"]');
        if (listHost) attachMpList(listHost);
      };
      scanSegmentedGroups();
      win.setTimeout(scanSegmentedGroups, 400);
      on(doc, "pointerover", (ev) => {
        if (!ev.target || !ev.target.closest) return;
        const g = ev.target.closest('[data-slot="toggle-group"][data-variant="segmented"]');
        if (g) attachGroup(g);
        const mp = ev.target.closest("[data-model-picker-content]");
        if (mp) scanModelPickerEnhancements();
      }, { passive: true });
      on(doc, "click", (ev) => {
        if (!ev.target || !ev.target.closest) return;
        if (ev.target.closest('[data-sidebar-row], [data-thread-item], a[href]')) {
          win.requestAnimationFrame(checkThreadSwitchReveal);
          win.setTimeout(checkThreadSwitchReveal, 55);
        }
        const g = ev.target.closest('[data-slot="toggle-group"][data-variant="segmented"]');
        if (g) {
          attachGroup(g);
          win.requestAnimationFrame(() => syncGroup(g, false));
          return;
        }
        if (ev.target.closest('[data-composer-model-trigger], [data-chat-provider-model-picker="true"], button:has([data-chat-provider-model-picker-label="true"]), [data-model-picker-content]')) {
          win.setTimeout(scanModelPickerEnhancements, 40);
          win.setTimeout(scanModelPickerEnhancements, 160);
          win.setTimeout(scanModelPickerEnhancements, 260);
          return;
        }
        if (ev.target.closest('a[href], [role="tab"], [data-slot="sidebar-menu-button"]')) {
          win.setTimeout(scanSegmentedGroups, 120);
        }
      }, { passive: true });
      on(win, "popstate", () => {
        win.requestAnimationFrame(checkThreadSwitchReveal);
        win.setTimeout(scanSegmentedGroups, 150);
      });
      // 6. Snappy Liquid Button Ripple on trigger click (zero idle, 320ms)
      const RIPPLE_SEL = '[data-workspace-titlebar-controls] button, [data-composer-model-trigger], [data-chat-provider-model-picker="true"], [data-slot="composer-host"] [data-chat-composer-footer="true"] button, [data-preview-panel-mode="inline"]:has([data-side-chat-pane]) > div:first-child button';
      on(doc, "click", (ev) => {
        if (reducedMotion()) return;
        const btn = ev.target && ev.target.closest ? ev.target.closest(RIPPLE_SEL) : null;
        if (!btn || btn.disabled) return;
        btn.removeAttribute("data-t3-liquid-ripple");
        void btn.offsetWidth;
        btn.setAttribute("data-t3-liquid-ripple", "true");
        win.setTimeout(() => btn.removeAttribute("data-t3-liquid-ripple"), 360);
      }, { passive: true });

      // 7. Canvas UI Organic Monochrome Liquid Silk Wave (Empty Welcome ONLY · 1x DPR · 30fps · Zero Body MutationObserver)
      let silkCanvas = null;
      let silkHost = null;
      let silkRaf = 0;
      let silkPhase = 0;
      let silkLastDraw = 0;
      let silkPtrX = 0.5;
      let silkPtrY = 0.5;
      const stopSilk = () => {
        if (silkRaf) { win.cancelAnimationFrame(silkRaf); silkRaf = 0; }
        if (silkCanvas) silkCanvas.style.opacity = "0";
      };
      const isDarkDoc = () =>
        doc.documentElement.classList.contains("dark") ||
        doc.documentElement.getAttribute("data-theme") === "dark";
      const drawSilk = (ts) => {
        silkRaf = 0;
        if (!silkCanvas || !silkHost || !silkHost.isConnected || doc.hidden || reducedMotion()) {
          stopSilk();
          return;
        }
        if (doc.documentElement.dataset.t3Scrolling === "1") {
          silkRaf = win.requestAnimationFrame(drawSilk);
          return;
        }
        if (ts - silkLastDraw < 33) {
          silkRaf = win.requestAnimationFrame(drawSilk);
          return;
        }
        silkLastDraw = ts;
        const ctx = silkCanvas.getContext("2d");
        if (!ctx) return;
        const w = silkHost.clientWidth;
        const h = silkHost.clientHeight;
        if (w < 120 || h < 120) {
          silkRaf = win.requestAnimationFrame(drawSilk);
          return;
        }
        if (silkCanvas.width !== w || silkCanvas.height !== h) {
          silkCanvas.width = w;
          silkCanvas.height = h;
        }
        ctx.clearRect(0, 0, w, h);
        const dark = isDarkDoc();
        silkPhase += 0.026;
        const gx = w * (0.22 + silkPtrX * 0.56);
        const gy = h * (0.18 + silkPtrY * 0.46);
        const grad = ctx.createRadialGradient(gx, gy, 10, gx, gy, Math.max(w, h) * 0.42);
        if (dark) {
          grad.addColorStop(0, "rgba(255,255,255,0.085)");
          grad.addColorStop(1, "rgba(255,255,255,0)");
        } else {
          grad.addColorStop(0, "rgba(15,23,42,0.055)");
          grad.addColorStop(1, "rgba(15,23,42,0)");
        }
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
        for (let b = 0; b < 4; b += 1) {
          ctx.beginPath();
          const baseY = h * (0.26 + b * 0.125);
          const amp = 16 + b * 4;
          for (let x = 0; x <= w; x += 14) {
            const nx = x / w;
            const pull = Math.exp(-Math.pow((nx - silkPtrX) * 2.8, 2)) * (silkPtrY - 0.5) * 24;
            const y = baseY + Math.sin(nx * 4.6 + silkPhase + b * 1.25) * amp + Math.cos(nx * 2.7 - silkPhase * 0.68 + b) * (amp * 0.45) + pull;
            if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.lineWidth = b === 0 ? 1.4 : 1.15;
          ctx.strokeStyle = dark
            ? "rgba(255,255,255," + (0.14 - b * 0.022).toFixed(3) + ")"
            : "rgba(15,23,42," + (0.11 - b * 0.017).toFixed(3) + ")";
          ctx.stroke();
        }
        silkRaf = win.requestAnimationFrame(drawSilk);
      };
      const syncSilkState = () => {
        if (doc.hidden || reducedMotion()) {
          stopSilk();
          return;
        }
        const host =
          doc.querySelector('[data-chat-workspace-drop-target="true"]:not([data-side-chat-pane] *)') ||
          doc.querySelector('[data-slot="sidebar-inset"]');
        if (!host) {
          stopSilk();
          return;
        }
        const hasMessages = Boolean(host.querySelector("[data-user-message-bubble], .chat-markdown"));
        if (hasMessages) {
          stopSilk();
          return;
        }
        if (silkHost !== host) {
          if (silkCanvas && silkCanvas.parentElement) silkCanvas.remove();
          silkHost = host;
          silkCanvas = host.querySelector(":scope > canvas.t3-liquid-silk-canvas");
          if (!silkCanvas) {
            silkCanvas = doc.createElement("canvas");
            silkCanvas.className = "t3-liquid-silk-canvas";
            silkCanvas.setAttribute("data-quota-ui-managed", "true");
            silkCanvas.setAttribute("aria-hidden", "true");
            if (win.getComputedStyle(host).position === "static") host.style.position = "relative";
            host.insertBefore(silkCanvas, host.firstChild);
          }
        }
        if (silkCanvas) silkCanvas.style.opacity = "1";
        if (!silkRaf) silkRaf = win.requestAnimationFrame(drawSilk);
      };
      let silkCheckTimer = 0;
      const scheduleSilkCheck = (delayMs) => {
        if (silkCheckTimer) win.clearTimeout(silkCheckTimer);
        silkCheckTimer = win.setTimeout(() => {
          silkCheckTimer = 0;
          syncSilkState();
        }, typeof delayMs === "number" ? delayMs : 160);
      };
      on(doc, "pointermove", (ev) => {
        if (!silkHost || !silkRaf) return;
        const r = silkHost.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          silkPtrX = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
          silkPtrY = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
        }
      }, { passive: true });
      on(doc, "click", (ev) => {
        if (!ev.target || !ev.target.closest) return;
        if (ev.target.closest('[data-sidebar-row], [data-thread-item], [data-slot="composer-host"] button[type="submit"], [data-app-sidebar] button')) {
          scheduleSilkCheck(180);
        }
      }, { passive: true });
      on(doc, "keydown", (ev) => {
        if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) scheduleSilkCheck(220);
      }, { passive: true });
      on(win, "popstate", () => scheduleSilkCheck(160));
      on(doc, "visibilitychange", () => scheduleSilkCheck(50));
      const silkAttrObs = new MutationObserver(() => scheduleSilkCheck(50));
      if (doc.documentElement) {
        silkAttrObs.observe(doc.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
      }
      disposers.push(() => {
        if (silkCheckTimer) win.clearTimeout(silkCheckTimer);
        silkAttrObs.disconnect();
        stopSilk();
      });
      scheduleSilkCheck(450);
    } catch {}
    return () => {
      for (let i = 0; i < disposers.length; i += 1) {
        try { disposers[i](); } catch {}
      }
    };
  }

  function initZenFluidRibbon() {
    if (typeof window === "undefined" || typeof document === "undefined") return () => {};
    const win = window;
    const doc = document;
    const docEl = doc.documentElement;
    if (!docEl || !doc.body) return () => {};
    if (win.__t3ZenController && typeof win.__t3ZenController.dispose === "function") {
      try { win.__t3ZenController.dispose(); } catch {}
    }

    const ZEN_KEY = "t3-glass-zen-mode";
    const disposers = [];
    const on = (target, type, fn, opts) => {
      if (!target || typeof target.addEventListener !== "function") return;
      target.addEventListener(type, fn, opts);
      disposers.push(() => {
        try { target.removeEventListener(type, fn, opts); } catch {}
      });
    };

    const readZenPref = () => {
      try {
        const raw = win.localStorage && win.localStorage.getItem(ZEN_KEY);
        return raw === "off" ? false : true;
      } catch {
        return true;
      }
    };
    const saveZenPref = (enabled) => {
      try {
        if (win.localStorage) win.localStorage.setItem(ZEN_KEY, enabled ? "on" : "off");
      } catch {}
    };

    let zenOn = readZenPref();
    let leftOpen = false;
    let leftPinned = false;
    let rightOpen = false;
    let edgeOpenTimer = 0;
    let edgeCloseTimer = 0;
    const clearEdgeTimers = () => {
      if (edgeOpenTimer) { win.clearTimeout(edgeOpenTimer); edgeOpenTimer = 0; }
      if (edgeCloseTimer) { win.clearTimeout(edgeCloseTimer); edgeCloseTimer = 0; }
    };
    disposers.push(clearEdgeTimers);

    const mk = (tag, cls) => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      el.setAttribute("data-quota-ui-managed", "true");
      return el;
    };

    const scrim = mk("div", "t3-zen-scrim");
    scrim.setAttribute("aria-hidden", "true");

    const edgeHandle = mk("button", "t3-zen-edge-handle");
    edgeHandle.type = "button";
    edgeHandle.setAttribute("aria-label", "展开侧边会话栏");
    edgeHandle.title = "展开项目与会话 (⌘B)";

    const whisperWrap = mk("div", "t3-zen-whisper-wrap");
    const whisperBtn = mk("button", "t3-zen-whisper-btn");
    whisperBtn.type = "button";
    whisperBtn.setAttribute("aria-expanded", "false");
    whisperBtn.title = "展开右侧详情与 20 格额度矩阵";
    const whisperDot = mk("span", "t3-zen-whisper-dot");
    const whisperText = mk("span", "t3-zen-whisper-text");
    whisperText.textContent = "详情 · 额度";
    whisperBtn.appendChild(whisperDot);
    whisperBtn.appendChild(whisperText);

    const modePill = mk("button", "t3-zen-mode-pill");
    modePill.type = "button";
    modePill.title = "在禅意无界模式与经典三栏间切换";

    whisperWrap.appendChild(whisperBtn);
    whisperWrap.appendChild(modePill);

    doc.body.appendChild(scrim);
    doc.body.appendChild(edgeHandle);
    doc.body.appendChild(whisperWrap);

    const isZh = () => {
      try {
        return !(globalThis.__t3QuotaUi && typeof globalThis.__t3QuotaUi.isZh === "function" && !globalThis.__t3QuotaUi.isZh());
      } catch {
        return true;
      }
    };

    // Read visible semantic text while reading .t3-roll-num[aria-label] and skipping aria-hidden odometer drums
    const readVisibleText = (node) => {
      if (!node) return "";
      if (node.nodeType === 3) return node.nodeValue || node.textContent || "";
      if (node.getAttribute && node.getAttribute("aria-hidden") === "true") return "";
      const cls = typeof node.className === "string" ? node.className : "";
      if (cls.includes("t3-roll-num")) {
        const al = node.getAttribute ? node.getAttribute("aria-label") : null;
        return al ? " " + al + " " : "";
      }
      const kids = node.childNodes || node.children || [];
      if (!kids || kids.length === 0) return node.textContent || "";
      let out = "";
      for (let i = 0; i < kids.length; i += 1) {
        out += readVisibleText(kids[i]);
      }
      return out;
    };

    const syncAttrs = () => {
      docEl.setAttribute("data-t3-zen", zenOn ? "on" : "off");
      docEl.setAttribute("data-t3-zen-left", zenOn && leftOpen ? "open" : "closed");
      docEl.setAttribute("data-t3-zen-right", zenOn && rightOpen ? "open" : "closed");
      whisperBtn.setAttribute("aria-expanded", zenOn && rightOpen ? "true" : "false");
      const zh = isZh();
      modePill.textContent = zenOn ? (zh ? "禅意" : "Zen") : (zh ? "三栏" : "Classic");
    };

    const setLeft = (next, pinned) => {
      clearEdgeTimers();
      leftOpen = Boolean(next);
      leftPinned = leftOpen ? (pinned !== false) : false;
      if (leftOpen) rightOpen = false;
      syncAttrs();
    };
    const setRight = (next) => {
      const want = Boolean(next);
      if (want && !doc.querySelector('[data-thread-details-panel="inline"]')) {
        const nativeBtn =
          doc.querySelector("[data-thread-panel-toggle] button") ||
          doc.querySelector('[data-workspace-titlebar-controls] button[aria-label*="detail" i]') ||
          doc.querySelector('[data-workspace-titlebar-controls] button[aria-label*="详情"]');
        if (nativeBtn && typeof nativeBtn.click === "function") {
          nativeBtn.click();
          return;
        }
      }
      rightOpen = want;
      if (rightOpen) leftOpen = false;
      syncAttrs();
    };

    const setZen = (enabled) => {
      zenOn = Boolean(enabled);
      if (!zenOn) {
        leftOpen = false;
        rightOpen = false;
      }
      saveZenPref(zenOn);
      syncAttrs();
      syncWhisper();
    };

    let observedChatCol = null;
    const chatColRo = typeof win.ResizeObserver === "function"
      ? new win.ResizeObserver(() => syncWhisperPosition())
      : null;
    if (chatColRo) {
      disposers.push(() => {
        try { chatColRo.disconnect(); } catch {}
        observedChatCol = null;
      });
    }

    const syncWhisperPosition = () => {
      const chatCol = doc.querySelector("[data-chat-column]");
      if (chatColRo && observedChatCol !== chatCol) {
        try { chatColRo.disconnect(); } catch {}
        observedChatCol = chatCol || null;
        if (chatCol) {
          try { chatColRo.observe(chatCol); } catch {}
        }
      }
      // Hide whisper bar cleanly when the right preview/file panel is maximized over chat
      if (chatCol && chatCol.getAttribute && chatCol.getAttribute("data-chat-column-maximized-away") === "true") {
        whisperWrap.style.display = "none";
        return;
      }
      const chatRect = chatCol && chatCol.getBoundingClientRect ? chatCol.getBoundingClientRect() : null;
      if (chatCol && chatRect && chatRect.width > 0 && chatRect.width < 180) {
        whisperWrap.style.display = "none";
        return;
      }
      whisperWrap.style.display = "";

      const ctrl = doc.querySelector("[data-workspace-titlebar-controls]");
      const ctrlRect = ctrl && ctrl.getBoundingClientRect ? ctrl.getBoundingClientRect() : null;
      const winW = win.innerWidth || 0;

      if (chatRect && chatRect.width > 0 && winW > 0) {
        // When the Right Panel (tabs/preview/files) is open side-by-side, chatRect.right sits to the left of ctrlRect.left.
        // Anchor strictly inside the chat column so we NEVER overlap the Right Panel's tab strip.
        const rightPanelSplit = Boolean(ctrlRect && ctrlRect.width > 0 && chatRect.right < ctrlRect.left - 8);
        const anchorRight = rightPanelSplit
          ? chatRect.right - 12
          : (ctrlRect && ctrlRect.width > 0 ? Math.min(chatRect.right - 12, ctrlRect.left - 10) : chatRect.right - 12);
        const offset = Math.max(12, Math.ceil(winW - anchorRight));
        whisperWrap.style.right = offset + "px";
        whisperWrap.style.maxWidth = Math.max(120, Math.floor(chatRect.width - 140)) + "px";
        return;
      }

      whisperWrap.style.maxWidth = "";
      if (ctrlRect && ctrlRect.width > 0 && winW > 0) {
        const offset = Math.max(18, Math.ceil(winW - ctrlRect.left + 10));
        whisperWrap.style.right = offset + "px";
      } else {
        whisperWrap.style.right = "18px";
      }
    };

    const syncWhisper = () => {
      syncWhisperPosition();
      if (!zenOn) return;
      const hasChatSurface = Boolean(
        doc.querySelector('[data-thread-details-panel="inline"]') ||
        doc.querySelector("[data-chat-column]")
      );
      whisperBtn.style.display = hasChatSurface ? "" : "none";
      if (!hasChatSurface) return;
      const zh = isZh();
      const parts = [];
      let quotaText = "";

      const strip = doc.querySelector('[data-slot="composer-telemetry-strip"]');
      const details = doc.querySelector("[data-thread-details-card]");
      const stripTxt = strip ? readVisibleText(strip).replace(/\\s+/g, " ").trim() : "";
      const detailsTxt = details ? readVisibleText(details).replace(/\\s+/g, " ").trim() : "";

      const ctxEl = details && details.querySelector ? details.querySelector(".t3-tel-ctx-card .t3-roll-num") : null;
      const ctxLabel = ctxEl && ctxEl.getAttribute ? ctxEl.getAttribute("aria-label") : null;
      const ctxMatch = ctxLabel && /^\\d{1,3}%$/.test(ctxLabel)
        ? [ctxLabel, ctxLabel]
        : (detailsTxt || stripTxt).match(/(?:上下文|Context)[^\\d%]*(\\d{1,3}%)/i) || stripTxt.match(/\\b(\\d{1,3}%)\\b/);
      if (ctxMatch) {
        const n = parseInt(ctxMatch[1], 10);
        if (!Number.isNaN(n) && n >= 0 && n <= 100) {
          parts.push((zh ? "上下文 " : "Ctx ") + n + "%");
        }
      }

      const spdEl = details && details.querySelector ? details.querySelector(".t3-tel-speed-big .t3-roll-num") : null;
      const spdLabel = spdEl && spdEl.getAttribute ? spdEl.getAttribute("aria-label") : null;
      const spdMatch = spdLabel && /^\\d+(?:\\.\\d+)?$/.test(spdLabel)
        ? [spdLabel, spdLabel]
        : (detailsTxt || stripTxt).match(/(?:^|\\s)(\\d{1,4}(?:\\.\\d+)?)\\s*tok\\/s/i);
      if (spdMatch) parts.push(spdMatch[1] + " tok/s");

      const quotaMatch =
        (stripTxt || detailsTxt).match(/(Gemini|Claude|Codex|Antigravity)[^%\\d]{0,18}(\\d{1,3}%)/i);
      if (quotaMatch) {
        const qn = parseInt(quotaMatch[2], 10);
        if (!Number.isNaN(qn) && qn >= 0 && qn <= 100) {
          quotaText = quotaMatch[1] + " " + qn + "%";
        }
      }

      const head = parts.length > 0 ? parts.join(" · ") : (zh ? "详情" : "Details");
      whisperText.textContent = "";
      if (quotaText) {
        whisperText.appendChild(doc.createTextNode(head + " · "));
        const qSpan = mk("span", "t3-zen-whisper-quota");
        qSpan.textContent = quotaText;
        whisperText.appendChild(qSpan);
      } else {
        whisperText.textContent = head;
      }
    };

    on(scrim, "click", () => {
      setLeft(false);
      setRight(false);
    });
    on(edgeHandle, "click", () => setLeft(!leftOpen));
    on(whisperBtn, "click", () => setRight(!rightOpen));
    on(modePill, "click", () => setZen(!zenOn));

    on(doc, "click", (ev) => {
      if (!zenOn || !ev.target || !ev.target.closest) return;
      // Intercept native left sidebar toggle button to slide our Floating Glass Drawer
      const sbCtrlBtn = ev.target.closest("[data-sidebar-control] button");
      if (sbCtrlBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        setLeft(!leftOpen);
        return;
      }
      // Re-sync whisper position after clicking titlebar controls (e.g. toggling / maximizing Right Panel)
      if (ev.target.closest("[data-workspace-titlebar-controls]")) {
        win.setTimeout(syncWhisperPosition, 60);
        win.setTimeout(syncWhisperPosition, 220);
      }
      // Auto-tuck Left Glass Drawer immediately in sync with the Apple View Transition when selecting a thread
      if (leftOpen && ev.target.closest('[data-slot="sidebar"][data-side="left"] [data-thread-item]')) {
        setLeft(false);
        return;
      }
      // Clicking inside an auto-peeked sidebar (e.g. search or folder toggle) pins it until dismissed
      if (leftOpen && !leftPinned && ev.target.closest('[data-slot="sidebar"][data-side="left"] [data-slot="sidebar-container"]')) {
        leftPinned = true;
        clearEdgeTimers();
      }
    }, true);

    // macOS Auto-Hide Dock style left-edge hover auto-peek (8px hot-zone, 180ms dwell, silent during drag/scroll)
    on(doc, "pointermove", (ev) => {
      if (!zenOn || rightOpen || !ev) return;
      if (ev.buttons !== 0 || (docEl.dataset && docEl.dataset.t3Scrolling === "1")) {
        clearEdgeTimers();
        return;
      }
      const x = typeof ev.clientX === "number" ? ev.clientX : 9999;
      const y = typeof ev.clientY === "number" ? ev.clientY : 0;
      if (!leftOpen) {
        if (x <= 8 && y >= 48) {
          if (!edgeOpenTimer) {
            edgeOpenTimer = win.setTimeout(() => {
              edgeOpenTimer = 0;
              if (zenOn && !leftOpen && !rightOpen) setLeft(true, false);
            }, 180);
          }
        } else if (x > 14 && edgeOpenTimer) {
          win.clearTimeout(edgeOpenTimer);
          edgeOpenTimer = 0;
        }
      } else if (!leftPinned) {
        const focusedInSb = Boolean(
          doc.activeElement &&
          doc.activeElement.closest &&
          doc.activeElement.closest('[data-slot="sidebar"][data-side="left"]')
        );
        if (x <= 324 || focusedInSb) {
          if (edgeCloseTimer) { win.clearTimeout(edgeCloseTimer); edgeCloseTimer = 0; }
        } else if (!edgeCloseTimer) {
          edgeCloseTimer = win.setTimeout(() => {
            edgeCloseTimer = 0;
            if (zenOn && leftOpen && !leftPinned) setLeft(false);
          }, 260);
        }
      }
    }, { passive: true });

    on(doc, "keydown", (ev) => {
      if (!zenOn) return;
      if (ev.key === "Escape" && (leftOpen || rightOpen)) {
        setLeft(false);
        setRight(false);
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && (ev.key === "b" || ev.key === "B")) {
        ev.preventDefault();
        ev.stopPropagation();
        setLeft(!leftOpen);
      }
    }, true);

    on(win, "resize", syncWhisperPosition, { passive: true });
    on(win, "popstate", () => win.setTimeout(syncWhisper, 140));
    on(win, "hashchange", () => win.setTimeout(syncWhisper, 140));
    on(doc, "visibilitychange", () => { if (!doc.hidden) syncWhisper(); });

    const syncTimer = win.setInterval(() => {
      if (!doc.hidden && zenOn) syncWhisper();
    }, 2500);
    disposers.push(() => win.clearInterval(syncTimer));

    syncAttrs();
    win.setTimeout(syncWhisper, 240);

    const dispose = () => {
      for (let i = 0; i < disposers.length; i += 1) {
        try { disposers[i](); } catch {}
      }
      for (const node of [scrim, edgeHandle, whisperWrap]) {
        try { if (node && node.parentNode) node.parentNode.removeChild(node); } catch {}
      }
      docEl.removeAttribute("data-t3-zen");
      docEl.removeAttribute("data-t3-zen-left");
      docEl.removeAttribute("data-t3-zen-right");
      if (win.__t3ZenController && win.__t3ZenController.dispose === dispose) {
        delete win.__t3ZenController;
      }
    };

    win.__t3ZenController = {
      setZen,
      toggleZen: () => setZen(!zenOn),
      setLeft,
      setRight,
      syncWhisper,
      dispose,
    };
    return dispose;
  }

  let __t3RuntimeBooted = false;
  function bootQuotaUiRuntime() {
    if (__t3RuntimeBooted) return;
    if (typeof document === "undefined" || !document.body) return;
    __t3RuntimeBooted = true;
    initLiquidGlass();
    initInsporaSidebarGlider();
    initMicroMotionSuite();
    initZenFluidRibbon();
    const nativeMatches = () => {
      if (typeof window.__t3NativeSetLocale !== "function") return false;
      const docLang = (document.documentElement.lang || "").toLowerCase();
      const cur = getLang();
      return docLang === cur || (cur === "zh" && docLang.startsWith("zh")) || (cur === "en" && docLang.startsWith("en"));
    };
    let timer = 0;
    let i18nObserving = false;
    const pendingRoots = new Set();
    const STREAM_SKIP = "[data-quota-ui-managed], .chat-markdown, .composer-tiptap, [data-timeline-root], [data-thread-terminal-drawer], [data-file-explorer], pre, code";
    let syncI18nObserver = () => {};
    const flush = () => {
      timer = 0;
      if (nativeMatches()) { pendingRoots.clear(); syncI18nObserver(); return; }
      for (const node of pendingRoots) {
        if (node && node.isConnected) applyDomI18n(node);
      }
      pendingRoots.clear();
    };
    const obs = new MutationObserver((records) => {
      if (nativeMatches()) { syncI18nObserver(); return; }
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        const t = rec.target && rec.target.nodeType === 1 ? rec.target : rec.target?.parentElement;
        if (t && t.closest && t.closest(STREAM_SKIP)) continue;
        for (let j = 0; j < rec.addedNodes.length; j += 1) {
          const n = rec.addedNodes[j];
          if (n.nodeType === 1) {
            if (!n.closest || !n.closest(STREAM_SKIP)) pendingRoots.add(n);
          } else if (n.nodeType === 3 && t) {
            pendingRoots.add(t);
          }
        }
      }
      if (pendingRoots.size > 0 && !timer) {
        timer = setTimeout(flush, 120);
      }
    });
    syncI18nObserver = () => {
      if (!document.body) return;
      if (nativeMatches()) {
        if (i18nObserving) {
          obs.disconnect();
          i18nObserving = false;
        }
        pendingRoots.clear();
        if (timer) { clearTimeout(timer); timer = 0; }
      } else {
        applyDomI18n(document.body);
        if (!i18nObserving) {
          obs.observe(document.body, { childList: true, subtree: true });
          i18nObserving = true;
        }
      }
    };
    syncI18nObserver();
    window.setTimeout(syncI18nObserver, 300);
    window.setTimeout(syncI18nObserver, 1200);
    window.addEventListener("t3-quota-ui:change", syncI18nObserver);
    if (document.documentElement) {
      const langObs = new MutationObserver(syncI18nObserver);
      langObs.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    }
    let notifInitRunning = false;
    let notifInitPendingPersist = false;
    let notifInitOptimisticRef = null;
    const tryInitDesktopNotif = async () => {
      if (notifInitRunning) return;
      notifInitRunning = true;
      try {
        if (!window.desktopBridge || typeof window.desktopBridge.showGlassNotification !== "function") return;
        if (window.localStorage.getItem("t3-glass:notif-init:v1")) return;
        const bridge = window.__t3NativeSettingsBridge;
        if (!bridge || typeof bridge.awaitReady !== "function" || typeof bridge.get !== "function" || typeof bridge.update !== "function") return;
        const ready = await bridge.awaitReady().catch(() => false);
        if (!ready) return;
        const cur = bridge.get();
        if (!cur || typeof cur !== "object") return;
        if (notifInitPendingPersist) {
          if (cur !== notifInitOptimisticRef || cur.notificationMode !== "notifications-and-sound") {
            notifInitPendingPersist = false;
            notifInitOptimisticRef = null;
            window.localStorage.setItem("t3-glass:notif-init:v1", "1");
            return;
          }
          const persisted = await bridge.update({ notificationMode: "notifications-and-sound" }, { migration: true }).catch(() => false);
          if (persisted !== true) {
            notifInitOptimisticRef = bridge.get();
            return;
          }
          notifInitPendingPersist = false;
          notifInitOptimisticRef = null;
        } else if (cur.notificationMode === "off") {
          notifInitPendingPersist = true;
          const persisted = await bridge.update({ notificationMode: "notifications-and-sound" }, { migration: true }).catch(() => false);
          if (persisted !== true) {
            notifInitOptimisticRef = bridge.get();
            return;
          }
          notifInitPendingPersist = false;
          notifInitOptimisticRef = null;
        }
        window.localStorage.setItem("t3-glass:notif-init:v1", "1");
      } catch {
      } finally {
        notifInitRunning = false;
      }
    };
    window.setTimeout(tryInitDesktopNotif, 900);
    window.setTimeout(tryInitDesktopNotif, 2600);
    window.setTimeout(tryInitDesktopNotif, 6000);
  }
  if (typeof document !== "undefined" && document.readyState !== "loading" && document.body) {
    bootQuotaUiRuntime();
  } else if (typeof window !== "undefined") {
    window.addEventListener("DOMContentLoaded", bootQuotaUiRuntime, { once: true });
  }
})();`;

  const headBlock = [
    "<!-- T3_QUOTA_UI_START -->",
    '<link rel="stylesheet" id="t3-quota-ui-styles" href="/assets/t3-quota-ui-v9.css" />',
    `<script id="t3-quota-ui-i18n" src="/assets/t3-quota-ui-runtime.js" data-default-lang="${safeDefaultLang}"></script>`,
    "<!-- T3_QUOTA_UI_END -->",
  ].join("\n");

  return { cssText, runtimeJsText, headBlock };
}

function patchUsageFormatBundle(src) {
  if (src.includes("__t3CnyFmt")) return src;
  let out = src;

  const usdFmtMatch = out.match(
    /([A-Za-z0-9_$]+)(?:\?\?)?=new Intl\.NumberFormat\([`"']en-US[`"'],\{style:[`"']currency[`"'],currency:[`"']USD[`"'],minimumFractionDigits:2,maximumFractionDigits:2\}\)/,
  );
  if (!usdFmtMatch) return out;
  const usdFmtVar = usdFmtMatch[1];

  const cnyHelperPreamble = `var __t3CnyFmt=new Intl.NumberFormat("zh-CN",{style:"currency",currency:"CNY",minimumFractionDigits:2,maximumFractionDigits:2});function __t3Zh(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0}function __t3Cny(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isCny():!1}function __t3Rate(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.getRate():7.25}`;

  // 1a. Dynamic USD <-> CNY currency formatter (0.1.9 single-arg direct Intl.NumberFormat)
  const fnRe = new RegExp(
    `function ([A-Za-z0-9_$]+)\\(([A-Za-z0-9_$]+)\\)\\{return ${usdFmtVar.replace(/\$/g, "\\$")}\\.format\\(\\2\\)\\}`,
  );
  if (fnRe.test(out)) {
    out = out.replace(
      fnRe,
      (_, fnName, argName) =>
        `${cnyHelperPreamble}function ${fnName}(${argName}){const __v=Number.isFinite(${argName})?${argName}:0;return __t3Cny()?__t3CnyFmt.format(__v*__t3Rate()):${usdFmtVar}.format(__v)}`,
    );
  } else {
    // 1b. Dynamic USD <-> CNY currency formatter (0.1.11+ locale-aware Map-cached formatter: function c(e,t){return a(r(t),!0).format(e)})
    const v11FnRe =
      /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\(\3\),!0\)\.format\(\2\)\}/;
    if (!v11FnRe.test(out)) return out;
    out = out.replace(
      v11FnRe,
      (_, fnName, argName, locArg, mapFn, normFn) =>
        `${cnyHelperPreamble}function ${fnName}(${argName},${locArg}){const __v=Number.isFinite(${argName})?${argName}:0;return __t3Cny()?__t3CnyFmt.format(__v*__t3Rate()):${mapFn}(${normFn}(${locArg}),!0).format(__v)}`,
    );
    // Sync 0.1.11+ locale normalizer with live [中 / EN] toggle
    out = out.replace(
      /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{return \2===void 0\|\|\2===[`"']en[`"']\?[`"']en-US[`"']:\2\}/,
      (_, normFn, a) =>
        `function ${normFn}(${a}){if(globalThis.__t3QuotaUi)return globalThis.__t3QuotaUi.isZh()?"zh-CN":"en-US";return ${a}===void 0||${a}==="en"?"en-US":${a}}`,
    );
  }

  // 2. Malformed records notice
  out = out.replace(
    /`\$\{([A-Za-z0-9_$]+)\} malformed or inconsistent usage record\(s\) were skipped; usage may be incomplete\.`/g,
    (_, nVar) =>
      `(__t3Zh()?\`已跳过 \${${nVar}} 条格式异常或不完整的用量记录，统计可能不完整。\`: \`\${${nVar}} malformed or inconsistent usage record(s) were skipped; usage may be incomplete.\`)`,
  );

  // 3. Server/client version mismatch notice
  out = out.replace(
    /([A-Za-z0-9_$]+)\.direction===[`"']serverBehind[`"']\?`\$\{([A-Za-z0-9_$]+)\} runs an older server version and is excluded from totals\.`:`This client is older than the server on \$\{\2\}; its usage is excluded from totals\.`/g,
    (_, tVar, eVar) =>
      `(__t3Zh()?(${tVar}.direction==="serverBehind"?\`\${${eVar}} 运行的服务端版本较旧，未计入总计。\`: \`当前客户端版本低于 \${${eVar}} 服务端，其用量未计入总计。\`):(${tVar}.direction==="serverBehind"?\`\${${eVar}} runs an older server version and is excluded from totals.\`: \`This client is older than the server on \${${eVar}}; its usage is excluded from totals.\`))`,
  );

  // 4. Day label (e.g. "Nov 22" <-> "11月22日")
  out = out.replace(
    /`\$\{\[[`"']Jan[`"'],[`"']Feb[`"'],[`"']Mar[`"'],[`"']Apr[`"'],[`"']May[`"'],[`"']Jun[`"'],[`"']Jul[`"'],[`"']Aug[`"'],[`"']Sep[`"'],[`"']Oct[`"'],[`"']Nov[`"'],[`"']Dec[`"']\]\[([A-Za-z0-9_$]+)-1\]\?\?[`"'][`"']\} \$\{([A-Za-z0-9_$]+)\}`/g,
    (_, mVar, dVar) =>
      `(__t3Zh()?\`\${${mVar}}月\${${dVar}}日\`: \`\${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][${mVar}-1]??""} \${${dVar}}\`)`,
  );

  // 5. Relative hour ("today" / "yesterday" <-> "今日" / "昨日")
  out = out.replace(
    /([A-Za-z0-9_$]+)===0\?`\$\{([A-Za-z0-9_$]+)\} today`:\1===1\?`\$\{\2\} yesterday`:/g,
    (_, diffVar, hrVar) =>
      `${diffVar}===0?(__t3Zh()?\`今日 \${${hrVar}}\`:\`\${${hrVar}} today\`):${diffVar}===1?(__t3Zh()?\`昨日 \${${hrVar}}\`:\`\${${hrVar}} yesterday\`):`,
  );
  out = out.replace(
    /([A-Za-z0-9_$]+)===0\?`\$\{([A-Za-z0-9_$]+)\} today`:`\$\{\2\} yesterday`/g,
    (_, diffVar, hrVar) =>
      `${diffVar}===0?(__t3Zh()?\`今日 \${${hrVar}}\`:\`\${${hrVar}} today\`):(__t3Zh()?\`昨日 \${${hrVar}}\`:\`\${${hrVar}} yesterday\`)`,
  );

  // 6. Month-day-hour DateTimeFormat locale
  out = out.replace(
    /([A-Za-z0-9_$]+)\([`"']en-US[`"'],(\{\.\.\.[A-Za-z0-9_$]+===void 0\?\{\}:\{timeZone:[A-Za-z0-9_$]+\},month:[`"']short[`"'],day:[`"']numeric[`"'])/g,
    (_, gFn, rest) => `${gFn}(__t3Zh()?"zh-CN":"en-US",${rest}`,
  );

  return out;
}

function patchUsageShortcutsBundle(src) {
  if (src.includes("__t3ShortcutZh")) return src;
  let out = src;

  const pairs = [
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']Cost[`"']\)?,command:[`"']usage\.cost[`"']/, 'get label(){return __t3ShortcutZh()?"费用":"Cost"},command:"usage.cost"'],
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']Tokens[`"']\)?,command:[`"']usage\.tokens[`"']/, 'get label(){return __t3ShortcutZh()?"Token":"Tokens"},command:"usage.tokens"'],
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']Limits[`"']\)?,command:[`"']usage\.limits[`"']/, 'get label(){return __t3ShortcutZh()?"限额":"Limits"},command:"usage.limits"'],
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']Past 24h[`"']\)?,command:[`"']usage\.period\.day[`"']/, 'get label(){return __t3ShortcutZh()?"24小时":"Past 24h"},command:"usage.period.day"'],
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']7 days[`"']\)?,command:[`"']usage\.period\.week[`"']/, 'get label(){return __t3ShortcutZh()?"7天":"7 days"},command:"usage.period.week"'],
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']30 days[`"']\)?,command:[`"']usage\.period\.month[`"']/, 'get label(){return __t3ShortcutZh()?"30天":"30 days"},command:"usage.period.month"'],
    [/label:(?:[A-Za-z0-9_$]+\()?[`"']90 days[`"']\)?,command:[`"']usage\.period\.quarter[`"']/, 'get label(){return __t3ShortcutZh()?"90天":"90 days"},command:"usage.period.quarter"'],
  ];

  let matched = false;
  for (const [re, rep] of pairs) {
    if (re.test(out)) {
      out = out.replace(re, rep);
      matched = true;
    }
  }
  if (matched) {
    out += `\nfunction __t3ShortcutZh(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0}\n`;
  }
  return out;
}

function patchUsageLimitsShared(src) {
  let out = src;

  // 1. Keep each enabled provider instance distinct (e.g. dual Antigravity / Claude / Codex accounts)
  out = out.replace(
    /[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\(([A-Za-z0-9_$]+)\)\)\?\?(`?\$\{[A-Za-z0-9_$]+\}:\$\{\1\.instanceId\}`?,\{key:`?\$\{[A-Za-z0-9_$]+\}:\$\{\1\.instanceId\}`?)/g,
    "$2",
  );
  out = out.replace(
    /([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\(([A-Za-z0-9_$]+)\)\)\?\?(`instance:\$\{\2\.instanceId\}`)/g,
    "$1=$3",
  );
  // v0.1.16+ extracted provider identity helper & pre-computed account key fallback
  out = out.replace(
    /([A-Za-z0-9_$]+=\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>)\2\([A-Za-z0-9_$]+\(\4\)\)\?\?(`\$\{\3\}:\$\{\4\.instanceId\}`)/g,
    "$1$5",
  );
  out = out.replace(
    /(let [A-Za-z0-9_$]+=\{provider:([A-Za-z0-9_$]+),limits:\2\.usageLimits\},([A-Za-z0-9_$]+)=)[A-Za-z0-9_$]+\?\?(`instance:\$\{\2\.instanceId\}`)/g,
    "$1$4",
  );

  // 2. Emit side-by-side per-account pools when a provider has multiple accounts (Account 1 Left, Account 2 Right)
  if (!out.includes("splitAccount:")) {
    out = out.replace(
      /return\[\.\.\.([A-Za-z0-9_$]+)\]\.map\(\(\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\]\)(\s*=>\s*\{[\s\S]*?)return\{driver:\2,accounts:([A-Za-z0-9_$]+),windows:([A-Za-z0-9_$]+)\(\5,([A-Za-z0-9_$]+)\)\}\}\)/,
      (_, mapVar, drvVar, listVar, bodyPrefix, accsVar, zFn, nowArg) =>
        `return[...${mapVar}].flatMap(([${drvVar},${listVar}])${bodyPrefix}const __ordered=[...${accsVar}].sort((x,y)=>{const xp=x.key.endsWith(":"+${drvVar})&&!x.displayName?0:1,yp=y.key.endsWith(":"+${drvVar})&&!y.displayName?0:1;return xp-yp||(x.displayName??x.key).localeCompare(y.displayName??y.key,void 0,{numeric:!0})});if(__ordered.length>1)return __ordered.map((__acc,__idx)=>({poolKey:\`\${${drvVar}}:\${__acc.key}\`,driver:${drvVar},splitAccount:__acc,splitIndex:__idx+1,splitTotal:__ordered.length,accounts:[__acc],windows:${zFn}([__acc],${nowArg})}));return[{poolKey:${drvVar},driver:${drvVar},accounts:__ordered,windows:${zFn}(__ordered,${nowArg})}]})`,
    );
  }

  if (out.includes("__t3LimSharedZh")) return out;

  // 3. Localize Cursor pool metadata, reset timers, and limit notices dynamically
  out = out.replace(
    /\{id:[`"']totalPercentUsed[`"'],label:[`"']Overall[`"'],description:[`"']All usage on your plan this billing cycle\.[`"']\}/,
    '{id:"totalPercentUsed",get label(){return __t3LimSharedZh()?"总配额":"Overall"},get description(){return __t3LimSharedZh()?"当前计费周期内套餐的总可用额度。":"All usage on your plan this billing cycle."}}',
  );
  out = out.replace(
    /\{id:[`"']autoPercentUsed[`"'],label:[`"']Cursor Models[`"'],description:[`"']Grok, Composer, and Auto use this allowance\.[`"']\}/,
    '{id:"autoPercentUsed",get label(){return __t3LimSharedZh()?"Cursor 模型":"Cursor Models"},get description(){return __t3LimSharedZh()?"Grok、Composer 与 Auto 模式共用此额度池。":"Grok, Composer, and Auto use this allowance."}}',
  );
  out = out.replace(
    /\{id:[`"']apiPercentUsed[`"'],label:[`"']Other Models[`"'],description:[`"']Usage allowance for third-party models such as Claude, GPT, and Gemini\.[`"']\}/,
    '{id:"apiPercentUsed",get label(){return __t3LimSharedZh()?"第三方模型":"Other Models"},get description(){return __t3LimSharedZh()?"Claude、GPT、Gemini 等第三方模型的可用额度。":"Usage allowance for third-party models such as Claude, GPT, and Gemini."}}',
  );

  // Duration formatter: 3d 5h / 2h 15m / 45m <-> 3天5小时 / 2小时15分 / 45分
  out = out.replace(
    /([A-Za-z0-9_$]+)>0\?`\$\{\1\}d \$\{([A-Za-z0-9_$]+)\}h`:\2>0\?`\$\{\2\}h \$\{([A-Za-z0-9_$]+)\}m`:`\$\{\3\}m`/g,
    (_, dVar, hVar, mVar) =>
      `(__t3LimSharedZh()?(${dVar}>0?\`\${${dVar}}天\${${hVar}}小时\`:${hVar}>0?\`\${${hVar}}小时\${${mVar}}分\`:\`\${${mVar}}分\`):(${dVar}>0?\`\${${dVar}}d \${${hVar}}h\`:${hVar}>0?\`\${${hVar}}h \${${mVar}}m\`:\`\${${mVar}}m\`))`,
  );

  // Reset countdown string: resets now / Resets momentarily / resets in X
  out = out.replace(
    /([A-Za-z0-9_$]+)<=([A-Za-z0-9_$]+)\?[`"']resets now[`"']:\1-\2<([A-Za-z0-9_$]+)\?[`"']Resets momentarily[`"']:`resets in \$\{([A-Za-z0-9_$]+)\(\1-\2\)\}`/g,
    (_, endVar, nowVar, minVar, fmtFn) =>
      `(${endVar}<=${nowVar}?(__t3LimSharedZh()?"即将重置":"resets now"):${endVar}-${nowVar}<${minVar}?(__t3LimSharedZh()?"片刻后重置":"Resets momentarily"):(__t3LimSharedZh()?\`\${${fmtFn}(${endVar}-${nowVar})}后重置\`:\`resets in \${${fmtFn}(${endVar}-${nowVar})}\`))`,
  );

  // Limit error / fallback strings
  out = out.replace(
    /([`"'])This account has no subscription limits\.\1/g,
    '(__t3LimSharedZh()?"该账号无订阅配额限制。":"This account has no subscription limits.")',
  );
  out = out.replace(
    /([`"'])Could not read limits\.\1/g,
    '(__t3LimSharedZh()?"无法读取配额限制。":"Could not read limits.")',
  );
  out = out.replace(
    /([`"'])No limits reported\.\1/g,
    '(__t3LimSharedZh()?"未上报配额数据。":"No limits reported.")',
  );
  out = out.replace(
    /:[`"']No reset credits banked[`"']/g,
    ':(__t3LimSharedZh()?"暂无可用重置券":"No reset credits banked")',
  );
  out = out.replace(
    /actionLabel:[`"']Use reset[`"']/g,
    'actionLabel:(__t3LimSharedZh()?"使用重置券":"Use reset")',
  );
  out = out.replace(
    /actionLabel:[`"']Use[`"']/g,
    'actionLabel:(__t3LimSharedZh()?"使用":"Use")',
  );

  out += `\nfunction __t3LimSharedZh(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0}\n`;
  return out;
}

function patchUsageLimitsView(src) {
  let out = src;

  // 1. Scale PoolWindowCard headline percentage from text-3xl to text-xl
  out = out.replace(
    /([`"'])text-3xl font-semibold text-foreground tabular-nums\1/g,
    (_, q) => `${q}text-xl font-semibold text-foreground tabular-nums${q}`,
  );

  // 2. Compact PoolWindowCard padding & grid columns
  out = out.replace(
    /([`"'])(?:t3-quota-card\s+)?grid items-center gap-x-(?:6|3) gap-y-(?:3|1\.5) rounded-lg border border-border\/60 (?:p-4 md:grid-cols-\[11rem_minmax\(0,1fr\)\]|px-3 py-2 grid-cols-\[8\.5rem_minmax\(0,1fr\)\])\1/g,
    (_, q) =>
      `${q}t3-quota-card grid items-center gap-x-3 gap-y-1.5 rounded-lg border border-border/60 px-3 py-2 grid-cols-[8.5rem_minmax(0,1fr)]${q}`,
  );

  // 3. Upgrade PoolSection (Ee / ze) & PooledLimits (De / Be) for:
  //    - Side-by-side per-account columns (Left: Antigravity 1, Right: Antigravity 2)
  //    - Dense side-by-side single-card providers (Left: Cursor, Right: Grok)
  if (!out.includes("t3-quota-col-1")) {
    // 3a. 0.1.9 React Compiler grouped PoolSection (Ee)
    out = out.replace(
      /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\(0,([A-Za-z0-9_$]+)\.c\)\(\d+\),\{pool:([A-Za-z0-9_$]+),now:([A-Za-z0-9_$]+)\}=\2,([A-Za-z0-9_$]+);\3\[0\]===\5\.driver\?\7=\3\[1\]:\(\7=([A-Za-z0-9_$]+)\(\5\.driver\),\3\[0\]=\5\.driver,\3\[1\]=\7\);let ([A-Za-z0-9_$]+)=\7,([A-Za-z0-9_$]+);\3\[2\]===\5\.driver\?\10=\3\[3\]:\(\10=([A-Za-z0-9_$]+)\.get\(\5\.driver\)\?\.label\?\?String\(\5\.driver\),\3\[2\]=\5\.driver,\3\[3\]=\10\);let ([A-Za-z0-9_$]+)=\10,([A-Za-z0-9_$]+);if\(\3\[4\]!==\9\|\|\3\[5\]!==\12\|\|\3\[6\]!==\6\|\|\3\[7\]!==\5\)\{let ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\5\),([A-Za-z0-9_$]+);\3\[9\]!==\12\|\|\3\[10\]!==\5\.driver\?\(\16=\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{driverKind:\5\.driver,displayName:\12,indicatorBackground:[`"']var\(--background\)[`"'],className:[`"']size-5[`"'],iconClassName:[`"']size-4 text-foreground\/80[`"']\}\),([\s\S]*?),\13=\(0,\17\.jsxs\)\([`"']section[`"'],\{className:[`"'][^`"']*[`"'],children:\[([A-Za-z0-9_$]+),(?:\(0,\17\.jsx\)\([`"']div[`"'],\{className:[`"'][^`"']*[`"'],children:)?([^\]]+?)(?:\}\))?\]\}\)/,
      (
        _,
        eeFn,
        eArg,
        tMemo,
        uNs,
        nPool,
        rNow,
        iVar,
        feFn,
        aColor,
        oVar,
        hMap,
        sLbl,
        cOut,
        eWins,
        zFn,
        iconEl,
        jsxNs,
        hIconComp,
        midBlock,
        h2El,
        cardsMapExpr,
      ) =>
        `function ${eeFn}(${eArg}){let ${tMemo}=(0,${uNs}.c)(19),{pool:${nPool},now:${rNow}}=${eArg},${iVar};${tMemo}[0]===${nPool}?${iVar}=${tMemo}[1]:(${iVar}=${nPool}.splitAccount?.accentColor||${feFn}(${nPool}.driver),${tMemo}[0]=${nPool},${tMemo}[1]=${iVar});let ${aColor}=${iVar},${oVar};${tMemo}[2]===${nPool}?${oVar}=${tMemo}[3]:(${oVar}=(()=>{const __b=${hMap}.get(${nPool}.driver)?.label??String(${nPool}.driver);return ${nPool}.splitAccount?(${nPool}.splitAccount.displayName||(${nPool}.splitTotal>1?\`\${__b} \${${nPool}.splitIndex}\`:__b)):__b})(),${tMemo}[2]=${nPool},${tMemo}[3]=${oVar});let ${sLbl}=${oVar},${cOut};if(${tMemo}[4]!==${aColor}||${tMemo}[5]!==${sLbl}||${tMemo}[6]!==${rNow}||${tMemo}[7]!==${nPool}){let ${eWins}=${zFn}(${nPool}),${iconEl};const __col1=Boolean(${nPool}.splitAccount)||${eWins}.length<=1;${tMemo}[9]!==${sLbl}||${tMemo}[10]!==${nPool}?(${iconEl}=(0,${jsxNs}.jsx)(${hIconComp},{driverKind:${nPool}.driver,displayName:${sLbl},accentColor:${nPool}.splitAccount?.accentColor,showBadge:Boolean(${nPool}.splitAccount?.accentColor),indicatorBackground:"var(--background)",className:"size-5",iconClassName:"size-4 text-foreground/80"}),${midBlock},${cOut}=(0,${jsxNs}.jsxs)("section",{className:__col1?"t3-quota-section t3-quota-col-1 flex flex-col gap-1.5":"t3-quota-section t3-quota-col-2 flex flex-col gap-1.5",children:[${h2El},(0,${jsxNs}.jsx)("div",{className:__col1?"t3-quota-grid-1 grid grid-cols-1 gap-2":"t3-quota-grid grid grid-cols-1 gap-2 md:grid-cols-2",children:${cardsMapExpr}})]})`,
    );

    // 3b. 0.1.11+ & 0.1.16+ flattened React Compiler PoolSection (ze / Ot) with optional links prop
    if (!out.includes("t3-quota-col-1")) {
      out = out.replace(
        /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\(0,([A-Za-z0-9_$]+)\.c\)\((\d+)\),\{pool:([A-Za-z0-9_$]+),now:([A-Za-z0-9_$]+)(,links:[A-Za-z0-9_$]+)?\}=\2,([A-Za-z0-9_$]+);\3\[0\]===\6\.driver\?\9=\3\[1\]:\(\9=([A-Za-z0-9_$]+)\(\6\.driver\),\3\[0\]=\6\.driver,\3\[1\]=\9\);let ([A-Za-z0-9_$]+)=\9,([A-Za-z0-9_$]+);\3\[2\]===\6\.driver\?\12=\3\[3\]:\(\12=([A-Za-z0-9_$]+)\.get\(\6\.driver\)\?\.label\?\?String\(\6\.driver\),\3\[2\]=\6\.driver,\3\[3\]=\12\);let ([A-Za-z0-9_$]+)=\12,([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\6\),([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\),([A-Za-z0-9_$]+);\3\[4\]!==\14\|\|\3\[5\]!==\6\.driver\?\(\19=\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{driverKind:\6\.driver,displayName:\14,indicatorBackground:[`"']var\(--background\)[`"'],className:[`"']size-5[`"'],iconClassName:[`"']size-4 text-foreground\/80[`"']\}\),\3\[4\]=\14,\3\[5\]=\6\.driver,\3\[6\]=\19\):\19=\3\[6\];([\s\S]{0,900}?)return \3\[(\d+)\]!==([A-Za-z0-9_$]+)\|\|\3\[(\d+)\]!==([A-Za-z0-9_$]+)\?\(([A-Za-z0-9_$]+)=\(0,\20\.jsxs\)\([`"']section[`"'],\{className:[`"']flex flex-col gap-3[`"'],children:\[\24,\26\]\}\),\3\[\23\]=\24,\3\[\25\]=\26,\3\[(\d+)\]=\27\):\27=\3\[\28\],\27\}/,
        (
          _,
          fn,
          eArg,
          tM,
          cNs,
          slotCountStr,
          nPool,
          rNow,
          linksRest,
          iVar,
          colorFn,
          aCol,
          oVar,
          provMap,
          sLbl,
          lWins,
          zFn,
          uGt,
          gtFn,
          fIcon,
          jsxNs,
          iconComp,
          midBody,
          s1,
          h2El,
          s2,
          cardsEl,
          gOut,
          s3,
        ) => {
          const baseSlots = Number(slotCountStr) || 22;
          const colSlot = baseSlots;
          const totalSlots = baseSlots + 1;
          return `function ${fn}(${eArg}){let ${tM}=(0,${cNs}.c)(${totalSlots}),{pool:${nPool},now:${rNow}${linksRest || ""}}=${eArg},${iVar};${tM}[0]===${nPool}?${iVar}=${tM}[1]:(${iVar}=${nPool}.splitAccount?.accentColor||${colorFn}(${nPool}.driver),${tM}[0]=${nPool},${tM}[1]=${iVar});let ${aCol}=${iVar},${oVar};${tM}[2]===${nPool}?${oVar}=${tM}[3]:(${oVar}=(()=>{const __b=${provMap}.get(${nPool}.driver)?.label??String(${nPool}.driver);return ${nPool}.splitAccount?(${nPool}.splitAccount.displayName||(${nPool}.splitTotal>1?\`\${__b} \${${nPool}.splitIndex}\`:__b)):__b})(),${tM}[2]=${nPool},${tM}[3]=${oVar});let ${sLbl}=${oVar},${lWins}=${zFn}(${nPool}),${uGt}=${gtFn}(),${fIcon};const __col1=Boolean(${nPool}.splitAccount)||${lWins}.length<=1;${tM}[4]!==${sLbl}||${tM}[5]!==${nPool}?(${fIcon}=(0,${jsxNs}.jsx)(${iconComp},{driverKind:${nPool}.driver,displayName:${sLbl},accentColor:${nPool}.splitAccount?.accentColor,showBadge:Boolean(${nPool}.splitAccount?.accentColor),indicatorBackground:"var(--background)",className:"size-5",iconClassName:"size-4 text-foreground/80"}),${tM}[4]=${sLbl},${tM}[5]=${nPool},${tM}[6]=${fIcon}):${fIcon}=${tM}[6];${midBody}return ${tM}[${s1}]!==${h2El}||${tM}[${s2}]!==${cardsEl}||${tM}[${colSlot}]!==__col1?(${gOut}=(0,${jsxNs}.jsxs)("section",{className:__col1?"t3-quota-section t3-quota-col-1 flex flex-col gap-1.5":"t3-quota-section t3-quota-col-2 flex flex-col gap-1.5",children:[${h2El},(0,${jsxNs}.jsx)("div",{className:__col1?"t3-quota-grid-1 grid grid-cols-1 gap-2":"t3-quota-grid grid grid-cols-1 gap-2 md:grid-cols-2",children:${cardsEl}})]}),${tM}[${s1}]=${h2El},${tM}[${s2}]=${cardsEl},${tM}[${colSlot}]=__col1,${tM}[${s3}]=${gOut}):${gOut}=${tM}[${s3}],${gOut}}`;
        },
      );
    }

    // Key pool fragments by poolKey ?? driver in De / Be / At (supports optional v0.1.16 links prop)
    out = out.replace(
      /children:\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{pool:([A-Za-z0-9_$]+),now:([A-Za-z0-9_$]+)(,[^}]+)?\}\)\},\3\.driver\)/g,
      (_, jNs, comp, poolV, nowV, extra) =>
        `children:(0,${jNs}.jsx)(${comp},{pool:${poolV},now:${nowV}${extra || ""}})},${poolV}.poolKey??${poolV}.driver)`,
    );
  }

  // 4. Outer container class .t3-quota-sections
  out = out.replace(
    /([`"'])(?:t3-quota-sections\s+)?flex flex-col gap-(?:8|3\.5)\1/g,
    (_, q) => `${q}t3-quota-sections flex flex-col gap-3.5${q}`,
  );

  // 4b. v1.2.1 Full-width Burn-rate Forecast footer row inside each PoolWindowCard (we)
  //     Also auto-heals v1.2.0's cramped left-column placement if upgrading in-place.
  if (out.includes("children:[l,m,h,(0,") && out.includes("__T3BurnBadge")) {
    out = out.replace(
      /\(0,([A-Za-z0-9_$]+)\.jsxs\)\("div",\{className:"flex flex-col gap-1",children:\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),\(0,\1\.jsx\)\(__T3BurnBadge,\{pool:([A-Za-z0-9_$]+),now:([A-Za-z0-9_$]+)\}\)\]\}\)/,
      `(0,$1.jsxs)("div",{className:"flex flex-col gap-1",children:[$2,$3,$4]})`,
    );
  }
  {
    const reactMatch = out.match(/\(\s*0\s*,\s*([A-Za-z0-9_$]+)\.useState\s*\)/);
    const jsxAnyMatch = out.match(/\(0,([A-Za-z0-9_$]+)\.jsxs?\)\(/);
    if (reactMatch && jsxAnyMatch) {
      const reactNs = reactMatch[1];
      const jsxNs = jsxAnyMatch[1];
      const burnComp = `function __T3BurnBadge({pool,now}){const[,setTick]=(0,${reactNs}.useState)(0);(0,${reactNs}.useEffect)(()=>{if(!globalThis.__t3QuotaUi?.subscribe)return;return globalThis.__t3QuotaUi.subscribe(()=>setTick(x=>x+1))},[]);const fc=globalThis.__t3QuotaUi?.computeBurnForecast?.(pool,now);if(!fc||!fc.text)return null;return(0,${jsxNs}.jsx)("div",{className:"t3-burn-row",children:(0,${jsxNs}.jsxs)("span",{className:"t3-burn-badge t3-burn-"+fc.tone,title:fc.title||fc.text,children:[(0,${jsxNs}.jsx)("span",{className:"t3-burn-dot","aria-hidden":!0}),(0,${jsxNs}.jsx)("span",{children:fc.text})]})})}`;
      if (!out.includes("t3-burn-row")) {
        const cardMatch = out.match(
          /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\(0,([A-Za-z0-9_$]+)\.c\)\(\d+\),\{pool:([A-Za-z0-9_$]+),color:([A-Za-z0-9_$]+),now:([A-Za-z0-9_$]+),label:([A-Za-z0-9_$]+),description:([A-Za-z0-9_$]+)\}=\2([\s\S]{0,2400}?)\(0,([A-Za-z0-9_$]+)\.jsxs\)\([`"']div[`"'],\{className:[`"']t3-quota-card[^`"']*[`"'],children:\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\]\}\)/,
        );
        if (cardMatch) {
          const cardJsxNs = cardMatch[11];
          const poolV = cardMatch[5];
          const nowV = cardMatch[7];
          const patchedCard = cardMatch[0].replace(
            `children:[${cardMatch[12]},${cardMatch[13]},${cardMatch[14]}]`,
            () => `children:[${cardMatch[12]},${cardMatch[13]},${cardMatch[14]},(0,${cardJsxNs}.jsx)(__T3BurnBadge,{pool:${poolV},now:${nowV}})]`,
          );
          out = out.replace(cardMatch[0], () => patchedCard);
          out += `\n${burnComp}\n`;
        }
      } else if (out.includes("function __T3BurnBadge(")) {
        out = out.replace(/function __T3BurnBadge\([\s\S]*?\}\n/, () => `${burnComp}\n`);
      }
    }
  }

  if (out.includes("__t3LimViewZh")) return out;

  // 5. Full Limits tab localization (dynamic zh/en + CNY/USD $0 cap)
  out = out.replace(
    /className:[`"']text-sm font-medium text-foreground[`"'],children:([A-Za-z0-9_$]+\?\?[A-Za-z0-9_$]+\.label)/g,
    'className:"text-sm font-medium text-foreground",children:__t3WinLbl($1)',
  );
  out = out.replace(
    /className:[`"']truncate text-muted-foreground[`"'],children:([A-Za-z0-9_$]+\.label)/g,
    'className:"truncate text-muted-foreground",children:__t3WinLbl($1)',
  );
  out = out.replace(
    /\(([`"'])span\1,\{children:\1left\1\}\)/g,
    '("span",{children:__t3LimViewZh()?"剩余":"left"})',
  );
  out = out.replace(
    /([A-Za-z0-9_$]+)\?\.replace\([`"']resets in [`"'],[`"']↻ [`"']\)/g,
    '(__t3LimViewZh()?($1?.replace(/^(.+)后重置$/,"↻ $$1")):($1?.replace("resets in ","↻ ")))',
  );
  out = out.replace(
    /([`"'])\$0 cap\1/g,
    '(__t3LimViewZh()?(__t3LimViewCny()?"¥0 限额":"$0 限额"):"$0 cap")',
  );
  out = out.replace(
    /label:[`"']Plan[`"'],children:([A-Za-z0-9_$]+\.plan)/g,
    'label:__t3LimViewZh()?"套餐":"Plan",children:$1',
  );
  out = out.replace(
    /([A-Za-z0-9_$]+\.environments\.length)>0\?[`"']Signed in[`"']:[`"']Via[`"']/g,
    '$1>0?(__t3LimViewZh()?"登录环境":"Signed in"):(__t3LimViewZh()?"来源":"Via")',
  );
  out = out.replace(
    /label:[`"']Left[`"'],children:\[([A-Za-z0-9_$]+),[`"']%[`"']\]/g,
    'label:__t3LimViewZh()?"剩余额度":"Left",children:[$1,"%"]',
  );
  out = out.replace(
    /label:[`"']Resets[`"'],children:\[/g,
    'label:__t3LimViewZh()?"重置时间":"Resets",children:[',
  );
  out = out.replace(
    /label:[`"']Even pace[`"'],children:\[([A-Za-z0-9_$]+),[`"']% left by now[`"']\]/g,
    'label:__t3LimViewZh()?"均衡水位":"Even pace",children:__t3LimViewZh()?["匀速应剩 ",$1,"%"]:[$1,"% left by now"]',
  );
  out = out.replace(
    /label:[`"']Restores[`"'],children:\[[`"']\+[`"'],([A-Za-z0-9_$]+\.restoresPercent),[`"']% of pool[`"']\]/g,
    'label:__t3LimViewZh()?"重置恢复":"Restores",children:__t3LimViewZh()?["恢复总池 +",$1,"%"]:["+",$1,"% of pool"]',
  );
  out = out.replace(
    /ariaLabel:[`"']Toggle account email visibility[`"'],revealTooltip:[`"']Click to reveal email[`"'],hideTooltip:[`"']Click to hide email[`"']/g,
    'ariaLabel:__t3LimViewZh()?"切换账号邮箱显示":"Toggle account email visibility",revealTooltip:__t3LimViewZh()?"点击显示邮箱":"Click to reveal email",hideTooltip:__t3LimViewZh()?"点击隐藏邮箱":"Click to hide email"',
  );
  out = out.replace(
    /label:[`"']Ahead of pace: spending faster than the window elapses[`"']/g,
    'get label(){return __t3LimViewZh()?"消耗偏快：当前消耗速度高于时间窗口流逝速度":"Ahead of pace: spending faster than the window elapses"}',
  );
  out = out.replace(
    /label:[`"']On pace with the window[`"']/g,
    'get label(){return __t3LimViewZh()?"进度均衡：消耗速度与时间窗口基本同步":"On pace with the window"}',
  );
  out = out.replace(
    /label:[`"']Under pace: headroom left for the rest of the window[`"']/g,
    'get label(){return __t3LimViewZh()?"余量充裕：消耗速度低于时间流逝，剩余额度充足":"Under pace: headroom left for the rest of the window"}',
  );
  out = out.replace(
    /children:\[([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\)),[`"']% left[`"']\]/g,
    'children:__t3LimViewZh()?["剩余 ",$1,"%"]:[$1,"% left"]',
  );
  out = out.replace(
    /children:\[([A-Za-z0-9_$]+),[`"']% left[`"'],([A-Za-z0-9_$]+)\]/g,
    'children:__t3LimViewZh()?["剩余 ",$1,"%",$2]:[$1,"% left",$2]',
  );
  out = out.replace(
    /` · \$\{([A-Za-z0-9_$]+)\}% of the window left`/g,
    '(__t3LimViewZh()?` · 窗口剩余 ${$1}%`:` · ${$1}% of the window left`)',
  );
  out = out.replace(
    /([`"'])The line is where even spending would be\.\1/g,
    '(__t3LimViewZh()?"竖线代表按时间匀速消耗的参考水位。":"The line is where even spending would be.")',
  );
  out = out.replace(
    /children:\[[`"']Resets [`"'],/g,
    'children:[__t3LimViewZh()?"重置于 ":"Resets ",',
  );
  out = out.replace(
    /([`"'])No provider on the selected environments reports subscription limits\.\1/g,
    '(__t3LimViewZh()?"当前所选环境中暂无上报订阅配额的模型厂商。":"No provider on the selected environments reports subscription limits.")',
  );
  out = out.replace(
    /([`"'])View usage in ChatGPT with your connected account\.\1/g,
    '(__t3LimViewZh()?"使用已关联账号前往 ChatGPT 查看用量详情。":"View usage in ChatGPT with your connected account.")',
  );
  out = out.replace(
    /children:\[[`"']Manage usage[`"'],/g,
    'children:[__t3LimViewZh()?"管理用量":"Manage usage",',
  );
  out = out.replace(
    /\?[`"']Using…[`"']:/g,
    '?(__t3LimViewZh()?"使用中…":"Using…"):',
  );
  out = out.replace(
    /\?[`"']Using reset credit…[`"']:/g,
    '?(__t3LimViewZh()?"正在使用重置券…":"Using reset credit…"):',
  );
  out = out.replace(
    /children:[`"']Use a reset credit\?[`"']/g,
    'children:__t3LimViewZh()?"确认使用重置券？":"Use a reset credit?"',
  );
  out = out.replace(
    /children:[`"']Cancel[`"']/g,
    'children:__t3LimViewZh()?"取消":"Cancel"',
  );
  out = out.replace(
    /children:[`"']Use credit[`"']/g,
    'children:__t3LimViewZh()?"确认使用":"Use credit"',
  );

  out += `\nfunction __t3LimViewZh(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0}function __t3LimViewCny(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isCny():!1}function __t3WinLbl(e){return globalThis.__t3QuotaUi?.translateWindowLabel?globalThis.__t3QuotaUi.translateWindowLabel(e):e}\n`;
  return out;
}

function patchChatUsageBundle(src) {
  const buildCacheBtnExpr = (jNs) =>
    `(0,${jNs}.jsxs)("button",{type:"button",className:"t3-pin-bar-btn",title:isZh?"预览并清理 macOS 磁盘缓存":"Preview & clean macOS disk cache",onClick:()=>globalThis.__t3QuotaUi?.openCacheCleaner?.(),children:[(0,${jNs}.jsxs)("svg",{width:12.5,height:12.5,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:"1.85",strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,className:"shrink-0",children:[(0,${jNs}.jsx)("path",{d:"M3 6h18"}),(0,${jNs}.jsx)("path",{d:"M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"}),(0,${jNs}.jsx)("path",{d:"M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"})]}),(0,${jNs}.jsx)("span",{children:isZh?"缓存":"Cache"})]})`;
  // Auto-heal already-patched _chat.usage bundle (add macOS Cache Cleaner button or upgrade legacy emoji to monochrome linear SVG)
  if (src.includes("__T3UsageRootWrapper")) {
    if (!src.includes("openCacheCleaner")) {
      return src.replace(
        /return \(0,([A-Za-z0-9_$]+)\.jsxs\)\(\1\.Fragment,\{children:\[([\s\S]+?),__langSeg\]\}\);/,
        (_, jNs, inner) => `const __cacheBtn=${buildCacheBtnExpr(jNs)};return (0,${jNs}.jsxs)(${jNs}.Fragment,{children:[${inner},__langSeg,__cacheBtn]});`,
      );
    }
    if (src.includes("🧹")) {
      return src.replace(
        /const __cacheBtn=\(0,([A-Za-z0-9_$]+)\.jsx\)\("button",\{[\s\S]*?openCacheCleaner\?\.\(\),[\s\S]*?\}\);/,
        (_, jNs) => `const __cacheBtn=${buildCacheBtnExpr(jNs)};`,
      );
    }
    return src;
  }
  let out = src;

  const reactNsMatch = out.match(/\(\s*0\s*,\s*([A-Za-z0-9_$]+)\.useState\s*\)\([`"']model[`"']\)/);
  const segMatchLegacy = out.match(
    /\.map\([A-Za-z0-9_$]+=>\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{value:[A-Za-z0-9_$]+\.value,title:[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\),children:[A-Za-z0-9_$]+\.label\}[\s\S]{0,160}?\(0,\1\.jsx\)\(([A-Za-z0-9_$]+),\{"aria-label":[`"']Usage metric[`"']/,
  );
  const segMatchV11 = !segMatchLegacy
    ? out.match(
        /\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{"aria-label":[A-Za-z0-9_$]+\((?:\{\$_hash:[`"'][^`"']+[`"'],\$_tree:)?[`"']Usage period[`"']\}?\),variant:[`"']segmented[`"'],[\s\S]{0,240}?\(0,\1\.jsx\)\(([A-Za-z0-9_$]+),\{value:String\([A-Za-z0-9_$]+\.days\),title:[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\),children:[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\.label\)\}/,
      )
    : null;
  const fmtUsdMatchV11 = out.match(
    /Cost by speed[`"']\}?\)[\s\S]{0,180}?format:[A-Za-z0-9_$]+=>([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+,[A-Za-z0-9_$]+\)/,
  );
  const fmtUsdMatchLegacy = !fmtUsdMatchV11
    ? out.match(
        /import\{[^}]*\bd as ([A-Za-z0-9_$]+)[^}]*\}from[`"']\.\/usageFormat-[^`"']+[`"']/,
      )
    : null;
  const tooltipMatch = out.match(
    /\(0,[A-Za-z0-9_$]+\.jsxs\)\(([A-Za-z0-9_$]+),\{children:\[\(0,[A-Za-z0-9_$]+\.jsx\)\(([A-Za-z0-9_$]+),\{render:\(0,[A-Za-z0-9_$]+\.jsx\)\([`"']div[`"'],\{className:[`"']h-full min-w-1[\s\S]{0,220}?\(0,[A-Za-z0-9_$]+\.jsxs\)\(([A-Za-z0-9_$]+),\{/,
  );

  if (!reactNsMatch || (!segMatchLegacy && !segMatchV11) || (!fmtUsdMatchV11 && !fmtUsdMatchLegacy)) {
    return out;
  }

  const reactNs = reactNsMatch[1];
  const jsxNs = segMatchLegacy ? segMatchLegacy[1] : segMatchV11[1];
  const toggleItemIdent = segMatchLegacy ? segMatchLegacy[2] : segMatchV11[3];
  const toggleGroupIdent = segMatchLegacy ? segMatchLegacy[3] : segMatchV11[2];
  const fmtUsdIdent = fmtUsdMatchV11 ? fmtUsdMatchV11[1] : fmtUsdMatchLegacy[1];
  const tooltipRootIdent = tooltipMatch ? tooltipMatch[1] : null;
  const tooltipTriggerIdent = tooltipMatch ? tooltipMatch[2] : null;
  const tooltipPopupIdent = tooltipMatch ? tooltipMatch[3] : null;

  // 1. Preserve selectedEnvironmentIds & breakdown mode ("model" | "time") across instant currency/lang re-keying
  out = out.replace(
    new RegExp(
      `\\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\\]=\\(0,${reactNs.replace(/\$/g, "\\$")}\\.useState\\)\\(null\\),([A-Za-z0-9_$]+);([A-Za-z0-9_$]+\\[\\d+\\]===[A-Za-z0-9_$]+\\.hiddenProviders)`,
    ),
    (_, cVar, wVar, tVar, rest) => `[${cVar},${wVar}]=__t3UseSavedEnvIds(),${tVar};${rest}`,
  );
  out = out.replace(
    new RegExp(
      `\\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\\]=\\(0,${reactNs.replace(/\$/g, "\\$")}\\.useState\\)\\([\`"']model[\`"']\\)`,
    ),
    (_, hVar, gVar) => `[${hVar},${gVar}]=__t3UseSavedBreakdown()`,
  );

  // 2. Inject Currency (¥ CNY | $ USD), Language (中 | EN) & Cache Cleaner into wide & compact toolbars
  out = out.replace(
    /className:[`"']ms-auto hidden shrink-0 items-center justify-end gap-2 @4xl\/usage-header:flex[`"'],children:\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\]/,
    (_, periodEl, metricEl, refreshEl) =>
      `className:"ms-auto hidden shrink-0 items-center justify-end gap-2 @4xl/usage-header:flex",children:[${periodEl},${metricEl},__t3RenderToolbarToggles(!1),${refreshEl}]`,
  );
  if (/className:[`"']ms-auto flex shrink-0 items-center justify-end gap-1 @4xl\/usage-header:hidden[`"'],children:\[/.test(out)) {
    out = out.replace(
      /className:[`"']ms-auto flex shrink-0 items-center justify-end gap-1 @4xl\/usage-header:hidden[`"'],children:\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\]/,
      (_, periodEl, metricEl, refreshEl) =>
        `className:"ms-auto flex shrink-0 items-center justify-end gap-1 @4xl/usage-header:hidden",children:[${periodEl},${metricEl},__t3RenderToolbarToggles(!0),${refreshEl}]`,
    );
  } else {
    const compactClsMatch = out.match(
      /([A-Za-z0-9_$]+)=[`"']ms-auto flex shrink-0 items-center justify-end gap-1 @4xl\/usage-header:hidden[`"']/,
    );
    if (compactClsMatch) {
      const clsVar = compactClsMatch[1];
      out = out.replace(
        new RegExp(
          `className:${clsVar.replace(/\$/g, "\\$")},children:\\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\\]`,
        ),
        (_, periodEl, metricEl, refreshEl) =>
          `className:${clsVar},children:[${periodEl},${metricEl},__t3RenderToolbarToggles(!0),${refreshEl}]`,
      );
    }
  }

  // 3. Chart Y-axis clean RMB tick scaling (v0.1.13–0.1.15 2-arg & v0.1.16+ 3-arg minStep)
  out = out.replace(
    /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\2\.reduce\(\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>\6\.bands\.reduce\(\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>Math\.max\(\7,\8\.value\),\5\),0\);return \4===0&&\3\.size>0\?\{max:([A-Za-z0-9_$]+),ticks:([A-Za-z0-9_$]+),labeled:!1\}:\{\.\.\.([A-Za-z0-9_$]+)\(\4,\9\),labeled:!0\}\}/,
    (_, fnName, colsArg, loadArg, maxVar, a1, b1, a2, b2, wnIdent, pnIdent, nnIdent) =>
      `function ${fnName}(${colsArg},${loadArg},__metric){let ${maxVar}=${colsArg}.reduce((${a1},${b1})=>${b1}.bands.reduce((${a2},${b2})=>Math.max(${a2},${b2}.value),${a1}),0);if(${maxVar}===0&&${loadArg}.size>0)return{max:${wnIdent},ticks:${pnIdent},labeled:!1};if(__metric==="cost"&&__t3UsageCny()&&${maxVar}>0){const __r=__t3UsageRate(),__sc=${nnIdent}(${maxVar}*__r,${wnIdent});return{max:__sc.max/__r,ticks:__sc.ticks.map(v=>v/__r),labeled:!0}}return{...${nnIdent}(${maxVar},${wnIdent}),labeled:!0}}`,
  );
  out = out.replace(
    /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\2\.reduce\(\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>\7\.bands\.reduce\(\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>Math\.max\(\8,\9\.value\),\6\),0\);return \5===0&&\3\.size>0\?\{max:([A-Za-z0-9_$]+),ticks:([A-Za-z0-9_$]+),labeled:!1\}:\{\.\.\.([A-Za-z0-9_$]+)\(\5,\10,\4\),labeled:!0\}\}/,
    (_, fnName, colsArg, loadArg, stepArg, maxVar, a1, b1, a2, b2, wnIdent, pnIdent, nnIdent) =>
      `function ${fnName}(${colsArg},${loadArg},${stepArg},__metric){let ${maxVar}=${colsArg}.reduce((${a1},${b1})=>${b1}.bands.reduce((${a2},${b2})=>Math.max(${a2},${b2}.value),${a1}),0);if(${maxVar}===0&&${loadArg}.size>0)return{max:${wnIdent},ticks:${pnIdent},labeled:!1};if(__metric==="cost"&&__t3UsageCny()&&${maxVar}>0){const __r=__t3UsageRate(),__sc=${nnIdent}(${maxVar}*__r,${wnIdent},${stepArg});return{max:__sc.max/__r,ticks:__sc.ticks.map(v=>v/__r),labeled:!0}}return{...${nnIdent}(${maxVar},${wnIdent},${stepArg}),labeled:!0}}`,
  );
  out = out.replace(
    /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\2,\3,\4\),([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\7,\6(,[^)]+)?\)/,
    (_, lnName, pArg, mArg, metricArg, provArg, loadArg, aVar, onFn, oVar, fnFn, stepTail) =>
      `function ${lnName}(${pArg},${mArg},${metricArg},${provArg},${loadArg}){let ${aVar}=${onFn}(${pArg},${mArg},${metricArg}),${oVar}=${fnFn}(${aVar},${loadArg}${stepTail || ""},${metricArg})`,
  );

  out = out.replace(
    /className:[`"']relative h-56 w-14 shrink-0[`"']/g,
    'className:"t3-usage-yaxis relative h-56 w-14 shrink-0"',
  );
  out = out.replace(
    /className:[`"']flex justify-between pl-16 text-3xs text-muted-foreground uppercase[`"']/g,
    'className:"t3-usage-xaxis flex justify-between pl-16 text-3xs text-muted-foreground uppercase"',
  );

  // 4. Chart Hover Tooltip: localize "Total" -> "合计" & display reference FX rate note in CNY mode
  if (
    /className:[`"']text-muted-foreground[`"'],children:[`"']Total[`"']/.test(out)
  ) {
    out = out.replace(
      /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\(0,[A-Za-z0-9_$]+\.c\)\(\d+\),\{tooltipRef:([A-Za-z0-9_$]+),label:([A-Za-z0-9_$]+),column:([A-Za-z0-9_$]+),providers:([A-Za-z0-9_$]+),loadingProviders:([A-Za-z0-9_$]+),format:([A-Za-z0-9_$]+)\}=\2([\s\S]*?)className:[`"']text-muted-foreground[`"'],children:[`"']Total[`"']([\s\S]*?)className:[`"']surface-glass pointer-events-none absolute z-10 min-w-36 max-w-full rounded-xl border border-border\/50 px-2\.5 py-2 text-xs shadow-lg[`"'],style:([A-Za-z0-9_$]+),children:\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\]/,
      (
        _,
        rnFn,
        eArg,
        tMemo,
        refVar,
        lblVar,
        colVar,
        provVar,
        loadVar,
        fmtVar,
        mid1,
        mid2,
        styleVar,
        uChild,
        dChild,
        totChild,
      ) =>
        `function ${rnFn}(${eArg}){let ${tMemo}=(0,${
          out.match(/var [A-Za-z0-9_$]+=e\(t\(\),1\),([A-Za-z0-9_$]+)=n\(\)/)?.[1] ?? "Q"
        }.c)(26),{tooltipRef:${refVar},label:${lblVar},column:${colVar},providers:${provVar},loadingProviders:${loadVar},format:${fmtVar}}=${eArg}${mid1}className:"text-muted-foreground",children:__t3UsageZh()?"合计":"Total"${mid2}className:"surface-glass pointer-events-none absolute z-10 min-w-36 max-w-full rounded-xl border border-border/50 px-2.5 py-2 text-xs shadow-lg",style:${styleVar},children:[${uChild},${dChild},${totChild},${fmtVar}===${fmtUsdIdent}&&__t3UsageCny()?(0,${jsxNs}.jsx)("div",{className:"mt-1 text-3xs text-muted-foreground/80 tabular-nums",children:__t3UsageZh()?"参考汇率 $1 = ¥"+__t3UsageRate():"Ref: $1 = ¥"+__t3UsageRate()}):null]`,
    );
  } else {
    // 0.1.11+ Kn tooltip with ref:n and GT-wrapped Total; detect CNY mode via formatted 0 string
    out = out.replace(
      /(function [A-Za-z0-9_$]+\([A-Za-z0-9_$]+\)\{let [A-Za-z0-9_$]+=\(0,[A-Za-z0-9_$]+\.c\)\(\d+\),\{tooltipRef:[A-Za-z0-9_$]+,label:[A-Za-z0-9_$]+,column:[A-Za-z0-9_$]+,providers:[A-Za-z0-9_$]+,loadingProviders:[A-Za-z0-9_$]+,format:([A-Za-z0-9_$]+)\}=[A-Za-z0-9_$]+[\s\S]{0,1800}?ref:[A-Za-z0-9_$]+,className:[`"']surface-glass pointer-events-none absolute z-10 min-w-36 max-w-full rounded-xl border border-border\/50 px-2\.5 py-2 text-xs shadow-lg[`"'],style:[A-Za-z0-9_$]+,children:\[[A-Za-z0-9_$]+,[A-Za-z0-9_$]+,[A-Za-z0-9_$]+)\]/,
      (_, prefix, fmtVar) =>
        `${prefix},__t3UsageCny()&&typeof ${fmtVar}==="function"&&String(${fmtVar}(0)).includes("¥")?(0,${jsxNs}.jsx)("div",{className:"mt-1 text-3xs text-muted-foreground/80 tabular-nums",children:__t3UsageZh()?"参考汇率 $1 = ¥"+__t3UsageRate():"Ref: $1 = ¥"+__t3UsageRate()}):null]`,
    );
  }

  // 5. Complete Localization of Cost / Tokens / Breakdown / Filter / Modals
  out = out.replace(
    /\(([`"'])h1\1,\{children:\1Usage\1\}\)/g,
    '("h1",{children:__t3UsageZh()?"用量与配额":"Usage"})',
  );
  out = out.replace(
    /`\$\{([A-Za-z0-9_$]+\([^)]+\))\} to \$\{([A-Za-z0-9_$]+\([^)]+\))\}`/g,
    '(__t3UsageZh()?`${$1} 至 ${$2}`:`${$1} to ${$2}`)',
  );
  out = out.replace(
    /\?[`"']All environments[`"']:/g,
    '?(__t3UsageZh()?"全部环境":"All environments"):',
  );
  out = out.replace(
    /children:[`"']All environments[`"']/g,
    'children:__t3UsageZh()?"全部环境":"All environments"',
  );
  out = out.replace(
    /`\$\{([A-Za-z0-9_$]+\.length)\} environments`/g,
    '(__t3UsageZh()?`${$1} 个环境`:`${$1} environments`)',
  );
  out = out.replace(
    /\?[`"']All providers[`"']:/g,
    '?(__t3UsageZh()?"全部厂商":"All providers"):',
  );
  out = out.replace(
    /children:[`"']All providers[`"']/g,
    'children:__t3UsageZh()?"全部厂商":"All providers"',
  );
  out = out.replace(
    /\?[`"']No providers[`"']:/g,
    '?(__t3UsageZh()?"未选厂商":"No providers"):',
  );
  out = out.replace(
    /`\$\{([A-Za-z0-9_$]+\.length)\} providers`/g,
    '(__t3UsageZh()?`${$1} 个厂商`:`${$1} providers`)',
  );
  out = out.replace(
    /\?[`"']Refresh limits[`"']:[`"']Refresh usage[`"']/g,
    '?(__t3UsageZh()?"刷新限额":"Refresh limits"):(__t3UsageZh()?"刷新用量":"Refresh usage")',
  );
  out = out.replace(
    /`Updating \$\{([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\[0\]\))\}…`:`Updating \$\{([A-Za-z0-9_$]+\.length)\} providers…`/g,
    '(__t3UsageZh()?`正在更新 ${$1}…`:`Updating ${$1}…`):(__t3UsageZh()?`正在更新 ${$2} 个厂商…`:`Updating ${$2} providers…`)',
  );
  out = out.replace(
    /\?[`"']Update required[`"']:/g,
    '?(__t3UsageZh()?"需更新":"Update required"):',
  );
  out = out.replace(
    /\?[`"']Scanning…[`"']:/g,
    '?(__t3UsageZh()?"扫描中…":"Scanning…"):',
  );
  out = out.replace(
    /\?[`"']Refreshing…[`"']:/g,
    '?(__t3UsageZh()?"刷新中…":"Refreshing…"):',
  );
  out = out.replace(
    /:[`"']Ready[`"']:/g,
    ':(__t3UsageZh()?"就绪":"Ready"):',
  );
  out = out.replace(
    /:[`"']Connecting…[`"']:/g,
    ':(__t3UsageZh()?"连接中…":"Connecting…"):',
  );
  out = out.replace(
    /:[`"']Unavailable[`"']/g,
    ':(__t3UsageZh()?"不可用":"Unavailable")',
  );
  out = out.replace(
    /children:[`"']No environments connected\.[`"']/g,
    'children:__t3UsageZh()?"暂无已连接的运行环境。":"No environments connected."',
  );
  out = out.replace(
    /children:[`"']Totals are partial while selected environments scan\.[`"']/g,
    'children:__t3UsageZh()?"所选环境正在扫描，当前汇总为部分数据。":"Totals are partial while selected environments scan."',
  );
  out = out.replace(
    /\[([A-Za-z0-9_$]+),[`"']Model prices[`"']\]/g,
    '[$1,__t3UsageZh()?"自定义模型单价":"Model prices"]',
  );
  out = out.replace(
    /\?[`"']This environment could not report usage\.[`"']:/g,
    '?(__t3UsageZh()?"该运行环境无法上报用量数据。":"This environment could not report usage."):',
  );
  out = out.replace(
    /`Connect an environment to see \$\{([A-Za-z0-9_$]+)\?[`"']limits[`"']:[`"']usage[`"']\}\.`:`Select an environment to see \$\{\1\?[`"']limits[`"']:[`"']usage[`"']\}\.`/g,
    '(__t3UsageZh()?`请先连接运行环境以查看${$1?"限额":"用量"}。`:`Connect an environment to see ${$1?"limits":"usage"}.`):(__t3UsageZh()?`请至少选择一个运行环境以查看${$1?"限额":"用量"}。`:`Select an environment to see ${$1?"limits":"usage"}.`)',
  );
  out = out.replace(
    /children:\[([A-Za-z0-9_$]+),[`"'] sessions[`"']\]/g,
    'children:[$1,__t3UsageZh()?" 次会话":" sessions"]',
  );
  out = out.replace(
    /([A-Za-z0-9_$]+)===[`"']cost[`"']&&[`"'] · API estimate[`"']/g,
    '($1==="cost"&&(__t3UsageZh()?(__t3UsageCny()?" · 按官方 API 单价估算 (汇率 "+__t3UsageRate()+")":" · 按官方 API 单价估算"):(__t3UsageCny()?" · API estimate ($1 = ¥"+__t3UsageRate()+")":" · API estimate")))',
  );
  out = out.replace(
    /children:\[[`"']API estimate excludes [`"'],([A-Za-z0-9_$]+\([A-Za-z0-9_$.]+\)),[`"'] unpriced records\.[`"']\]/g,
    'children:__t3UsageZh()?["估算结果不含 ",$1," 的未定价记录。"]:["API estimate excludes ",$1," unpriced records."]',
  );
  out = out.replace(
    /children:[`"']ChatGPT shared usage[`"']/g,
    'children:__t3UsageZh()?"ChatGPT 共享用量":"ChatGPT shared usage"',
  );
  out = out.replace(
    /`\$\{([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\))\} \$\{([A-Za-z0-9_$]+)===1\?[`"']session[`"']:[`"']sessions[`"']\}`/g,
    '(__t3UsageZh()?`${$1} 次会话`:`${$1} ${$2===1?"session":"sessions"}`)',
  );
  out = out.replace(
    /([A-Za-z0-9_$]+)===[`"']cost[`"']\?`\$\{([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\))\} of cost · \$\{([A-Za-z0-9_$]+\([^)]+\))\} tokens`:`\$\{\2\} of tokens · \$\{([A-Za-z0-9_$]+\([^)]+\))\}`/g,
    '($1==="cost"?(__t3UsageZh()?`${$2} 费用占比 · ${$3} Token`:`${$2} of cost · ${$3} tokens`):(__t3UsageZh()?`${$2} Token 占比 · ${$4}`:`${$2} of tokens · ${$4}`))',
  );
  out = out.replace(
    /let ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\?[`"']Hourly[`"']:[`"']Daily[`"'],([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)===[`"']tokens[`"']\?[`"']processed tokens[`"']:[`"']cost[`"'],([A-Za-z0-9_$]+);([A-Za-z0-9_$]+\[\d+\])!==\1\|\|([A-Za-z0-9_$]+\[\d+\])!==\3\?\(\5=\(0,([A-Za-z0-9_$]+)\.jsxs\)\([`"']h2[`"'],\{className:[`"']text-sm font-medium text-foreground[`"'],children:\[\1,[`"'] [`"'],\3\]\}\)/g,
    (_, peVar, isHrVar, meVar, metricVar, qVar, m1, m2, jNs) =>
      `let ${peVar}=${isHrVar}?"Hourly":"Daily",${meVar}=${metricVar}==="tokens"?"processed tokens":"cost",${qVar};${m1}!==${peVar}||${m2}!==${meVar}?(${qVar}=(0,${jNs}.jsxs)("h2",{className:"text-sm font-medium text-foreground",children:__t3UsageZh()?[${metricVar}==="tokens"?(${isHrVar}?"每小时处理 Token":"每日处理 Token"):(${isHrVar}?"每小时估算费用":"每日估算费用")]:[${peVar}," ",${meVar}]})`,
  );
  out = out.replace(
    /children:[`"']Totals[`"']/g,
    'children:__t3UsageZh()?"总计":"Totals"',
  );
  out = out.replace(
    /label:[`"']Processed tokens[`"']/g,
    'label:__t3UsageZh()?"总处理 Token":"Processed tokens"',
  );
  out = out.replace(
    /label:[`"']Cached input[`"']/g,
    'label:__t3UsageZh()?"缓存命中输入":"Cached input"',
  );
  out = out.replace(
    /label:[`"']Uncached input[`"']/g,
    'label:__t3UsageZh()?"未命中输入":"Uncached input"',
  );
  out = out.replace(
    /label:[`"']Cache savings[`"']/g,
    'label:__t3UsageZh()?"缓存节省":"Cache savings"',
  );
  out = out.replace(
    /labels:\[[`"']Processed tokens[`"'],[`"']Cached input[`"'],[`"']Uncached input[`"'],[`"']Output[`"'],[`"']Cache savings[`"']\]/g,
    'labels:__t3UsageZh()?["总处理 Token","缓存命中输入","未命中输入","输出","缓存节省"]:["Processed tokens","Cached input","Uncached input","Output","Cache savings"]',
  );
  out = out.replace(
    /label:[`"']Cost by type[`"']/g,
    'label:__t3UsageZh()?"按类型费用":"Cost by type"',
  );
  out = out.replace(
    /label:[`"']Cost by speed[`"']/g,
    'label:__t3UsageZh()?"按速度费用":"Cost by speed"',
  );
  out = out.replace(
    /label:[`"']Tokens by type[`"']/g,
    'label:__t3UsageZh()?"按类型 Token":"Tokens by type"',
  );
  out = out.replace(
    /\{key:[`"']inputCostPerMillionTokens[`"'],label:[`"']Input[`"'],optional:!1\},\{key:[`"']outputCostPerMillionTokens[`"'],label:[`"']Output[`"'],optional:!1\},\{key:[`"']cacheReadCostPerMillionTokens[`"'],label:[`"']Cache read[`"'],optional:!0\},\{key:[`"']cacheWriteCostPerMillionTokens[`"'],label:[`"']Cache write[`"'],optional:!0\}/g,
    '{key:"inputCostPerMillionTokens",get label(){return __t3UsageZh()?"输入":"Input"},optional:!1},{key:"outputCostPerMillionTokens",get label(){return __t3UsageZh()?"输出":"Output"},optional:!1},{key:"cacheReadCostPerMillionTokens",get label(){return __t3UsageZh()?"缓存读取":"Cache read"},optional:!0},{key:"cacheWriteCostPerMillionTokens",get label(){return __t3UsageZh()?"缓存写入":"Cache write"},optional:!0}',
  );
  out = out.replace(/label:[`"']Input[`"'],value:/g, 'label:__t3UsageZh()?"输入":"Input",value:');
  out = out.replace(/label:[`"']Cache read[`"'],value:/g, 'label:__t3UsageZh()?"缓存读取":"Cache read",value:');
  out = out.replace(/label:[`"']Cache write[`"'],value:/g, 'label:__t3UsageZh()?"缓存写入":"Cache write",value:');
  out = out.replace(/label:[`"']Output[`"'],value:/g, 'label:__t3UsageZh()?"输出":"Output",value:');
  out = out.replace(/label:[`"']Other[`"'],value:/g, 'label:__t3UsageZh()?"其他":"Other",value:');
  out = out.replace(/label:[`"']Standard[`"'],value:/g, 'label:__t3UsageZh()?"标准":"Standard",value:');
  out = out.replace(/label:[`"']Fast[`"'],value:/g, 'label:__t3UsageZh()?"极速":"Fast",value:');
  out = out.replace(/label:[`"']Ultrafast[`"'],value:/g, 'label:__t3UsageZh()?"超极速":"Ultrafast",value:');
  out = out.replace(/children:\[[`"']Premium [`"'],/g, 'children:[__t3UsageZh()?"溢价 ":"Premium ",');
  out = out.replace(/children:[`"']Breakdown[`"']/g, 'children:__t3UsageZh()?"消耗明细":"Breakdown"');
  out = out.replace(
    /\{value:[`"']model[`"'],label:[`"']Model[`"']\}/g,
    '{value:"model",get label(){return __t3UsageZh()?"按模型":"Model"}}',
  );
  out = out.replace(
    /let ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\?[`"']Hour[`"']:[`"']Day[`"'],([A-Za-z0-9_$]+);([A-Za-z0-9_$]+\[\d+\])===\1\?\3=([A-Za-z0-9_$]+\[\d+\]):\(\3=\[([A-Za-z0-9_$]+),\{value:[`"']time[`"'],label:\1\}\]/g,
    (_, leVar, isHrVar, reVar, c1, c2, ieVar) =>
      `let ${leVar}=${isHrVar}?(__t3UsageZh()?"按小时":"Hour"):(__t3UsageZh()?"按日期":"Day"),${reVar};${c1}===${leVar}?${reVar}=${c2}:(${reVar}=[${ieVar},{value:"time",label:${leVar}}]`,
  );
  out = out.replace(
    /className:[`"']w-full py-2 text-left font-normal[`"'],children:[`"']Model[`"']/g,
    'className:"w-full py-2 text-left font-normal",children:__t3UsageZh()?"模型":"Model"',
  );
  out = out.replace(
    /className:[`"']py-2 pl-6 font-normal[`"'],children:[`"']Cost[`"']/g,
    'className:"py-2 pl-6 font-normal",children:__t3UsageZh()?"费用":"Cost"',
  );
  out = out.replace(
    /className:[`"']hidden py-2 pl-6 font-normal sm:table-cell[`"'],children:[`"']Share[`"']/g,
    'className:"hidden py-2 pl-6 font-normal sm:table-cell",children:__t3UsageZh()?"占比":"Share"',
  );
  out = out.replace(
    /className:[`"']py-2 pr-2 pl-6 font-normal[`"'],children:[`"']Tokens[`"']/g,
    'className:"py-2 pr-2 pl-6 font-normal",children:__t3UsageZh()?"Token":"Tokens"',
  );
  out = out.replace(
    /className:[`"']py-2 pl-2 font-normal[`"'],children:([A-Za-z0-9_$]+)\?[`"']Hour[`"']:[`"']Day[`"']/g,
    'className:"py-2 pl-2 font-normal",children:$1?(__t3UsageZh()?"时间":"Hour"):(__t3UsageZh()?"日期":"Day")',
  );
  out = out.replace(
    /className:[`"']py-2 pl-4 text-right font-normal[`"'],children:[`"']Total[`"']/g,
    'className:"py-2 pl-4 text-right font-normal",children:__t3UsageZh()?"合计":"Total"',
  );
  out = out.replace(
    /className:[`"']py-2 pr-2 pl-4 text-right font-normal[`"'],children:[`"']Tokens[`"']/g,
    'className:"py-2 pr-2 pl-4 text-right font-normal",children:__t3UsageZh()?"Token":"Tokens"',
  );
  out = out.replace(
    /children:[`"']No activity in this window\.[`"']/g,
    'children:__t3UsageZh()?"当前时间范围内暂无消耗记录。":"No activity in this window."',
  );
  out = out.replace(/children:[`"']Unpriced[`"']/g, 'children:__t3UsageZh()?"未定价":"Unpriced"');
  out = out.replace(/\?[`"']Unpriced[`"']:/g, '?(__t3UsageZh()?"未定价":"Unpriced"):');
  out = out.replace(/label:[`"']Cost[`"'],value:([A-Za-z0-9_$]+)/g, 'label:__t3UsageZh()?"费用":"Cost",value:$1');
  out = out.replace(/label:[`"']Tokens[`"'],value:([A-Za-z0-9_$]+)/g, 'label:__t3UsageZh()?"Token":"Tokens",value:$1');
  out = out.replace(/label:[`"']Per 1M tokens[`"'],value:/g, 'label:__t3UsageZh()?"每百万 Token 均价":"Per 1M tokens",value:');
  out = out.replace(/label:[`"']Cache hit[`"'],value:/g, 'label:__t3UsageZh()?"缓存命中率":"Cache hit",value:');
  out = out.replace(
    /[`"']{2}:` · \$\{([A-Za-z0-9_$]+\([A-Za-z0-9_$.]+\))\} of cost`/g,
    '"":(__t3UsageZh()?` · ${$1} 费用占比`:` · ${$1} of cost`)',
  );
  out = out.replace(
    /\[([A-Za-z0-9_$]+\([A-Za-z0-9_$.]+\)),[`"'] tokens have no known price[`"']\]/g,
    '[$1,__t3UsageZh()?" Token 暂无已知单价":" tokens have no known price"]',
  );
  out = out.replace(/children:[`"']Set price[`"']/g, 'children:__t3UsageZh()?"设置单价":"Set price"');
  out = out.replace(/children:[`"']Custom model prices[`"']/g, 'children:__t3UsageZh()?"自定义模型单价":"Custom model prices"');
  out = out.replace(
    /children:[`"']Prices and mappings apply to all past and future usage on the environments you select\.[`"']/g,
    'children:__t3UsageZh()?"自定义单价与模型映射将应用于所选环境的全部历史与未来用量估算。":"Prices and mappings apply to all past and future usage on the environments you select."',
  );
  out = out.replace(/children:[`"']Apply to[`"']/g, 'children:__t3UsageZh()?"应用于":"Apply to"');
  out = out.replace(
    /children:[`"']USD \/ million tokens[`"']/g,
    'children:__t3UsageZh()?"USD / 百万 Token（按美元配置）":"USD / million tokens"',
  );
  out = out.replace(/children:[`"']Model ID[`"']/g, 'children:__t3UsageZh()?"模型 ID":"Model ID"');
  out = out.replace(/children:[`"']Map to[`"']/g, 'children:__t3UsageZh()?"映射至":"Map to"');
  out = out.replace(
    /\?[`"']Saving…[`"']:([A-Za-z0-9_$.]+)>0\?[`"']Retry failed saves[`"']:[`"']Save changes[`"']/g,
    '?(__t3UsageZh()?"保存中…":"Saving…"):$1>0?(__t3UsageZh()?"重试失败项":"Retry failed saves"):(__t3UsageZh()?"保存修改":"Save changes")',
  );
  out = out.replace(
    /\?[`"']Discard pending changes[`"']:[`"']Discard changes[`"']/g,
    '?(__t3UsageZh()?"放弃待定修改":"Discard pending changes"):(__t3UsageZh()?"放弃修改":"Discard changes")',
  );

  // 6. Build toolbar control renderer + reactive root key wrapper at module footer
  const currButtonExpr =
    tooltipRootIdent && tooltipTriggerIdent && tooltipPopupIdent
      ? `(0,${jsxNs}.jsxs)(${tooltipRootIdent},{children:[(0,${jsxNs}.jsx)(${tooltipTriggerIdent},{render:(0,${jsxNs}.jsx)("span",{className:"inline-flex"}),children:__currSeg}),(0,${jsxNs}.jsx)(${tooltipPopupIdent},{side:"bottom",children:__fxTip})]})`
      : `__currSeg`;

  const helperFooter = `
var __t3SavedEnvIds=null,__t3SavedBreakdown="model";
function __t3UsageZh(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0}
function __t3UsageCny(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isCny():!1}
function __t3UsageRate(){return globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.getRate():7.25}
function __t3UseSavedEnvIds(){
  const [s,setS]=(0,${reactNs}.useState)(()=>__t3SavedEnvIds);
  const update=(0,${reactNs}.useCallback)(v=>{
    const next=typeof v==="function"?v(__t3SavedEnvIds):v;
    __t3SavedEnvIds=next;
    setS(next);
  },[]);
  return [s,update];
}
function __t3UseSavedBreakdown(){
  const [s,setS]=(0,${reactNs}.useState)(()=>__t3SavedBreakdown);
  const update=(0,${reactNs}.useCallback)(v=>{
    const next=typeof v==="function"?v(__t3SavedBreakdown):v;
    __t3SavedBreakdown=next;
    setS(next);
  },[]);
  return [s,update];
}
function __t3RenderToolbarToggles(compact){
  const isZh=__t3UsageZh();
  const isCny=__t3UsageCny();
  const rate=__t3UsageRate();
  const __fxTip=isZh?\`切换人民币 / 美元实时换算（参考汇率 1 USD = \${rate} CNY）\`:\`Toggle CNY / USD conversion (Ref rate: 1 USD = \${rate} CNY)\`;
  const __langTip=isZh?"切换中 / 英文界面（立即生效）":"Toggle Chinese / English UI (Instant)";
  const __currSeg=(0,${jsxNs}.jsxs)(${toggleGroupIdent},{
    "aria-label":isZh?"计价货币":"Currency",
    variant:"segmented",
    value:[isCny?"CNY":"USD"],
    onValueChange:vals=>{
      const cur=__t3UsageCny()?"CNY":"USD";
      const next=vals[0]||(cur==="CNY"?"USD":"CNY");
      globalThis.__t3QuotaUi?.setCurrency(next);
    },
    children:[
      (0,${jsxNs}.jsx)(${toggleItemIdent},{value:"CNY",title:__fxTip,children:compact?"¥":"¥ CNY"},"CNY"),
      (0,${jsxNs}.jsx)(${toggleItemIdent},{value:"USD",title:__fxTip,children:compact?"$":"$ USD"},"USD")
    ]
  });
  const __langSeg=(0,${jsxNs}.jsxs)(${toggleGroupIdent},{
    "aria-label":isZh?"界面语言":"Language",
    variant:"segmented",
    value:[isZh?"zh":"en"],
    onValueChange:vals=>{
      const cur=__t3UsageZh()?"zh":"en";
      const next=vals[0]||(cur==="zh"?"en":"zh");
      globalThis.__t3QuotaUi?.setLang(next);
    },
    children:[
      (0,${jsxNs}.jsx)(${toggleItemIdent},{value:"zh",title:__langTip,children:"中"},"zh"),
      (0,${jsxNs}.jsx)(${toggleItemIdent},{value:"en",title:__langTip,children:"EN"},"en")
    ]
  });
  const __fxRateBtn=isCny?(0,${jsxNs}.jsx)("button",{
    type:"button",
    className:"t3-pin-bar-btn",
    style:{fontVariantNumeric:"tabular-nums"},
    title:isZh?\`点击自定义美元/人民币汇率（当前 1 USD = \${rate} CNY）\`:\`Click to edit USD/CNY rate (currently 1 USD = \${rate} CNY)\`,
    onClick:ev=>{ev.stopPropagation();globalThis.__t3QuotaUi?.openFxRatePopover?.(ev.currentTarget)},
    children:compact?\`¥\${rate}\`:\`1$=¥\${rate}\`
  }):null;
  const __cacheBtn=${buildCacheBtnExpr(jsxNs)};
  return (0,${jsxNs}.jsxs)(${jsxNs}.Fragment,{children:[${currButtonExpr},__fxRateBtn,__langSeg,__cacheBtn]});
}
`;

  out = out.replace(
    /var ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+);export\{\1 as component\};/,
    (_, expVar, innerComp) => `${helperFooter}
function __T3UsageRootWrapper(props){
  const [snap,setSnap]=(0,${reactNs}.useState)(()=>({
    lang:__t3UsageZh()?"zh":"en",
    curr:__t3UsageCny()?"CNY":"USD",
    rate:__t3UsageRate()
  }));
  (0,${reactNs}.useEffect)(()=>{
    if(!globalThis.__t3QuotaUi?.subscribe)return;
    return globalThis.__t3QuotaUi.subscribe(next=>{
      setSnap({lang:next.lang,curr:next.currency,rate:next.rate});
    });
  },[]);
  return (0,${jsxNs}.jsx)("div",{"data-quota-ui-managed":"true",className:"contents",children:(0,${jsxNs}.jsx)(${innerComp},{...props},\`\${snap.lang}:\${snap.curr}:\${snap.rate}\`)});
}
var ${expVar}=__T3UsageRootWrapper;export{${expVar} as component};`,
  );

  return out;
}

function patchModelPickerBundle(src) {
  let out = src;

  const entriesMatch = out.match(/\{searchInputRef:[A-Za-z0-9_$]+,keybindings:[A-Za-z0-9_$]+,modelOptionsByInstance:[A-Za-z0-9_$]+,instanceEntries:([A-Za-z0-9_$]+),/);
  const entriesVar = entriesMatch ? entriesMatch[1] : null;

  // Auto-heal v1.2.0 shadowed `e.instanceEntries` inside renderItem(e => ...)
  if (entriesVar && out.includes("quotaEntry:e.instanceEntries?.find(")) {
    out = out.replace(
      /quotaEntry:e\.instanceEntries\?\.find\(/g,
      () => `quotaEntry:${entriesVar}?.find(`,
    );
  }

  // Auto-heal v1.2.1 Model Picker badge label only on legacy non-ring badges
  if (!out.includes("t3-mp-ring") && out.includes('children:q.remaining+"%"')) {
    out = out.replace(
      'children:q.remaining+"%"',
      'children:(globalThis.__t3QuotaUi?.isZh?.()?"剩 ":"")+q.remaining+"%"',
    );
  }

  // v1.4.3 Full 1:1 Red-Box-1 ProviderModelPicker structural transform (works on both fresh & already-patched bundles):
  //   1) Move horizontal provider tabs (qt) BELOW search bar (tn) and ABOVE model list (St)
  //   2) Turn EVERY provider icon tab into clean text pill (`常用 | Claude | Codex | AG1 | AG2 | Cursor | Grok`)
  //   3) Switch Gt split container directly to vertical flex-col so V18 Starship slider ALWAYS sits INSIDE popover
  //   4) Localize search placeholder `搜索模型…`
  const applyV9ModelPickerStructure = (code) => {
    if (code.includes("function __t3MpShortTabName(")) return code;
    let s = code;
    // 1. Force vertical stack on Gt container holding [G, effortColumn]
    s = s.replace(
      /className:`flex h-86\.5 min-h-0 max-sm:h-auto max-sm:flex-col`/g,
      'className:`flex flex-col h-auto min-h-0 gap-2`',
    );
    // 2. Move provider tabs (qt / vn) below search bar (tn / En): [qt, (0,Q.jsx)(U,{...,children:(0,Q.jsxs)(`div`,{className:Qt,children:[tn, ...
    s = s.replace(
      /"data-model-picker-content":`true`,children:\[([A-Za-z0-9_$]+),(\(0,[A-Za-z0-9_$]+\.jsx\)\([A-Za-z0-9_$]+,\{inline:!0,[\s\S]{0,700}?children:\(0,[A-Za-z0-9_$]+\.jsxs\)\(`div`,\{className:[A-Za-z0-9_$]+,children:\[([A-Za-z0-9_$]+),)/,
      '"data-model-picker-content":`true`,children:[$2$1,',
    );
    // 3. Localize search box placeholder
    s = s.replace(
      /placeholder:`Search models\.\.\.`/g,
      'placeholder:(globalThis.__t3QuotaUi?.isZh?.()?"搜索模型…":"Search models...")',
    );
    // 4. Turn Favorites icon tab into text `常用` / `Fav`
    s = s.replace(
      /children:\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{className:`size-5 fill-current shrink-0`,"aria-hidden":!0\}\)/,
      'children:(globalThis.__t3QuotaUi?.isZh?.()?"常用":"Fav")',
    );
    // 5. Turn EVERY provider tab button icon into clean text pill (v0.1.13–0.1.15 inline + v0.1.16+ hoisted memo var in zt)
    s = s.replace(
      /children:\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{driverKind:([A-Za-z0-9_$]+)\.driverKind,displayName:\3\.displayName,[\s\S]{0,360}?\}\)/,
      'children:__t3MpShortTabName($3)',
    );
    s = s.replace(
      /children:\(0,([A-Za-z0-9_$]+)\.jsxs\)\(\1\.Fragment,\{children:\[\(0,\1\.jsx\)\(([A-Za-z0-9_$]+),\{driverKind:([A-Za-z0-9_$]+)\.driverKind,[\s\S]{0,360}?\}\),\(0,\1\.jsx\)\(__T3MpProviderMini,\{entry:\3\}\)\]\}\)/,
      'children:__t3MpShortTabName($3)',
    );
    s = s.replace(
      /([A-Za-z0-9_$]+)=\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{driverKind:([A-Za-z0-9_$.]+)\.driverKind,displayName:\4\.displayName,[\s\S]{0,420}?\}\)/,
      '$1=__t3MpShortTabName($4)',
    );
    if (!s.includes("function __t3MpShortTabName(")) {
      s += `\nfunction __t3MpShortTabName(t){const n=String(t?.displayName||t?.driverKind||"");if(/antigravity/i.test(n)){const m=n.match(/\\d+/);return m?"AG"+m[0]:"AG1"}if(/claude/i.test(n)){const m=n.match(/\\d+/);return m?"Claude"+m[0]:"Claude"}if(/codex|openai/i.test(n))return"Codex";if(/gemini/i.test(n))return"Gemini";if(/grok|xai/i.test(n))return"Grok";if(/cursor/i.test(n))return"Cursor";return n.split(/\\s+/)[0].slice(0,10)}\n`;
    }
    return s;
  };

  if (out.includes("__T3MpQuotaBadge")) {
    return applyV9ModelPickerStructure(out);
  }

  const reactMatch = out.match(/\(\s*0\s*,\s*([A-Za-z0-9_$]+)\.useState\s*\)\([`"'][`"']\)/);
  const jsxMatch = out.match(/\(0,([A-Za-z0-9_$]+)\.jsxs\)\([`"']div[`"'],\{className:[`"']flex shrink-0 items-center gap-1\.5[`"'],children:\[([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\]\}\)/);
  if (!reactMatch || !jsxMatch || !entriesVar) return out;

  const reactNs = reactMatch[1];
  const jsxNs = jsxMatch[1];

  // 1. Pass quotaEntry into Be (model row) inside Tt's renderItem (using outer `entriesVar`, not shadowed `e`)
  out = out.replace(
    /(\(0,[A-Za-z0-9_$]+\.jsx\)\([A-Za-z0-9_$]+,\{index:[A-Za-z0-9_$]+,slug:([A-Za-z0-9_$]+)\.slug,name:\2\.name,subProvider:\2\.subProvider,instanceId:\2\.instanceId,)/,
    (_, prefix, itemVar) =>
      `${prefix}quotaEntry:${entriesVar}?.find(__x=>__x.instanceId===${itemVar}.instanceId)??null,`,
  );

  // 2. Render vivid color-coded remaining % badge right next to the favorite star in Be
  out = out.replace(
    /let ([A-Za-z0-9_$]+);([A-Za-z0-9_$]+)\[(\d+)\]!==([A-Za-z0-9_$]+)\|\|\2\[(\d+)\]!==([A-Za-z0-9_$]+)\?\(\1=\(0,([A-Za-z0-9_$]+)\.jsxs\)\([`"']div[`"'],\{className:[`"']flex shrink-0 items-center gap-1\.5[`"'],children:\[\4,\6\]\}\),\2\[\3\]=\4,\2\[\5\]=\6,\2\[(\d+)\]=\1\):\1=\2\[\8\];/,
    (_, teV, tM, s1, rV, s2, zV, jNs) =>
      `let ${teV};${teV}=(0,${jNs}.jsxs)("div",{className:"flex shrink-0 items-center gap-1.5",children:[(0,${jNs}.jsx)(__T3MpQuotaBadge,{entry:e.quotaEntry,modelSlug:e.slug}),${rV},${zV}]});`,
  );

  // 3. Add compact quota badge overlay on provider sidebar icons (qe)
  out = out.replace(
    /(let ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\?([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\):([A-Za-z0-9_$]+)\?e\.getDisabledInstanceTooltip\?\.\(\5\)\?\?\5\.displayName:\5\.displayName,([A-Za-z0-9_$]+)=\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{[\s\S]{0,900}?children:\(0,\8\.jsx\)\(([A-Za-z0-9_$]+),\{driverKind:\5\.driverKind,[\s\S]{0,360}?\}\)\}\))/,
    (full, _all, pVar, _nVar, _weFn, tVar, _iVar, _mVar, jNs) =>
      full.replace(
        new RegExp(`children:\\(0,${jNs.replace(/\$/g, "\\$")}\\.jsx\\)\\(([A-Za-z0-9_$]+),(\\{driverKind:${tVar.replace(/\$/g, "\\$")}\\.driverKind,[\\s\\S]{0,360}?\\})\\)`),
        (_, iconComp, iconProps) =>
          `children:(0,${jNs}.jsxs)(${jNs}.Fragment,{children:[(0,${jNs}.jsx)(${iconComp},${iconProps}),(0,${jNs}.jsx)(__T3MpProviderMini,{entry:${tVar}})]})`,
      ),
  );

  out += `\nfunction __T3MpQuotaBadge(){return null}\nfunction __T3MpProviderMini(){return null}\n`;

  return applyV9ModelPickerStructure(out);
}

export function patchChatTopbarBundle(src) {
  let out = src;

  const providersMatchV11 = out.match(
    /usage:\{(?:activeModel:[^,]+,)?providerInstanceId:([A-Za-z0-9_$]+),(?:[A-Za-z0-9_$]+:[^,}]+,)*providers:([A-Za-z0-9_$]+),sources:([^,}]+),contextWindow:([A-Za-z0-9_$]+)\}/,
  );
  const providersMatchV17 = !providersMatchV11
    ? out.match(
        /usage:\{(?:activeModel:[^,]+,)?providerInstanceId:([A-Za-z0-9_$]+),(?:[A-Za-z0-9_$]+:[^,}]+,)*sources:([^,}]+),contextWindow:([A-Za-z0-9_$]+)\}/,
      )
    : null;
  const v17ProvidersVar = providersMatchV17
    ? (out.match(/\{providers:([A-Za-z0-9_$]+),driverKind:[A-Za-z0-9_$]+,instanceId:/)?.[1] ||
       out.match(/providerStatuses:([A-Za-z0-9_$]+),lockedProvider:/)?.[1] ||
       null)
    : null;
  const reactMatch = out.match(
    /var [A-Za-z0-9_$]+=\(0,([A-Za-z0-9_$]+)\.memo\)\(function\([A-Za-z0-9_$]+\)\{let [A-Za-z0-9_$]+=\(0,[A-Za-z0-9_$]+\.c\)\(\d+\),\{activeThreadEnvironmentId:/,
  );

  if ((!providersMatchV11 && (!providersMatchV17 || !v17ProvidersVar)) || !reactMatch) return out;

  const providerInstanceIdVar = providersMatchV11 ? providersMatchV11[1] : providersMatchV17[1];
  const providersVar = providersMatchV11 ? providersMatchV11[2] : v17ProvidersVar;
  const contextWindowVar = providersMatchV11 ? providersMatchV11[4] : providersMatchV17[3];
  const reactNs = reactMatch[1];

  const jsxNsMatch = out.match(
    /\(0,([A-Za-z0-9_$]+)\.jsx\)\([A-Za-z0-9_$]+,\{activeThreadEnvironmentId:[A-Za-z0-9_$]+\.environmentId,activeThreadId:[A-Za-z0-9_$]+\.id,/,
  );
  const jsxNs = jsxNsMatch ? jsxNsMatch[1] : null;

  // 1. Liquid Glass Optical Lens Effort Slider + 1-click Permissions Switcher (rdev/liquid-glass-react refraction)
  if (jsxNs) {
    const monoSliderFn = `function __T3EffortSlider({options,selectedId,disabled,onPick}){const trackRef=(0,${reactNs}.useRef)(null);const dragRef=(0,${reactNs}.useRef)(!1);const[,setLangTick]=(0,${reactNs}.useState)(0);const[,setPermTick]=(0,${reactNs}.useState)(0);const[dragPct,setDragPct]=(0,${reactNs}.useState)(null);const count=Math.max(1,options.length);const foundIdx=options.findIndex(o=>o.id===selectedId);const selectedIndex=Math.max(0,foundIdx);(0,${reactNs}.useEffect)(()=>{if(!globalThis.__t3QuotaUi?.subscribe)return;return globalThis.__t3QuotaUi.subscribe(()=>setLangTick(x=>x+1))},[]);(0,${reactNs}.useEffect)(()=>{const trig=document.querySelector("[data-composer-permissions-trigger]");if(!trig||typeof MutationObserver==="undefined")return;const obs=new MutationObserver(()=>setPermTick(x=>x+1));obs.observe(trig,{attributes:!0,childList:!0,characterData:!0,subtree:!0});return()=>obs.disconnect()},[]);if(count<2)return null;const zh=globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0;const shortLbl=o=>{const id=String(o.id||o.label||"").toLowerCase();if(!zh)return o.label;if(id==="none"||id==="off")return"关";if(id==="minimal")return"极低";if(id==="low")return"低";if(id==="medium")return"中";if(id==="high")return"高";if(id==="xhigh")return"超高";if(id==="max"||id==="ultra")return"Max";return o.label};const activeOpt=options[selectedIndex]||options[0];const snapPct=Math.round(((selectedIndex+1)/count)*100);const minPct=(0.5/count)*100;const maxPct=((count-0.5)/count)*100;const snapThumbPct=Number((((selectedIndex+0.5)/count)*100).toFixed(2));const thumbPct=dragPct!==null?dragPct:snapThumbPct;const commit=idx=>{const opt=options[idx];if(!opt||disabled)return;if(opt.id!==selectedId)onPick(opt.id)};const fromClientX=cx=>{const rect=trackRef.current?.getBoundingClientRect();if(!rect||rect.width<=0)return{idx:selectedIndex,pct:snapThumbPct};const raw=Math.max(0,Math.min(1,(cx-rect.left)/rect.width));const idx=Math.min(count-1,Math.max(0,Math.floor(raw*count)));return{idx,pct:Math.max(minPct,Math.min(maxPct,raw*100))}};const permTrig=document.querySelector("[data-composer-permissions-trigger]");const curPermTxt=((permTrig?.getAttribute("aria-label")||permTrig?.textContent||"")).toLowerCase();const curPermId=/full|完全/.test(curPermTxt)?"full-access":/edit|编辑/.test(curPermTxt)?"auto-accept-edits":/supervised|ask|approval|监督|询问|审批/.test(curPermTxt)?"approval-required":"auto";const permDefs=[{id:"full-access",zh:"完全",en:"Full",tz:"完全访问：免确认执行命令与编辑",te:"Full access: allow commands and edits without prompts"},{id:"auto",zh:"自动",en:"Auto",tz:"自动：常规操作由提供方自动批准",te:"Auto: provider approves routine actions"},{id:"auto-accept-edits",zh:"编辑",en:"Edits",tz:"自动接受编辑：自动批准文件编辑，其他操作仍询问",te:"Auto-accept edits: approve file edits, ask for other actions"},{id:"approval-required",zh:"审批",en:"Ask",tz:"受监督：执行命令和文件更改前均询问",te:"Supervised: ask before commands and file changes"}];const permIdx=Math.max(0,permDefs.findIndex(p=>p.id===curPermId));const detents=[];for(let i=0;i<count;i++)detents.push(i);return(0,${jsxNs}.jsxs)("div",{"data-cosmic-effort-slider":"","data-mono-glass-effort":"true","data-quota-ui-managed":"true",className:disabled?"opacity-60":"",children:[(0,${jsxNs}.jsxs)("div",{"data-mono-eff-head":"",children:[(0,${jsxNs}.jsx)("span",{"data-mono-eff-lbl":"",children:zh?"推理强度":"Reasoning"}),(0,${jsxNs}.jsx)("span",{"data-mono-eff-val":"",children:shortLbl(activeOpt)})]}),(0,${jsxNs}.jsxs)("div",{ref:trackRef,role:"slider",tabIndex:0,"aria-label":zh?"推理强度":"Reasoning effort","aria-valuemin":0,"aria-valuemax":count-1,"aria-valuenow":selectedIndex,"data-mono-slider-wrap":"","data-dragging":dragPct!==null?"true":"false",className:disabled?"pointer-events-none":"",onKeyDown:ev=>{if(disabled)return;if(ev.key==="ArrowLeft"||ev.key==="ArrowDown"){ev.preventDefault();commit(Math.max(0,selectedIndex-1))}else if(ev.key==="ArrowRight"||ev.key==="ArrowUp"){ev.preventDefault();commit(Math.min(count-1,selectedIndex+1))}},onPointerDown:ev=>{if(disabled||ev.button!==0)return;try{ev.currentTarget.setPointerCapture(ev.pointerId)}catch{}dragRef.current=!0;const{idx,pct}=fromClientX(ev.clientX);setDragPct(pct);commit(idx)},onPointerMove:ev=>{if(!dragRef.current||disabled)return;const{idx,pct}=fromClientX(ev.clientX);setDragPct(pct);commit(idx)},onPointerUp:ev=>{if(!dragRef.current)return;dragRef.current=!1;const{idx}=fromClientX(ev.clientX);setDragPct(null);commit(idx)},onPointerCancel:()=>{dragRef.current=!1;setDragPct(null)},children:[(0,${jsxNs}.jsxs)("div",{"data-mono-track":"",children:[(0,${jsxNs}.jsx)("div",{"data-mono-fill":"",style:{width:thumbPct+"%"}}),(0,${jsxNs}.jsx)("div",{"data-mono-detents":"",style:{gridTemplateColumns:"repeat("+count+",minmax(0,1fr))"},children:detents.map(i=>(0,${jsxNs}.jsx)("span",{},i))})]}),(0,${jsxNs}.jsxs)("div",{"data-lg-thumb":"",style:{left:thumbPct+"%"},"aria-hidden":!0,children:[(0,${jsxNs}.jsx)("span",{"data-lg-thumb-warp":""}),(0,${jsxNs}.jsx)("span",{"data-lg-thumb-sheen":""})]})]}),(0,${jsxNs}.jsx)("div",{"data-mono-steps":"",style:{gridTemplateColumns:"repeat("+count+",minmax(0,1fr))"},children:options.map((o,idx)=>(0,${jsxNs}.jsxs)("button",{type:"button",role:"radio","aria-checked":idx===selectedIndex,disabled,"data-effort-row":!0,"data-effort-level":!0,"data-passed":idx<=selectedIndex?"true":"false",tabIndex:idx===selectedIndex?0:-1,title:o.description||o.label,onClick:()=>commit(idx),children:[(0,${jsxNs}.jsx)("i",{"aria-hidden":!0}),(0,${jsxNs}.jsx)("span",{children:shortLbl(o)})]},o.id))}),(0,${jsxNs}.jsxs)("div",{"data-v9-perm-row":"",children:[(0,${jsxNs}.jsx)("span",{className:"shrink-0",children:zh?"权限":"Access"}),(0,${jsxNs}.jsx)("div",{"data-v9-perm-seg":"",role:"radiogroup",style:{"--perm-idx":permIdx},children:permDefs.map(pm=>{const active=pm.id===curPermId;return(0,${jsxNs}.jsx)("button",{type:"button","data-v9-perm-opt":"",role:"radio","aria-checked":active,title:zh?pm.tz:pm.te,onClick:ev=>{ev.stopPropagation();if(active)return;if(globalThis.__t3QuotaUi?.selectPermissionMode){globalThis.__t3QuotaUi.selectPermissionMode(pm.id,()=>setPermTick(x=>x+1));setTimeout(()=>setPermTick(x=>x+1),160)}else if(permTrig){permTrig.click()}},children:zh?pm.zh:pm.en},pm.id)})})]})]})}`;

    if (out.includes("function __T3EffortSlider(")) {
      out = out.replace(/function __T3EffortSlider\([\s\S]*?\}\n/, () => `${monoSliderFn}\n`);
    } else {
      const xrRegex = /([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\.map\(\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{label:\3\.label,selected:\3\.id===([A-Za-z0-9_$]+),tabStop:[A-Za-z0-9_$]+\?\3\.id===\7:\4===0,description:\3\.description,isDefault:\3\.isDefault,disabled:([A-Za-z0-9_$]+),onPick:\(\)=>([A-Za-z0-9_$]+)\.changeSelect\(([A-Za-z0-9_$]+)\.descriptor,\3\.id\)\},\3\.id\)\)/;
      if (xrRegex.test(out)) {
        out = out.replace(
          xrRegex,
          (full, fV, eOpts, _opt, _idx, jNs, _qR, selId, disV, traitsV, ctrlV) =>
            `${fV}=${eOpts}.length>=2?(0,${jNs}.jsx)(__T3EffortSlider,{options:${eOpts},selectedId:${selId},disabled:${disV},onPick:__id=>${traitsV}.changeSelect(${ctrlV}.descriptor,__id)}):${full.slice(fV.length + 1)}`,
        );
        out += `\n${monoSliderFn}\n`;
      }
    }
  }

  // 2. Restrained Telemetry UI for v0.1.13+:
  //    - Bottom Watch-Arc Telemetry Strip (Context bar + multi-provider Watch-Arc quota gauges)
  //    - Right Sidebar Unslop Borderless Editorial Figures (Context + Speed) & 20-Cell LED Fuel Matrix
  if (jsxNs) {
    // Reuse the native settings subscription in both injected components. Older versions only show remaining.
    const selector = out.match(/function ([\w$]+)\(([\w$]+)\)\{return \2\.usageLimitsShowUsed\}/)?.[1];
    const settingsCall = selector && Array.from(out.matchAll(/=([\w$]+\(([\w$]+)\))(?=[,;])/g))
      .find(match => match[2] === selector)?.[1];
    // v0.1.17+: ChatView strips usageLimits from providerStatuses and stores full quota snapshots in providersValueAtom(envId).
    const liveAtomMatch = out.match(
      /([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+\.providersValueAtom)\(([A-Za-z0-9_$]+)\)\)\?\?([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)/,
    );
    const fallbackAtomVar = out.match(
      /[A-Za-z0-9_$]+\([A-Za-z0-9_$]+!==null&&[A-Za-z0-9_$]+!==null\?[A-Za-z0-9_$]+:([A-Za-z0-9_$]+)\)/,
    )?.[1];
    const liveProvidersHookBody =
      liveAtomMatch && fallbackAtomVar
        ? `const __raw=${liveAtomMatch[2]}(envId?${liveAtomMatch[3]}(envId):${fallbackAtomVar});const __arr=${liveAtomMatch[1]}(__raw??${liveAtomMatch[5]},cwd??null);return Array.isArray(__arr)&&__arr.length>0?__arr:fallback`
        : `return fallback`;
    const watchArcHelpers = `const __T3_DIGITS=["0","1","2","3","4","5","6","7","8","9"];
function __t3UseShowUsed(){return ${settingsCall || "false"}}
function __t3UseLiveProviders(envId,cwd,fallback){${liveProvidersHookBody}}
function __t3QuotaFill(remaining,showUsed){return showUsed?100-remaining:remaining}
function __t3QuotaDirection(zh,showUsed){return zh?(showUsed?"已用":"剩余"):(showUsed?"Used":"Left")}
function __t3QuotaHint(g,zh,showUsed){
  const parts=[__t3QuotaDirection(zh,showUsed)+" "+__t3QuotaFill(g.remaining,showUsed)+"%"];
  if(g.tone==="danger"||g.tone==="warn")parts.push(zh?"额度偏低":"Low quota");
  if(g.paceTone==="fast")parts.push(zh?"消耗偏快":"Fast pace");
  if(g.paceHint)parts.push(g.paceHint);
  return parts.join(" · ");
}
const __T3_LAST_QUOTA_CACHE=new Map();
function __t3StabilizeQuotaProviders(list,nowMs){if(!Array.isArray(list))return[];const GRACE_MS=600000,tNow=Number.isFinite(nowMs)?nowMs:Date.now();return list.map((p,idx)=>{if(!p)return p;const drv=String(p.driverKind||p.driver||p.provider||"p").toLowerCase();const key=p.instanceId||p.id||(drv+":"+idx);const hasW=Boolean(Array.isArray(p.usageLimits?.windows)&&p.usageLimits.windows.some(w=>w&&w.id!=="custom_api"&&Number.isFinite(w.usedPercent))&&!p.usageLimits.unavailable);const hasG=Boolean(p.usageLimits?.geminiQuotaWindows?.length);const isFail=Boolean(p.enabled!==!1&&p.usageLimits?.unavailable?.reason==="probeFailed");if(p.enabled===!1||p.auth?.status==="unauthenticated"||isFail){__T3_LAST_QUOTA_CACHE.delete(key);return p}const prev=__T3_LAST_QUOTA_CACHE.get(key);if(hasW||hasG){let nextUl=p.usageLimits;if((drv==="codex"||drv==="openai")&&hasW&&prev&&tNow-prev.savedAt<=GRACE_MS&&Array.isArray(prev.usageLimits?.windows)){const isWk=w=>Boolean(w&&(w.kind==="weekly"||/7[- ]?day|7d|weekly|每周/i.test(String(w.label||""))));if(!nextUl.windows.some(isWk)){const cachedWk=prev.usageLimits.windows.find(isWk);const expMs=cachedWk?.resetsAt?Date.parse(cachedWk.resetsAt):NaN;if(cachedWk&&Number.isFinite(cachedWk.usedPercent)&&(!Number.isFinite(expMs)||expMs>tNow)){nextUl={...nextUl,windows:[...nextUl.windows,cachedWk]}}}}__T3_LAST_QUOTA_CACHE.set(key,{usageLimits:nextUl,savedAt:tNow});return nextUl===p.usageLimits?p:{...p,usageLimits:nextUl}}if(prev&&tNow-prev.savedAt<=GRACE_MS)return{...p,usageLimits:prev.usageLimits};return p})}
function __T3RollNum({value,suffix=""}){if(value==null||value==="")return null;const s=typeof value==="number"&&Number.isFinite(value)?String(Math.round(value)):String(value),len=s.length;return(0,${jsxNs}.jsxs)("span",{className:"t3-roll-num","aria-label":s+suffix,children:[Array.from(s).map((ch,i)=>{const d=ch.charCodeAt(0)-48;return d>=0&&d<=9?(0,${jsxNs}.jsx)("span",{className:"t3-roll-col","aria-hidden":!0,children:(0,${jsxNs}.jsx)("span",{className:"t3-roll-strip",style:{transform:"translateY(-"+d*10+"%)"},children:__T3_DIGITS.map(n=>(0,${jsxNs}.jsx)("span",{className:"t3-roll-dig",children:n},n))})},"d"+(len-1-i)):(0,${jsxNs}.jsx)("span",{className:"t3-roll-ch","aria-hidden":!0,children:ch},"c"+i)}),suffix?(0,${jsxNs}.jsx)("span",{className:"t3-roll-sfx","aria-hidden":!0,children:suffix}):null]})}
function __T3WarnIcon({size=13}){return(0,${jsxNs}.jsxs)("svg",{width:size,height:size,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:"1.85",strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,className:"shrink-0",children:[(0,${jsxNs}.jsx)("path",{d:"M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"}),(0,${jsxNs}.jsx)("line",{x1:"12",y1:"9",x2:"12",y2:"13"}),(0,${jsxNs}.jsx)("line",{x1:"12",y1:"17",x2:"12.01",y2:"17"})]})}
function __T3WatchArc({remaining,tone,size=15}){const r=5.6,c=2*Math.PI*r,l=Math.max(0,Math.min(100,Number.isFinite(remaining)?remaining:0)),off=c*(1-l/100),ang=((l/100)*360-90)*(Math.PI/180),cx=8+r*Math.cos(ang),cy=8+r*Math.sin(ang);const stroke=tone==="danger"?"#ef4444":tone==="warn"?"#f59e0b":"#10b981";return(0,${jsxNs}.jsxs)("svg",{width:size,height:size,viewBox:"0 0 16 16",fill:"none","aria-hidden":!0,className:"shrink-0",children:[(0,${jsxNs}.jsx)("circle",{cx:"8",cy:"8",r:r,stroke:"currentColor",strokeWidth:"1.9",opacity:"0.16"}),l>0?(0,${jsxNs}.jsxs)(${jsxNs}.Fragment,{children:[(0,${jsxNs}.jsx)("circle",{cx:"8",cy:"8",r:r,stroke:stroke,strokeWidth:"1.9",strokeLinecap:"round",strokeDasharray:c,strokeDashoffset:off,transform:"rotate(-90 8 8)"}),(0,${jsxNs}.jsx)("circle",{cx:cx,cy:cy,r:"1.5",fill:"var(--background)",stroke:"var(--foreground)",strokeWidth:"0.95"})]}):null]})}
function __T3ComposerTelemetryStrip({threadRef,threadDetail,usage,providers,providerInstanceId,activeModel,runs,activeThread,isWorking}){const showUsed=__t3UseShowUsed();const[now,setNow]=(0,${reactNs}.useState)(()=>Date.now());const[,setTick]=(0,${reactNs}.useState)(0);const refKey=threadRef&&threadRef.environmentId&&threadRef.threadId?threadRef.environmentId+"::"+threadRef.threadId:"";(0,${reactNs}.useEffect)(()=>{const uMin=globalThis.__t3QuotaUi?.subscribeMinute?.(ts=>setNow(ts));const id=uMin?null:setInterval(()=>setNow(Date.now()),60000);const u1=globalThis.__t3QuotaUi?.subscribe?.(()=>setTick(x=>x+1));const u2=globalThis.__t3QuotaUi?.subscribeComposerLive?.(k=>{if(!k||!refKey||k===refKey)setTick(x=>x+1)});return()=>{if(typeof uMin==="function")uMin();if(id)clearInterval(id);if(typeof u1==="function")u1();if(typeof u2==="function")u2()}},[refKey]);const qApi=globalThis.__t3QuotaUi;const live=qApi?.getComposerLive?.(threadRef)||null;const effDetail=live?live.threadDetail:threadDetail;const effUsage=live?live.contextWindow:usage;const effEnvId=threadRef?.environmentId||activeThread?.environmentId||null;const effProviders=__t3StabilizeQuotaProviders(__t3UseLiveProviders(effEnvId,null,live?live.providers:providers),now);const effProvId=live?live.providerInstanceId:providerInstanceId;const effModel=(live&&live.activeModel)||activeModel;const tel=(0,${reactNs}.useMemo)(()=>{if(effDetail&&threadRef&&globalThis.__t3QuotaUi?.publishThreadTelemetry){return globalThis.__t3QuotaUi.publishThreadTelemetry(threadRef,effDetail)}return null},[threadRef,effDetail]);const zh=qApi?qApi.isZh():!0;const hasWins=p=>Boolean(p&&Array.isArray(p.usageLimits?.windows)&&p.usageLimits.windows.some(w=>w&&w.id!=="custom_api"&&Number.isFinite(w.usedPercent))&&!p.usageLimits.unavailable);const isProbeFail=p=>Boolean(p&&p.enabled!==!1&&p.usageLimits?.unavailable?.reason==="probeFailed");const allQuotaProvs=Array.isArray(effProviders)?effProviders.filter(hasWins):[];const orderedProvs=allQuotaProvs.slice().sort((a,b)=>(a.instanceId===effProvId?0:1)-(b.instanceId===effProvId?0:1));const failProvs=Array.isArray(effProviders)?effProviders.filter(p=>isProbeFail(p)&&(p.instanceId===effProvId||/antigravity/i.test(String(p.driverKind||p.driver||p.provider||"")))).sort((a,b)=>(a.instanceId===effProvId?0:1)-(b.instanceId===effProvId?0:1)):[];const multiProv=(orderedProvs.length+failProvs.length)>1;const driverTotals={};const stableIdxMap=new Map();for(const p of allQuotaProvs){const dk=String(p.driverKind||p.driver||p.provider||"other");driverTotals[dk]=(driverTotals[dk]||0)+1;stableIdxMap.set(p,driverTotals[dk])}const shortNameFor=(dk,p)=>{return /antigravity/i.test(dk)?"AG":/claude/i.test(dk)?"Claude":/codex|openai/i.test(dk)?"Codex":/cursor/i.test(dk)?"Cursor":/grok|xai/i.test(dk)?"Grok":/gemini/i.test(dk)?"Gemini":String(p.displayName||dk).split(/\\s+/)[0].slice(0,8)};const provItems=orderedProvs.map((p,pIdx)=>{const dk=String(p.driverKind||p.driver||p.provider||"other");const idx=stableIdxMap.get(p)||1,total=driverTotals[dk];const isCur=p.instanceId===effProvId;const split=qApi?.splitProviderWindows?qApi.splitProviderWindows(p,isCur?effModel:null,multiProv?1:2):{inline:[],sibling:[],overflowCount:0};const base=shortNameFor(dk,p);const pShort=total>1?base+idx:base;return{prov:p,key:p.instanceId||p.id||(dk+":"+pIdx),isCur,dk,pShort,total,topWins:split.inline,overflowCount:split.overflowCount}}).filter(it=>it.topWins.length>0);const failItems=failProvs.map((p,pIdx)=>{const dk=String(p.driverKind||p.driver||p.provider||"other");const diag=qApi?.formatProbeFailure?qApi.formatProbeFailure(p.usageLimits?.unavailable,zh):{shortTag:zh?"读取失败":"failed",title:zh?"配额查询失败":"Quota probe failed",detail:String(p.usageLimits?.unavailable?.message||"")};return{prov:p,key:"fail:"+(p.instanceId||p.id||(dk+":"+pIdx)),pShort:shortNameFor(dk,p),diag}});const cs=effUsage&&qApi?.computeContextSplit?qApi.computeContextSplit(effUsage,tel):{maxTok:effUsage?.maxTokens>0?effUsage.maxTokens:null,usedTok:effUsage?.usedTokens??0,usedPct:Number.isFinite(effUsage?.usedPercentage)?Math.round(effUsage.usedPercentage):null,lt:tel?.latestWithCache||tel?.latest||null,cachedTok:0,uncachedTok:effUsage?.usedTokens??0};const{maxTok,usedTok,usedPct,cachedTok,uncachedTok}=cs;const liveTtft=isWorking&&tel?.latest?.ttftMs!=null?tel.latest.ttftMs:null;if(!effUsage&&provItems.length===0&&failItems.length===0&&liveTtft===null)return isWorking?(0,${jsxNs}.jsx)("div",{"data-slot":"composer-telemetry-strip","data-quota-ui-managed":"true","data-t3-working":"true",style:{display:"none"}}):null;const openLimits=()=>{try{const raw=window.localStorage.getItem("usage-page-preferences:v1");const pref=raw?JSON.parse(raw):{};pref.tab="limits";window.localStorage.setItem("usage-page-preferences:v1",JSON.stringify(pref))}catch{}const link=document.querySelector('a[href="/usage"], a[href*="/usage"]');if(link)link.click()};const usedShort=effUsage?(qApi?.fmtCompactTok?.(usedTok,!0)||""):"";const maxShort=maxTok?(qApi?.fmtCompactTok?.(maxTok,!0)||""):"";const ctxBtnCls="t3-tel-btn"+(usedPct!==null&&usedPct>=90?" t3-tel-btn-danger":usedPct!==null&&usedPct>=80?" t3-tel-btn-warn":"");return(0,${jsxNs}.jsxs)("div",{"data-slot":"composer-telemetry-strip","data-quota-ui-managed":"true","data-t3-working":isWorking?"true":"false",className:"t3-tel-strip",children:[(0,${jsxNs}.jsxs)("div",{className:"t3-tel-group",children:[effUsage?(0,${jsxNs}.jsxs)("span",{className:ctxBtnCls,style:{cursor:"default"},children:[(0,${jsxNs}.jsx)("span",{style:{opacity:0.72},children:zh?"上下文":"Ctx"}),(0,${jsxNs}.jsxs)("span",{className:"t3-tel-mini-bar",children:[maxTok&&cachedTok>0?(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-seg-cached",style:{width:Math.min(100,(cachedTok/maxTok)*100)+"%"}}):null,maxTok&&uncachedTok>0?(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-seg-uncached",style:{width:Math.min(100,(uncachedTok/maxTok)*100)+"%"}}):null,!maxTok&&usedPct!==null?(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-seg-uncached",style:{width:usedPct+"%"}}):null]}),usedShort?(0,${jsxNs}.jsx)("span",{style:{opacity:0.65},children:maxShort?usedShort+"/"+maxShort:usedShort}):null,usedPct!==null?(0,${jsxNs}.jsx)("span",{style:{color:usedPct>=90?"#ef4444":usedPct>=80?"#f59e0b":"var(--v9-fg)",fontWeight:600},children:(0,${jsxNs}.jsx)(__T3RollNum,{value:usedPct,suffix:"%"})}):null]}):null,liveTtft!==null?(0,${jsxNs}.jsxs)("span",{className:"t3-tel-btn t3-tel-working-pill",style:{cursor:"default"},children:[(0,${jsxNs}.jsx)("span",{className:"t3-shimmer-text",children:"TTFT"}),(0,${jsxNs}.jsx)("span",{className:"t3-shimmer-text",children:qApi?.fmtDurationMs?.(liveTtft)})]}):null]}),(0,${jsxNs}.jsxs)("div",{className:"t3-tel-group t3-tel-group-scroll",children:[provItems.map(item=>(0,${jsxNs}.jsxs)("span",{className:"t3-tel-btn",style:{cursor:"default"},title:item.prov.displayName||item.pShort,children:[item.topWins.map((w,idx)=>{const g=qApi?.computeWindowGauge?.(w,now)||{remaining:Math.round(100-w.usedPercent),tone:"ok",paceTone:"neutral",shortTag:w.label};const fill=__t3QuotaFill(g.remaining,showUsed);const displayTag=multiProv?(/antigravity/i.test(item.dk)&&/^(gemini|claude|gpt)/i.test(String(w.label||""))?(item.total>1?item.pShort+" "+g.shortTag:g.shortTag):item.pShort):g.shortTag;return(0,${jsxNs}.jsxs)("span",{className:"inline-flex items-center gap-1",title:displayTag+" · "+__t3QuotaHint(g,zh,showUsed),children:[idx>0?(0,${jsxNs}.jsx)("span",{style:{opacity:0.35},children:"·"}):null,(0,${jsxNs}.jsx)(__T3WatchArc,{remaining:fill,tone:g.tone,size:15}),(0,${jsxNs}.jsx)("span",{style:{opacity:0.72},children:displayTag}),(0,${jsxNs}.jsx)("span",{className:g.tone==="danger"?"t3-q-danger":g.tone==="warn"?"t3-q-warn":"",style:{fontWeight:600,color:g.tone==="ok"?"var(--v9-fg)":void 0},children:(0,${jsxNs}.jsx)(__T3RollNum,{value:fill,suffix:"%"})})]},w.id||idx)}),!multiProv&&item.overflowCount>0?(0,${jsxNs}.jsx)("span",{style:{opacity:0.55},children:"+"+item.overflowCount}):null]},item.key)),failItems.map(item=>(0,${jsxNs}.jsxs)("button",{type:"button",className:"t3-tel-btn t3-tel-btn-warn",title:(item.prov.displayName||item.pShort)+" — "+item.diag.title+"\\n"+item.diag.detail,onClick:openLimits,children:[(0,${jsxNs}.jsx)(__T3WarnIcon,{size:12}),(0,${jsxNs}.jsx)("span",{style:{opacity:0.8},children:item.pShort}),(0,${jsxNs}.jsx)("span",{style:{fontWeight:600},children:item.diag.shortTag})]},item.key))]})]})}
function __T3LedQuotaSidebar(props){const{providerInstanceId,providers,activeModel,model,environmentId,threadId,cwd,Fallback}=props;const showUsed=__t3UseShowUsed();const[now,setNow]=(0,${reactNs}.useState)(()=>Date.now());const[,setTick]=(0,${reactNs}.useState)(0);const refKey=environmentId&&threadId?environmentId+"::"+threadId:"";(0,${reactNs}.useEffect)(()=>{const uMin=globalThis.__t3QuotaUi?.subscribeMinute?.(ts=>setNow(ts));const id=uMin?null:setInterval(()=>setNow(Date.now()),60000);const u=globalThis.__t3QuotaUi?.subscribe?.(()=>setTick(x=>x+1));const u2=globalThis.__t3QuotaUi?.subscribeComposerLive?.(k=>{if(!k||!refKey||k===refKey)setTick(x=>x+1)});return()=>{if(typeof uMin==="function")uMin();if(id)clearInterval(id);if(typeof u==="function")u();if(typeof u2==="function")u2()}},[refKey]);const qApi=globalThis.__t3QuotaUi;const zh=qApi?qApi.isZh():!0;const live=refKey?qApi?.getComposerLive?.({environmentId,threadId}):null;const baseProviders=Array.isArray(live?.providers)&&live.providers.length>0?live.providers:providers;const effProviders=__t3UseLiveProviders(environmentId,cwd,baseProviders);const effProvId=(live&&live.providerInstanceId)||providerInstanceId;const effActiveModel=(live&&live.activeModel)||activeModel||model||null;const stabProvs=__t3StabilizeQuotaProviders(effProviders,now);const hasWins=p=>Boolean(p&&Array.isArray(p.usageLimits?.windows)&&p.usageLimits.windows.some(w=>w&&w.id!=="custom_api"&&Number.isFinite(w.usedPercent))&&!p.usageLimits.unavailable);const isProbeFail=p=>Boolean(p&&p.enabled!==!1&&p.usageLimits?.unavailable?.reason==="probeFailed");const allQuotaProvs=stabProvs.filter(p=>hasWins(p)||p?.usageLimits?.geminiQuotaWindows?.length);const failProvs=stabProvs.filter(p=>isProbeFail(p)&&!p.usageLimits?.geminiQuotaWindows?.length).sort((a,b)=>(a.instanceId===effProvId?0:1)-(b.instanceId===effProvId?0:1));if(allQuotaProvs.length===0&&failProvs.length===0)return Fallback?(0,${jsxNs}.jsx)(Fallback,{...props}):null;const orderedProvs=allQuotaProvs.slice().sort((a,b)=>(a.instanceId===effProvId?0:1)-(b.instanceId===effProvId?0:1));const cells=[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19];const openLimits=()=>{try{const raw=window.localStorage.getItem("usage-page-preferences:v1");const pref=raw?JSON.parse(raw):{};pref.tab="limits";window.localStorage.setItem("usage-page-preferences:v1",JSON.stringify(pref))}catch{}const link=document.querySelector('a[href="/usage"], a[href*="/usage"]');if(link)link.click()};return(0,${jsxNs}.jsxs)("section",{className:"t3-tel-section","data-thread-details-telemetry":"usage","data-quota-ui-managed":"true",children:[orderedProvs.map((prov,pIdx)=>{const isCur=prov.instanceId===effProvId;const mdl=isCur?effActiveModel:null;const split=qApi?.splitSidebarWindows?.(prov,mdl,isCur?2:1);if(!split?.inline.length)return null;const provTitle=prov?.displayName||prov?.driver||"";const mdlShort=mdl?String(mdl).split("/").pop():"";const planLabel=prov?.auth?.label||"";const headerText=mdlShort?provTitle+" · "+mdlShort:provTitle;return(0,${jsxNs}.jsxs)("div",{className:"t3-tel-prov-block",children:[(0,${jsxNs}.jsxs)("div",{className:"flex items-center justify-between gap-2 text-xs",children:[(0,${jsxNs}.jsx)("span",{className:"truncate font-semibold text-foreground",title:headerText,children:headerText}),(0,${jsxNs}.jsx)("button",{type:"button",className:"shrink-0 text-2xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors",onClick:openLimits,title:zh?"打开完整配额面板":"Open full limits panel",children:planLabel||(zh?"完整面板":"Limits")})]}),split.inline.map(group=>(0,${jsxNs}.jsx)("div",{
  className:"t3-tel-card",
  children:group.map(w=>{
    const g=qApi?.computeWindowGauge?.(w,now)||{remaining:Math.round(100-w.usedPercent),timeRemaining:null,tone:"ok"};
    const fill=__t3QuotaFill(g.remaining,showUsed);
    const ledCls=g.tone==="danger"?"t3-tel-led-danger":g.tone==="warn"?"t3-tel-led-warn":"t3-tel-led-ok";
    const drvKey=String(prov?.driver||prov?.driverKind||prov?.provider||"").toLowerCase();
    const isCodexProv=drvKey==="codex"||drvKey==="openai";
    const rawLbl=w.label||w.kind||w.id||"";
    const lbl=isCodexProv&&(w.kind==="session"||w.windowDurationMins===300)&&/^(session|当前会话)$/i.test(String(rawLbl).trim())?(zh?"5 小时额度":"5-hour"):(qApi?.translateWindowLabel?.(rawLbl)||w.label||w.id);
    const resetTxt=g.resetsInMs>0?(zh?qApi.fmtDurLong(g.resetsInMs)+"后重置":"Resets in "+qApi.fmtDurLong(g.resetsInMs)):"";
    const marker=g.timeRemaining!==null&&group!==prov.usageLimits.geminiQuotaWindows?__t3QuotaFill(g.timeRemaining,showUsed):null;
    const hint=__t3QuotaHint(g,zh,showUsed)+(marker===null?"":(zh?(showUsed?" · 时间已过 ":" · 时间剩余 "):(showUsed?" · Time elapsed ":" · Time left "))+marker+"%");
    return(0,${jsxNs}.jsxs)("div",{className:"t3-tel-window",title:hint,children:[
      (0,${jsxNs}.jsxs)("div",{className:"flex items-center justify-between gap-2",children:[
        (0,${jsxNs}.jsxs)("div",{className:"flex min-w-0 items-center gap-1.5",children:[
          (0,${jsxNs}.jsx)(__T3WatchArc,{remaining:fill,tone:g.tone,size:18}),
          (0,${jsxNs}.jsx)("span",{className:"truncate text-xs font-medium text-foreground",children:lbl})]}),
        (0,${jsxNs}.jsx)("span",{className:"inline-flex items-center shrink-0 font-mono text-sm font-semibold "+(g.tone==="danger"?"t3-q-danger":g.tone==="warn"?"t3-q-warn":"text-foreground"),children:(0,${jsxNs}.jsx)(__T3RollNum,{value:fill,suffix:"%"})})]}),
      (0,${jsxNs}.jsxs)("div",{className:"t3-tel-led-row","aria-hidden":!0,children:[
        cells.map(i=>{const th=i*5,full=fill>=th+5,half=!full&&fill>th;return(0,${jsxNs}.jsx)("span",{className:"t3-tel-led-cell"+(full?" "+ledCls:half?" "+ledCls+" t3-tel-led-half":""),style:{"--led-i":i}},i)}),
        marker!==null?(0,${jsxNs}.jsx)("span",{className:"t3-tel-pace-needle",style:{left:marker+"%"}}):null]}),
      (0,${jsxNs}.jsxs)("div",{className:"flex items-center justify-between gap-2 text-2xs text-muted-foreground",children:[
        (0,${jsxNs}.jsx)("span",{className:"truncate",children:resetTxt}),
        g.paceTone==="fast"?(0,${jsxNs}.jsx)("span",{className:"t3-tel-rate",children:zh?"消耗偏快":"Fast pace"}):null]})
    ]},w.id||lbl)
  })
},group[0].id)),split.sibling.length>0?(0,${jsxNs}.jsxs)("div",{className:"mt-1 flex flex-col gap-1.5",children:[(0,${jsxNs}.jsx)("div",{className:"text-2xs text-muted-foreground/80",children:/antigravity/i.test(String(prov?.driver||prov?.driverKind||""))?(zh?"其他模型配额池":"Other model pools"):(zh?"其他额度窗口":"Other quota windows")}),split.sibling.map(w=>{const g=qApi?.computeWindowGauge?.(w,now)||{remaining:Math.round(100-w.usedPercent),tone:"ok"};const fill=__t3QuotaFill(g.remaining,showUsed);const lbl=qApi?.translateWindowLabel?qApi.translateWindowLabel(w.label||w.kind||w.id||""):(w.label||w.id);return(0,${jsxNs}.jsxs)("div",{className:"t3-tel-sib-row",title:__t3QuotaHint(g,zh,showUsed),children:[(0,${jsxNs}.jsx)("span",{className:"truncate text-muted-foreground",title:lbl,children:lbl}),(0,${jsxNs}.jsx)("span",{className:"t3-tel-sib-bar",children:(0,${jsxNs}.jsx)("span",{style:{display:"block",height:"100%",borderRadius:"999px",width:Math.max(0,Math.min(100,fill))+"%",background:g.tone==="danger"?"#ef4444":g.tone==="warn"?"#f59e0b":"color-mix(in oklab, var(--foreground) 72%, transparent)"}})}),(0,${jsxNs}.jsx)("span",{className:"text-right font-mono font-medium text-foreground",children:(0,${jsxNs}.jsx)(__T3RollNum,{value:fill,suffix:"%"})})]},w.id||lbl)})]}):null]},prov.instanceId||prov.id||pIdx)}),failProvs.map((prov,pIdx)=>{const provTitle=prov?.displayName||prov?.driver||"";const diag=qApi?.formatProbeFailure?qApi.formatProbeFailure(prov.usageLimits?.unavailable,zh):{title:zh?"配额查询失败":"Quota probe failed",detail:String(prov.usageLimits?.unavailable?.message||"")};return(0,${jsxNs}.jsxs)("div",{className:"t3-tel-prov-block",children:[(0,${jsxNs}.jsxs)("div",{className:"flex items-center justify-between gap-2 text-xs",children:[(0,${jsxNs}.jsx)("span",{className:"truncate font-semibold text-foreground",title:provTitle,children:provTitle}),(0,${jsxNs}.jsx)("button",{type:"button",className:"shrink-0 text-2xs text-muted-foreground hover:text-foreground cursor-pointer transition-colors",onClick:openLimits,title:zh?"打开完整配额面板":"Open full limits panel",children:zh?"完整面板":"Limits"})]}),(0,${jsxNs}.jsxs)("div",{className:"t3-tel-card t3-tel-diag-card",children:[(0,${jsxNs}.jsxs)("div",{className:"t3-tel-diag-title inline-flex items-center gap-1.5",children:[(0,${jsxNs}.jsx)(__T3WarnIcon,{size:13}),(0,${jsxNs}.jsx)("span",{children:diag.title})]}),(0,${jsxNs}.jsx)("div",{className:"t3-tel-diag-detail",children:diag.detail})]})]},"fail:"+(prov.instanceId||prov.id||pIdx))})]})}
function __T3ContextBreakdownSidebar({usage,environmentId,threadId}){const[,setTick]=(0,${reactNs}.useState)(0);const refKey=environmentId&&threadId?environmentId+"::"+threadId:"";(0,${reactNs}.useEffect)(()=>{const u1=globalThis.__t3QuotaUi?.subscribe?.(()=>setTick(x=>x+1));const u2=globalThis.__t3QuotaUi?.subscribeTelemetry?.(k=>{if(!k||!refKey||k===refKey)setTick(x=>x+1)});return()=>{if(typeof u1==="function")u1();if(typeof u2==="function")u2()}},[refKey]);const qApi=globalThis.__t3QuotaUi;const tel=qApi?.getThreadTelemetry?.(environmentId,threadId)||null;const avgTps=tel?.sessionAvgGenerationTps??null;if(!usage&&avgTps===null)return null;const zh=qApi?qApi.isZh():!0;const cs=usage?(qApi?.computeContextSplit?qApi.computeContextSplit(usage,tel):{maxTok:usage.maxTokens>0?usage.maxTokens:null,usedTok:usage.usedTokens||0,usedPct:null,lt:null,cachedTok:0,uncachedTok:usage.usedTokens||0,bufTok:0,freeTok:null,pct:()=>0,fmtPct:()=>""}):null;const maxTok=cs?cs.maxTok:null,usedTok=cs?cs.usedTok:0,usedPct=cs?cs.usedPct:null,lt=cs?cs.lt:(tel?.latestWithCache||tel?.latest||null),cachedTok=cs?cs.cachedTok:0,uncachedTok=cs?cs.uncachedTok:0,bufTok=cs?cs.bufTok:0,freeTok=cs?cs.freeTok:null,pct=cs?cs.pct:()=>0,fmtPct=cs?cs.fmtPct:()=>"";const cachePct=tel?.sessionCacheHitPercent??lt?.cacheHitPercent??null;const latestMiss=lt&&lt.cacheHitPercent!==null?Math.max(0,Math.round(100-lt.cacheHitPercent)):null;const fmtNum=v=>qApi?.fmtTpsNum?qApi.fmtTpsNum(v):(Number.isFinite(v)&&v>0?(v>=10?String(Math.round(v)):v.toFixed(1)):"");const avgTpsNum=avgTps!==null?fmtNum(avgTps):"";const speedTurns=tel?.sessionSpeedTurnCount||0;const latestSpeedTps=tel?.latestWithSpeed?.generationTps??null;const latestTpsNum=latestSpeedTps!==null?fmtNum(latestSpeedTps):"";const minTpsNum=tel?.sessionMinGenerationTps!=null?fmtNum(tel.sessionMinGenerationTps):"";const maxTpsNum=tel?.sessionMaxGenerationTps!=null?fmtNum(tel.sessionMaxGenerationTps):"";const showRange=Boolean(speedTurns>=2&&minTpsNum&&maxTpsNum&&minTpsNum!==maxTpsNum);const avgE2eTps=tel?.sessionAvgEndToEndTps??null;const e2eTpsNum=avgE2eTps!==null?fmtNum(avgE2eTps):"";const showE2e=Boolean(e2eTpsNum&&avgTps!==null&&Math.abs(avgTps-avgE2eTps)>=1);const avgTtftStr=tel?.sessionAvgTtftMs!=null?(qApi?.fmtDurationMs?.(tel.sessionAvgTtftMs)||""):"";const outShort=qApi?.fmtCompactTok?.(tel?.sessionTotalOutputTokens||0,!0)||"0";const genDurShort=qApi?.fmtDurationMs?.(tel?.sessionTotalGenMs||0)||"0s";const turnCount=tel?.turnCount||0;const toolCallCount=tel?.toolCallCount||0;const skillCount=tel?.skillCount||0;const hasSpeedRows=Boolean((speedTurns>=2&&latestTpsNum)||showRange||showE2e||avgTtftStr);const footTxt=avgTpsNum?(turnCount>0||skillCount>0?(zh?[turnCount>0?turnCount+" 轮对话":null,speedTurns>0&&speedTurns!==turnCount?speedTurns+" 次有效生成":null,skillCount>0?skillCount+" 个技能":null].filter(Boolean).join(" · "):[turnCount>0?turnCount+(turnCount===1?" turn":" turns"):null,speedTurns>0&&speedTurns!==turnCount?speedTurns+" gens":null,skillCount>0?skillCount+(skillCount===1?" skill":" skills"):null].filter(Boolean).join(" · ")):""):(tel&&(turnCount>0||toolCallCount>0)?(zh?(turnCount+" 轮对话 · "+toolCallCount+" 次工具"+(skillCount>0?" · "+skillCount+" 个技能":"")):(turnCount+" turns · "+toolCallCount+" tools"+(skillCount>0?" · "+skillCount+" skills":""))):"");const rows=usage?[cachedTok>0?{cls:"t3-tel-ctx-seg-cached",lbl:zh?"已缓存上下文":"Cached context",val:qApi?.fmtCompactTok?.(cachedTok,!0),p:fmtPct(cachedTok)}:null,uncachedTok>0?{cls:"t3-tel-ctx-seg-uncached",lbl:zh?"未缓存上下文":"Uncached context",val:qApi?.fmtCompactTok?.(uncachedTok,!0),p:fmtPct(uncachedTok)}:null,bufTok>0?{cls:"t3-tel-ctx-seg-buf",lbl:zh?"自动压缩缓冲":"Autocompact buffer",val:qApi?.fmtCompactTok?.(bufTok,!0),p:fmtPct(bufTok)}:null,freeTok!==null?{cls:"",lbl:zh?"剩余空间":"Free space",val:qApi?.fmtCompactTok?.(freeTok,!0),p:fmtPct(freeTok)}:null].filter(Boolean):[];return(0,${jsxNs}.jsxs)("section",{className:"t3-tel-section","data-thread-details-telemetry":"context","data-quota-ui-managed":"true",children:[usage?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-ctx-card",children:[(0,${jsxNs}.jsxs)("div",{className:"flex items-center justify-between gap-2",children:[(0,${jsxNs}.jsx)("span",{className:"text-xs font-medium text-muted-foreground",children:zh?"上下文":"Context"}),(0,${jsxNs}.jsx)("span",{className:"font-mono text-2xs text-muted-foreground",children:(qApi?.fmtCompactTok?.(usedTok,!0)||"0")+(maxTok?" / "+(qApi?.fmtCompactTok?.(maxTok,!0)||""):"")})]}),(0,${jsxNs}.jsxs)("div",{className:"flex items-baseline justify-between gap-2",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-big-pct "+(usedPct>=90?"t3-q-danger":usedPct>=80?"t3-q-warn":"text-foreground"),children:usedPct!==null?(0,${jsxNs}.jsx)(__T3RollNum,{value:usedPct,suffix:"%"}):(qApi?.fmtCompactTok?.(usedTok,!0)||"0")}),cachePct!==null?(0,${jsxNs}.jsx)("span",{className:"t3-tel-cache-pill",title:latestMiss!==null?(latestMiss+(zh?"% 未命中":"% miss")):void 0,children:(zh?"命中 ":"Hit ")+Math.round(cachePct)+"%"}):null]}),(0,${jsxNs}.jsxs)("div",{className:"t3-tel-ctx-bar",children:[cachedTok>0?(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-seg-cached",style:{width:pct(cachedTok)+"%"}}):null,uncachedTok>0?(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-seg-uncached",style:{width:pct(uncachedTok)+"%"}}):null,bufTok>0?(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-seg-buf",style:{width:pct(bufTok)+"%",marginLeft:"auto"}}):null]}),(0,${jsxNs}.jsx)("div",{className:"flex flex-col gap-1",children:rows.map((r,idx)=>(0,${jsxNs}.jsxs)("div",{className:"t3-tel-ctx-row",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-ctx-dot "+r.cls,style:r.cls?void 0:{background:"color-mix(in oklab, var(--foreground) 16%, transparent)"}}),(0,${jsxNs}.jsx)("span",{className:"truncate text-muted-foreground",children:r.lbl}),(0,${jsxNs}.jsx)("span",{className:"font-mono text-foreground font-medium",children:r.val}),(0,${jsxNs}.jsx)("span",{className:"font-mono text-muted-foreground text-right",children:r.p})]},idx))})]}):null,avgTpsNum?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-card",children:[(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-head","data-thread-details-metric":"avg-tps",children:[(0,${jsxNs}.jsx)("span",{className:"text-xs font-medium text-muted-foreground",children:zh?"平均速度":"Avg speed"}),(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-val inline-flex items-baseline font-mono tabular-nums",children:(0,${jsxNs}.jsxs)("span",{className:"t3-tel-speed-num-wrap inline-flex items-baseline",children:[(0,${jsxNs}.jsx)("span",{className:"text-foreground font-semibold t3-tel-speed-big",children:(0,${jsxNs}.jsx)(__T3RollNum,{value:avgTpsNum})}),(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-unit",children:"tok/s"})]})})]}),(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-detail","data-thread-details-metric":"avg-tps-detail",children:[hasSpeedRows?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-detail-list",children:[speedTurns>=2&&latestTpsNum?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-detail-row",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-k",children:zh?"最近一轮":"Latest turn"}),(0,${jsxNs}.jsxs)("span",{className:"t3-tel-speed-detail-v",children:[latestTpsNum,(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-u",children:" tok/s"})]})]}):null,showRange?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-detail-row",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-k",children:zh?"速度区间":"Range"}),(0,${jsxNs}.jsxs)("span",{className:"t3-tel-speed-detail-v",children:[minTpsNum+"–"+maxTpsNum,(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-u",children:" tok/s"})]})]}):null,showE2e?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-detail-row",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-k",children:zh?"端到端均速":"End-to-end avg"}),(0,${jsxNs}.jsxs)("span",{className:"t3-tel-speed-detail-v",children:[e2eTpsNum,(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-u",children:" tok/s"})]})]}):null,avgTtftStr?(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-detail-row",title:zh?"平均首字延迟 (TTFT)":"Average Time To First Token (TTFT)",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-k",children:zh?"首字延迟":"Avg TTFT"}),(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-detail-v",children:avgTtftStr})]}):null]}):null,(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-kpi-grid"+(hasSpeedRows?" has-top-border":""),children:[(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-kpi-cell",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-kpi-k",children:zh?"累计输出":"Output"}),(0,${jsxNs}.jsxs)("span",{className:"t3-tel-speed-kpi-v",children:[outShort,(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-kpi-u",children:"tok"})]})]}),(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-kpi-cell",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-kpi-k",children:zh?"生成耗时":"Gen time"}),(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-kpi-v",children:genDurShort})]}),(0,${jsxNs}.jsxs)("div",{className:"t3-tel-speed-kpi-cell",children:[(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-kpi-k",children:toolCallCount>0?(zh?"工具调用":"Tools"):(zh?"有效生成":"Turns")}),(0,${jsxNs}.jsxs)("span",{className:"t3-tel-speed-kpi-v",children:[toolCallCount>0?toolCallCount:speedTurns,zh?(0,${jsxNs}.jsx)("span",{className:"t3-tel-speed-kpi-u",children:toolCallCount>0?"次":"轮"}):null]})]})]})]})]}):null,footTxt?(0,${jsxNs}.jsx)("div",{className:"text-2xs text-muted-foreground/80 px-0.5",children:footTxt}):null]})}`;

    if (out.includes("function __T3ComposerTelemetryStrip(")) {
      out = out.replace(
        /const __T3_DIGITS=\["0","1","2","3","4","5","6","7","8","9"\];[\s\S]*$/,
        () => `${watchArcHelpers}\n`,
      );
    } else {

    const rzHeadMatch = out.match(
      /([A-Za-z0-9_$]+)=\(0,[A-Za-z0-9_$]+\.memo\)\(function\(([A-Za-z0-9_$]+)\)\{let [A-Za-z0-9_$]+=\(0,[A-Za-z0-9_$]+\.c\)\(\d+\),[^;{}]{0,120}?\{composerDraftTarget:[A-Za-z0-9_$]+,[\s\S]{0,300}?routeThreadRef:([A-Za-z0-9_$]+),[\s\S]{0,300}?activeThread:([A-Za-z0-9_$]+),activeThreadRuns:([A-Za-z0-9_$]+),[\s\S]{0,220}?phase:([A-Za-z0-9_$]+),/,
    );
    const formEndMatch =
      out.match(
        /("data-chat-composer-form":[`"']true[`"'],\.\.\.[A-Za-z0-9_$]+,children:\[(?:[A-Za-z0-9_$]+,)+\(0,[A-Za-z0-9_$]+\.jsx\)\([`"']div[`"'],\{className:[`"']relative[`"'],children:\(0,[A-Za-z0-9_$]+\.jsx\)\([A-Za-z0-9_$]+\.Main,[\s\S]{0,650}?\}\)\}\)\}\))(\]\}\)(?:\}\);|,))/,
      ) ||
      out.match(
        /("data-chat-composer-form":[`"']true[`"'],\.\.\.[A-Za-z0-9_$]+,children:\[(?:[A-Za-z0-9_$]+,)+\(0,[A-Za-z0-9_$]+\.jsx\)\([`"']div[`"'],\{className:[`"']relative[`"'],children:\(0,[A-Za-z0-9_$]+\.jsx\)\([`"']div[`"'],\{"data-chat-composer-main-surface":[`"']true[`"'],[\s\S]{0,1150}?\}\)\}\)\}\))(\]\}\)(?:\}\);|,))/,
      ) ||
      out.match(
        /("data-chat-composer-form":[`"']true[`"'],\.\.\.[A-Za-z0-9_$]+,children:\[[A-Za-z0-9_$,]+)(\]\}\)(?:\}\);|,))/,
      );
    const threadDetailMatch = out.match(/activeThreadRuns:([A-Za-z0-9_$]+)\?\.runs\?\?/);
    const usageObjMatch =
      out.match(
        /(usage:\{)(providerInstanceId:[A-Za-z0-9_$]+,(?:[A-Za-z0-9_$]+:[^,}]+,)*providers:[A-Za-z0-9_$]+,sources:[^,}]+,contextWindow:[A-Za-z0-9_$]+\}\}(?:,[A-Za-z0-9_$]+:[A-Za-z0-9_$]+)*\),?\(0,[A-Za-z0-9_$]+\.jsx\)\([A-Za-z0-9_$]+,\{threadKey:[A-Za-z0-9_$]+,environmentId:([A-Za-z0-9_$]+)\.environmentId)/,
      ) ||
      out.match(
        /(usage:\{)(providerInstanceId:[A-Za-z0-9_$]+,(?:[A-Za-z0-9_$]+:[^,}]+,)*sources:[^,}]+,contextWindow:[A-Za-z0-9_$]+\}(?:,[A-Za-z0-9_$]+:[A-Za-z0-9_$]+)*\}\),?\(0,[A-Za-z0-9_$]+\.jsx\)\([A-Za-z0-9_$]+,\{threadKey:[A-Za-z0-9_$]+,environmentId:[A-Za-z0-9_$]+)/,
      );
    if (rzHeadMatch && formEndMatch && threadDetailMatch) {
      const [, rzCompName, rzPropsVar, routeRefVar, activeThreadVar, runsVar, phaseVar] = rzHeadMatch;
      const threadDetailVar = threadDetailMatch[1];
      const rzCallRe = new RegExp(
        `\\(0,${jsxNs.replace(/\$/g, "\\$")}\\.jsx\\)\\(${rzCompName.replace(/\$/g, "\\$")},\\{canOperateThread:`,
      );
      if (rzCallRe.test(out)) {
        // Publish live telemetry/context/provider state unconditionally BEFORE React Compiler's composer memo guard
        // so __T3ComposerTelemetryStrip never gets stuck on cached props when only usage/context updates.
        const rzMemoBlockRe = new RegExp(
          `([,;]\\s*([A-Za-z0-9_$]+);)(?:[A-Za-z0-9_$]+\\[\\d+\\]!==[\\s\\S]{0,6000}?\\?\\(\\2=[A-Za-z0-9_$]+\\?\\(0,${jsxNs.replace(/\$/g, "\\$")}\\.jsx\\)\\(${rzCompName.replace(/\$/g, "\\$")},\\{canOperateThread:[\\s\\S]{0,700}?routeThreadRef:([A-Za-z0-9_$]+),[\\s\\S]{0,220}?activeThread:([A-Za-z0-9_$]+),)`,
        );
        const rzMemoMatch = out.match(rzMemoBlockRe);
        if (rzMemoMatch) {
          const [, declPrefix, , parentRouteRef, parentActiveThread] = rzMemoMatch;
          const repMatch = rzMemoMatch[0].match(/reportedModelSelection:([A-Za-z0-9_$]+),/);
          const repExpr = repMatch ? `||${repMatch[1]}?.model` : "";
          const livePubStmt = `globalThis.__t3QuotaUi?.publishComposerLive?.(${parentRouteRef},{threadDetail:${threadDetailVar},contextWindow:${contextWindowVar},providers:${providersVar},providerInstanceId:${providerInstanceIdVar},activeModel:${parentActiveThread}?.modelSelection?.model${repExpr}||null});`;
          out = out.replace(
            rzMemoMatch[0],
            () => `${declPrefix}${livePubStmt}${rzMemoMatch[0].slice(declPrefix.length)}`,
          );
        }
        out = out.replace(
          rzCallRe,
          () => `(0,${jsxNs}.jsx)(${rzCompName},{t3ThreadDetail:${threadDetailVar},t3ContextWindow:${contextWindowVar},t3Providers:${providersVar},t3ProviderInstanceId:${providerInstanceIdVar},canOperateThread:`,
        );
        // Place telemetry strip BELOW the composer surface (inside form children, after the div.relative composer card)
        out = out.replace(
          formEndMatch[0],
          () => `${formEndMatch[1]},(0,${jsxNs}.jsx)(__T3ComposerTelemetryStrip,{threadRef:${routeRefVar},threadDetail:${rzPropsVar}.t3ThreadDetail,usage:${rzPropsVar}.t3ContextWindow,providers:${rzPropsVar}.t3Providers,providerInstanceId:${rzPropsVar}.t3ProviderInstanceId,activeModel:${activeThreadVar}?.modelSelection?.model||${rzPropsVar}.reportedModelSelection?.model||null,runs:${runsVar},activeThread:${activeThreadVar},isWorking:${phaseVar}==="running"||${phaseVar}==="connecting"})${formEndMatch[2]}`,
        );
        // Attach activeModel (and providers on v0.1.17+) to ChatView usage object so Right Sidebar knows active model pool & providers
        if (usageObjMatch) {
          const threadObjVar = usageObjMatch[3] || rzMemoMatch?.[4];
          const needsProvidersProp = !usageObjMatch[2].includes("providers:");
          const provProp = needsProvidersProp ? `providers:${providersVar},` : "";
          const activeModelProp = threadObjVar ? `activeModel:${threadObjVar}?.modelSelection?.model??null,` : "";
          out = out.replace(
            usageObjMatch[0],
            () => `${usageObjMatch[1]}${activeModelProp}${provProp}${usageObjMatch[2]}`,
          );
        }
        // Upgrade Right Sidebar: v0.1.13 array layout & v0.1.14–0.1.17+ keyed reorderable block map
        out = out.replace(
          /([A-Za-z0-9_$]+)\.usage\?\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{\.\.\.([A-Za-z0-9_$]+)\.usage\}\):null,\1\.context&&\4\.usage\.contextWindow\?\(0,\2\.jsx\)\(([A-Za-z0-9_$]+),\{usage:\4\.usage\.contextWindow\}\):null/,
          (_, visV, jNs, duComp, eArg, _ouComp) =>
            `${visV}.context&&(${eArg}.usage.contextWindow||globalThis.__t3QuotaUi?.getThreadTelemetry?.(${eArg}.environmentId,${eArg}.threadId)?.sessionAvgGenerationTps!=null)?(0,${jNs}.jsx)(__T3ContextBreakdownSidebar,{usage:${eArg}.usage.contextWindow,environmentId:${eArg}.environmentId,threadId:${eArg}.threadId}):null,${visV}.usage?(0,${jNs}.jsx)(__T3LedQuotaSidebar,{...${eArg}.usage,Fallback:${duComp}}):null`,
        );
        out = out.replace(
          /usage:([A-Za-z0-9_$]+)\.usage\?\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{\.\.\.([A-Za-z0-9_$]+)\.usage,environmentId:\4\.environmentId(,cwd:\4\.gitCwd)?\}\):null,context:\1\.context&&\4\.usage\.contextWindow\?\(0,\2\.jsx\)\(([A-Za-z0-9_$]+),\{usage:\4\.usage\.contextWindow\}\):null/,
          (_, visV, jNs, duComp, eArg, cwdTail = "", _ouComp) =>
            `usage:${visV}.usage?(0,${jNs}.jsx)(__T3LedQuotaSidebar,{...${eArg}.usage,environmentId:${eArg}.environmentId,threadId:${eArg}.threadId${cwdTail},Fallback:${duComp}}):null,context:${visV}.context&&(${eArg}.usage.contextWindow||globalThis.__t3QuotaUi?.getThreadTelemetry?.(${eArg}.environmentId,${eArg}.threadId)?.sessionAvgGenerationTps!=null)?(0,${jNs}.jsx)(__T3ContextBreakdownSidebar,{usage:${eArg}.usage.contextWindow,environmentId:${eArg}.environmentId,threadId:${eArg}.threadId}):null`,
        );
        out += `\n${watchArcHelpers}\n`;
      }
    }
    }
  }

  // 3. Keep Right Sidebar "Side chats" & "Lineage" permanently visible across all card densities:
  //    - Glass telemetry ([data-thread-details-telemetry]) adds ~450px inside the scrollable details card;
  //      without excluding it from PM's fixed-height budget, PM prematurely drops density from `full` -> `compact`/`essential`.
  //    - Native `relationships: t==="full" && !e.draftId && (n.lineage||n.sideChats)` unmounted Side chats completely
  //      whenever density dropped (e.g. when opening a Side Chat pane or when telemetry grew taller).
  out = out.replace(
    /(relationships:)[A-Za-z0-9_$]+===[`"']full[`"']&&(!([A-Za-z0-9_$]+)\.draftId&&\(([A-Za-z0-9_$]+)\.lineage\|\|\4\.sideChats\)\?\(0,[A-Za-z0-9_$]+\.jsx\)\([A-Za-z0-9_$]+,\{environmentId:\3\.environmentId,threadId:\3\.threadId,showLineage:\4\.lineage,showSideChats:\4\.sideChats\}\):null)/,
    "$1$2",
  );
  if (!out.includes("[data-thread-details-telemetry]")) {
    out = out.replace(
      /(querySelectorAll\([`"']\[data-thread-relationships-panel\],\s*\[data-thread-side-chats-panel\][^`"']*?)([`"']\))/,
      "$1, [data-thread-details-telemetry]$2",
    );
  }

  return out;
}

// The timeline and composer share these insets. Keep native collision handling while a preview is floating.
export function patchChatLaneBundle(src) {
  return src.replace(
    /(\{container:([\w$]+),preview:([\w$]+),padding:([\w$]+)[^{}]{1,220}?,detailsCard:([\w$]+)=null,[^{}]{0,90}\}\)\{let [^;{}]{1,100}?,[\w$]+=)\5\?\5\.left-32:\2\.width-\4(,([\w$]+)=Math\.max\(0,Math\.min\([^)]{1,60}\)\),[\w$]+=)\(\2\.width-\7\)\/2/,
    (_, start, canvas, preview, padding, card, middle, width) =>
      start + `${card}?${card}.left-(${preview}?32:${padding}):${canvas}.width-${padding}` +
      middle + `((${card}&&!${preview}?${card}.left:${canvas}.width)-${width})/2`,
  );
}

const DESKTOP_NOTIF_MAIN_VERSION = "__t3GlassNotifMainV6";
const DESKTOP_NOTIF_RENDERER_VERSION = "__t3GlassNotifRenV3";
const DESKTOP_NOTIF_SETTINGS_VERSION = "__t3GlassNotifCfgV3";

// Desktop Notification Settings Schema & Hydration Bridge (part of atomic notification patch group)
export function patchNotificationSettingsBundle(src) {
  let out = src;
  if (out.includes("notificationMode:")) {
    out = out.replace(
      /(notificationMode:[A-Za-z0-9_$]+\.pipe\([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\()[`"']off[`"'](\)\)\))/g,
      '$1"notifications-and-sound"$2',
    );
  }
  if (out.includes("persist failed") && !out.includes(DESKTOP_NOTIF_SETTINGS_VERSION)) {
    if (out.includes("__t3NativeSettingsBridge")) return out;
    const fnRe = /(function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\)\{let [A-Za-z0-9_$]+=([A-Za-z0-9_$]+)!==[`"']ready[`"']\|\|[A-Za-z0-9_$]+>0;[\s\S]{0,420}?persist failed[\s\S]{0,80}?\}\)\}\)\})(globalThis\.__t3NativeUpdateSettings=[A-Za-z0-9_$]+;(?:globalThis\.__t3NativeGetSettings=[A-Za-z0-9_$]+;)?)?/;
    out = out.replace(fnRe, (_, fnDef, fnName, patchArg, persistArg, persistFn, readyVar, existingHook = "") => {
      const getFn = fnDef.match(/let [A-Za-z0-9_$]+=([A-Za-z0-9_$]+)\(\);Object\.entries/)?.[1];
      const hydrateFn = fnDef.match(/!==[`"']ready[`"']&&await ([A-Za-z0-9_$]+)\(\)/)?.[1];
      if (!getFn || !hydrateFn || !persistFn || !readyVar) return `${fnDef}${existingHook}`;
      const persistCall = `await ${persistArg}(${getFn}())`;
      if (!fnDef.includes(persistCall)) return `${fnDef}${existingHook}`;
      const patchedFnDef = fnDef.replace(
        persistCall,
        () =>
          `${persistCall},!${persistArg}?.__t3NotifMigrating&&${patchArg}&&Object.prototype.hasOwnProperty.call(${patchArg},"notificationMode")&&(()=>{try{globalThis.localStorage?.setItem("t3-glass:notif-init:v1","1")}catch{}})()`,
      );
      const getAssign = !existingHook.includes("__t3NativeGetSettings")
        ? `globalThis.__t3NativeGetSettings=${getFn};`
        : "";
      const bridgeAssign = `/*${DESKTOP_NOTIF_SETTINGS_VERSION}*/globalThis.__t3NativeSettingsBridge={isReady:()=>${readyVar}==="ready",awaitReady:async()=>{if(${readyVar}!=="ready")await ${hydrateFn}();return ${readyVar}==="ready"},get:${getFn},update:async(__p,__o)=>{let __ok=!1;const __w=async __n=>{await ${persistFn}(__n);__ok=!0};if(__o&&__o.migration)__w.__t3NotifMigrating=!0;await ${fnName}(__p,__w);return __ok}};`;
      return `${patchedFnDef}${existingHook}${getAssign}${bridgeAssign}`;
    });
  }
  return out;
}

// Project Focus Sidebar & Desktop Notifications (default ON for v0.1.16+):
// default boringSidebarEnabled to true, expose native updater hook, & optionally apply notification schema defaults/bridge
export function patchSidebarFocusSettingsBundle(src, opts = {}) {
  const includeNotifications = opts.includeNotifications !== false;
  let out = src;
  if (out.includes("boringSidebarEnabled:")) {
    out = out.replace(
      /(boringSidebarEnabled:[A-Za-z0-9_$]+\.pipe\([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\()!1(\)\)\))/g,
      "$1!0$2",
    );
  }
  if (out.includes("persist failed") && !out.includes("__t3NativeUpdateSettings")) {
    const fnRe = /(function ([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+,[A-Za-z0-9_$]+=[A-Za-z0-9_$]+\)\{let [A-Za-z0-9_$]+=[A-Za-z0-9_$]+!==[`"']ready[`"']\|\|[A-Za-z0-9_$]+>0;[\s\S]{0,420}?persist failed[\s\S]{0,80}?\}\)\}\)\})/;
    out = out.replace(fnRe, (_, fnDef, fnName) => `${fnDef}globalThis.__t3NativeUpdateSettings=${fnName};`);
  }
  if (includeNotifications) {
    out = patchNotificationSettingsBundle(out);
  }
  return out;
}

// Desktop Floating Glass Notification Renderer Hook (main-*.js):
// Route background completion/approval/input/failure events to Electron's focus-safe Glass HUD + auto-resume chime
export function patchMainNotificationBundle(src) {
  if (src.includes(DESKTOP_NOTIF_RENDERER_VERSION)) return src;
  if (src.includes("__t3GlassNotifPatched")) return src;

  const ttMatch = src.match(
    /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let [A-Za-z0-9_$]+=new Map,[A-Za-z0-9_$]+=new Map,[A-Za-z0-9_$]+=0,[A-Za-z0-9_$]+=null,[\s\S]{0,1900}?let\{thread:([A-Za-z0-9_$]+),status:([A-Za-z0-9_$]+)\}=[A-Za-z0-9_$]+;[\s\S]{0,1800}?(if\(!([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\|\|document\.visibilityState===[`"']visible[`"']&&document\.hasFocus\(\)\|\|typeof Notification>[`"']u[`"']\|\|Notification\.permission!==[`"']granted[`"']\)return;(let ([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\(navigator\.platform\),([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),\4\.id\);try\{let [A-Za-z0-9_$]+=new Notification\(([A-Za-z0-9_$]+),\{body:\4\.title,tag:\10\?`\$\{\11\}-\$\{[A-Za-z0-9_$]+\+=1\}`:\11,silent:!0,requireInteraction:([A-Za-z0-9_$]+)===[`"']completion[`"']&&\10\}\);([A-Za-z0-9_$]+)\(\13,\4,[A-Za-z0-9_$]+\),[A-Za-z0-9_$]+\.addEventListener\([`"']click[`"'],\(\)=>\{[A-Za-z0-9_$]+\.close\(\),([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+\)\|\|\(window\.focus\(\),window\.desktopBridge\?\.revealWindow\(\)\.catch\(\(\)=>void 0\),\3\.navigate\(\{to:[`"']\/\$environmentId\/\$threadId[`"'],params:\{environmentId:\13,threadId:\4\.id\}\}\)\)\}\)\}catch\{\}))/,
  );
  if (!ttMatch) return src;

  const clickRe =
    /(let ([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\)\.notificationMode;[\s\S]{0,80}?)(if\(([A-Za-z0-9_$]+)\(\2\)\)\{let ([A-Za-z0-9_$]+)=window\.desktopBridge\?\.onNotificationBadgeClear\(([A-Za-z0-9_$]+)\);window\.addEventListener\([`"']focus[`"'],\7\),([A-Za-z0-9_$]+)\.push\(\(\)=>\{\6\?\.\(\),window\.removeEventListener\([`"']focus[`"'],\7\),\7\(\)\}\)\})/;
  const clickMatch = src.match(clickRe);
  if (!clickMatch) return src;

  const audioRe =
    /(function ([A-Za-z0-9_$]+)\(\)\{if\(typeof AudioContext>[`"']u[`"']\)return;let [A-Za-z0-9_$]+=([A-Za-z0-9_$]+)===void 0;[\s\S]{0,180}?\})(async function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{if\(!\3\|\|\3\.state!==[`"']running[`"']\)return;)/;
  if (!audioRe.test(src)) return src;

  const [
    ,
    ttFn,
    storeV,
    routerV,
    thrV,
    statusV,
    oldDispatch,
    cTFn,
    modeV,
    nativeBlock,
    _platV,
    _tagV,
    hashFn,
    envV,
    titleV,
    kindV,
    trackFn,
    popoutFn,
  ] = ttMatch;
  const [, _clickPre, _clickModeV, soFn] = clickMatch;

  const fnHead = `function ${ttFn}(${storeV},${routerV}){`;
  if (!src.includes(fnHead) || !src.includes(oldDispatch)) return src;

  let next = src;

  // 1. Auto-resume suspended AudioContext in chime player (required, quote-agnostic)
  next = next.replace(
    audioRe,
    (_, headPart, initFn, ctxV, _oldPlayHead, playFn, kindArg, checkArg) =>
      `${headPart}async function ${playFn}(${kindArg},${checkArg}){if(!${ctxV})${initFn}();if(!${ctxV})return;if(${ctxV}.state==="suspended"){try{await ${ctxV}.resume()}catch{}}if(${ctxV}.state!=="running")return;`,
  );

  // 2. Bind non-shadowed router ref + per-notification sequence/epoch state at top of TT
  next = next.replace(
    fnHead,
    () =>
      `function ${ttFn}(${storeV},${routerV}){/*${DESKTOP_NOTIF_RENDERER_VERSION}*/const __t3GlassNotifPatched=!0,__t3GlassRouter=${routerV},__t3LatestSeqByTag=new Map;let __t3GlassHudSeq=0,__t3NotifEpoch=0;`,
  );

  // 3. Route background notifications to Electron Floating Glass HUD with shared staleness guard
  //    across BOTH resolve and reject paths + settled sequence map cleanup
  const newDispatch =
    `if(!${cTFn}(${modeV})||document.visibilityState==="visible"&&document.hasFocus())return;` +
    `const __t3WebNotif=()=>{if(typeof Notification>"u"||Notification.permission!=="granted")return;${nativeBlock}};` +
    `{const __gb=window.desktopBridge;if(__gb?.showGlassNotification){` +
    `const __tag=${hashFn}(${envV},${thrV}.id),__seq=++__t3GlassHudSeq,__instId=__tag+":"+__seq,__epoch=__t3NotifEpoch;` +
    `__t3LatestSeqByTag.set(__tag,__seq);` +
    `const __t3IsStale=()=>__t3NotifEpoch!==__epoch||__t3LatestSeqByTag.get(__tag)!==__seq||!${cTFn}(${soFn}().notificationMode)||(document.visibilityState==="visible"&&document.hasFocus());` +
    `const __t3ReleaseSeq=()=>{if(__t3LatestSeqByTag.get(__tag)===__seq)__t3LatestSeqByTag.delete(__tag);};` +
    `Promise.resolve(__gb.showGlassNotification({id:__instId,groupKey:__tag,kind:${kindV},status:${statusV},title:${titleV},body:${thrV}.title||"",environmentId:${envV},threadId:${thrV}.id})).then(__ok=>{` +
    `const __stale=__t3IsStale();__t3ReleaseSeq();` +
    `if(__ok!==true)return;` +
    `if(__stale){__gb.clearGlassNotifications?.(__instId)?.catch?.(()=>void 0);return;}` +
    `${trackFn}(${envV},${thrV},{close:()=>{__gb.clearGlassNotifications?.(__instId)?.catch?.(()=>void 0)}});` +
    `},()=>{const __stale=__t3IsStale();__t3ReleaseSeq();if(__stale)return;__t3WebNotif();});` +
    `return;}}` +
    `__t3WebNotif();`;
  next = next.replace(oldDispatch, () => newDispatch);

  // 4. Wire click-to-navigate listener (respecting open popout windows via native popoutFn)
  //    and wrap focus / badge-clear / teardown handlers to invalidate any in-flight IPC promises
  next = next.replace(
    clickRe,
    (_, pre, eV, _soFn, _oldIf, cFn, clrVar, clearFn, arrV) =>
      `${pre}if(${cFn}(${eV})){const __t3Clear=()=>{__t3NotifEpoch+=1,__t3LatestSeqByTag.clear(),${clearFn}()};let ${clrVar}=window.desktopBridge?.onNotificationBadgeClear(__t3Clear),__t3ClickOff=window.desktopBridge?.onGlassNotificationClick?.(__p=>{if(!__p?.environmentId||!__p?.threadId)return;const __ref={environmentId:__p.environmentId,threadId:__p.threadId};if(${popoutFn}(__ref))return;window.focus();__t3GlassRouter.navigate({to:"/$environmentId/$threadId",params:__ref})});window.addEventListener("focus",__t3Clear),${arrV}.push(()=>{${clrVar}?.(),__t3ClickOff?.(),window.removeEventListener("focus",__t3Clear),__t3Clear()})}`,
  );

  if (
    !next.includes(DESKTOP_NOTIF_RENDERER_VERSION) ||
    !next.includes("__t3GlassNotifPatched") ||
    !next.includes("showGlassNotification") ||
    !next.includes("onGlassNotificationClick") ||
    !next.includes('.state==="suspended"') ||
    !next.includes(".resume()")
  ) {
    return src;
  }
  return next;
}

// Allow toggling Thread notifications in SettingsPanels without macOS Web Notification permission blocking
export function patchSettingsNotificationBundle(src) {
  const marker = 'showGlassNotification?Promise.resolve("granted"):Notification.requestPermission()';
  if (src.includes(marker)) return src;
  return src.replace(
    /function ([A-Za-z0-9_$]+)\(\)\{return Notification\.requestPermission\(\)\}/,
    `function $1(){return window.desktopBridge?.${marker}}`,
  );
}

// Project Focus Sidebar UI (v0.1.16+): single-row view switcher + 4-tier monochrome Glass hierarchy
export function patchRouterViewTransitionBundle(src) {
  if (typeof src !== "string") return src;
  if (src.includes("t3-apple-forward")) return src;
  const vtSnippet =
    ',defaultViewTransition:{types:function(e){try{if(!e||!e.pathChanged)return!1;if(typeof document=="undefined"||document.hidden)return!1;if(typeof window!="undefined"&&window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches)return!1;var sub=/^\\/(?:usage|settings|issues|pull-requests|workflows)(?:\\/|$)/;var f=String(e.fromLocation&&e.fromLocation.pathname||""),t=String(e.toLocation&&e.toLocation.pathname||"");var fs=sub.test(f),ts=sub.test(t);if(!fs&&ts)return["t3-apple-forward"];if(fs&&!ts)return["t3-apple-back"];return["t3-apple-route"]}catch{return!1}}}';
  // Upgrade existing v1 t3-apple-route injection in-place if present
  const upgradeRe = /,defaultViewTransition:\{types:function\(e\)\{[\s\S]*?return\["t3-apple-route"\]\}catch\{return!1\}\}\}/;
  if (upgradeRe.test(src)) {
    return src.replace(upgradeRe, vtSnippet);
  }
  const re = /(routeTree:[A-Za-z0-9_$]+,history:[A-Za-z0-9_$]+\([^)]*\),context:\{\},defaultPreload:[`"']intent[`"'])(\})/;
  if (!re.test(src)) return src;
  return src.replace(re, (_, head, tail) => head + vtSnippet + tail);
}

export function patchSidebarFocusBundle(src) {
  if (src.includes("__T3SidebarFocusBar")) return src;
  let out = src;

  const boringSel = out.match(/function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{return \2\.boringSidebarEnabled\}/)?.[1];
  const boringVar = boringSel
    ? out.match(new RegExp(`([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\\(${boringSel.replace(/\$/g, "\\$")}\\)`))?.[1]
    : null;
  const searchStateMatch = out.match(
    /(\[([A-Za-z0-9_$]+),[A-Za-z0-9_$]+\]=\(0,([A-Za-z0-9_$]+)\.useState\)\(``\),\[[A-Za-z0-9_$]+,[A-Za-z0-9_$]+\]=\(0,\3\.useState\)\(null\))/,
  );
  const sidebarVarsMatch = out.match(
    /\{pinnedThreads:([A-Za-z0-9_$]+),draggableThreadKeys:[A-Za-z0-9_$]+,activeThreads:([A-Za-z0-9_$]+),workingThreads:([A-Za-z0-9_$]+),[\s\S]{0,600}?projectFolders:([A-Za-z0-9_$]+),toggleProjectFolder:([A-Za-z0-9_$]+),toggleProjectFolderShowAll:[A-Za-z0-9_$]+,[\s\S]{0,300}?threadByKey:([A-Za-z0-9_$]+),[\s\S]{0,200}?sectionByThreadKey:([A-Za-z0-9_$]+),/,
  );
  const groupOutlinesVar = out.match(/\{outlines:[A-Za-z0-9_$]+,groupOutlines:([A-Za-z0-9_$]+),groupOutlinesByGroup:/)?.[1];
  const workingFn = out.match(/&&![A-Za-z0-9_$]+\.group&&([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+\)\?`working`:`active`/)?.[1];
  const statusFn = out.match(/[?=]([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+\.map\([A-Za-z0-9_$]+=>\(\{\.\.\.[A-Za-z0-9_$]+,lastVisitedAt:/)?.[1];
  const keyFn = out.match(/orderedThreadKeys:[A-Za-z0-9_$]+\.map\(([A-Za-z0-9_$]+)\),threadByKey:/)?.[1];
  const fixedHdrMatch = out.match(
    /fixedHeader:\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{className:`z-\[1\]`,children:(\(0,\1\.jsx\)\([A-Za-z0-9_$]+,\{hasProjects:[^}]+?,isSearching:([A-Za-z0-9_$]+),[^}]+?\}\))\}\)/,
  );
  const fixedHdrMatchV17 = !fixedHdrMatch
    ? out.match(
        /let ([A-Za-z0-9_$]+);[A-Za-z0-9_$]+\[\d+\]!==([A-Za-z0-9_$]+)\|\|[A-Za-z0-9_$]+\[\d+\]!==([A-Za-z0-9_$]+)\?\(\1=\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{className:[`"']z-\[1\][`"'],onBlur:\2,children:\3\}\),[A-Za-z0-9_$]+\[\d+\]=\2,[A-Za-z0-9_$]+\[\d+\]=\3,[A-Za-z0-9_$]+\[\d+\]=\1\):\1=[A-Za-z0-9_$]+\[\d+\];/,
      )
    : null;
  const loopMatch = out.match(
    /(for\(let [A-Za-z0-9_$]+ of [A-Za-z0-9_$]+\.threads\)([A-Za-z0-9_$]+)\.push\(([A-Za-z0-9_$]+)\([A-Za-z0-9_$]+,`active`,[A-Za-z0-9_$]+\)\)[\s\S]{0,3200}?settled-placeholder`\)\)\})return \2\}\)\(\),/,
  );

  if (
    !boringVar ||
    !searchStateMatch ||
    !sidebarVarsMatch ||
    !groupOutlinesVar ||
    !workingFn ||
    !statusFn ||
    !keyFn ||
    (!fixedHdrMatch && !fixedHdrMatchV17) ||
    !loopMatch
  ) {
    return src;
  }

  const reactNs = searchStateMatch[3];
  const [, pinnedVar, activeVar, workingVar, foldersVar, toggleFolderFn, , sectionByKeyVar] = sidebarVarsMatch;
  const jsxNs = fixedHdrMatch ? fixedHdrMatch[1] : fixedHdrMatchV17[4];
  const [loopFull, loopPrefix, outArrVar, rowRenderFn] = loopMatch;

  // 1. Build 4-tier Project Focus hierarchy inside the un-memoized Qo thread list builder
  const isLiveExpr = `(__th=>Boolean(__th&&(${workingFn}(__th)||${statusFn}([__th])==="attention"||${statusFn}([__th])==="working")))`;
  const pinSvgExpr = `(0,${jsxNs}.jsxs)("svg",{className:"t3-sb-shelf-pin",viewBox:"0 0 16 16",fill:"none",stroke:"currentColor",strokeWidth:"1.2",strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,children:[(0,${jsxNs}.jsx)("path",{d:"M5.726 2.25 L10.274 2.25 C10.661 2.25 10.873 2.702 10.625 3 L10 3.75 L10 6.96 C10 7.148 10.066 7.329 10.185 7.473 L11.407 8.938 C11.841 9.459 11.47 10.25 10.792 10.25 L5.208 10.25 C4.53 10.25 4.159 9.459 4.593 8.938 L5.815 7.473 C5.934 7.329 6 7.148 6 6.96 L6 3.75 L5.375 3 C5.127 2.702 5.339 2.25 5.726 2.25 Z"}),(0,${jsxNs}.jsx)("line",{x1:"8",y1:"10.25",x2:"8",y2:"14.25"})]})`;
  const hierarchyReturnBlock =
    `const __t3Zh=globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0;` +
    `if(${foldersVar}!==null){` +
    `const __res=[];` +
    `const __draftEl=${outArrVar}.find(__el=>__el&&__el.key==="draft-sessions");` +
    `if(__draftEl)__res.push(__draftEl);` +
    `const __shelfKeys=new Set(),__shelfThreads=[];` +
    `for(const __th of [...${pinnedVar},...${workingVar},...${activeVar}]){` +
    `if(!__th)continue;const __k=${keyFn}(__th);if(__shelfKeys.has(__k))continue;` +
    `if(__th.pinnedAt!=null||${isLiveExpr}(__th)){__shelfKeys.add(__k);__shelfThreads.push(__th);}` +
    `}` +
    `if(__shelfThreads.length>0){` +
    `const __shelfWorking=__shelfThreads.some(${isLiveExpr});` +
    `__res.push((0,${jsxNs}.jsxs)("li",{className:"t3-sb-shelf list-none","data-t3-working":__shelfWorking?"true":"false","data-quota-ui-managed":"true",children:[` +
    `(0,${jsxNs}.jsxs)("div",{className:"t3-sb-shelf-head",children:[${pinSvgExpr},(0,${jsxNs}.jsx)("span",{children:__t3Zh?"置顶与进行中":"Pinned & Active"}),(0,${jsxNs}.jsx)("span",{className:"t3-sb-sec-cnt",children:__shelfThreads.length})]}),` +
    `(0,${jsxNs}.jsx)("ul",{className:"t3-sb-shelf-list",children:__shelfThreads.map(__th=>${rowRenderFn}(__th,${sectionByKeyVar}.get(${keyFn}(__th))||"active","folder:shelf"))})` +
    `]},"t3-sb-shelf"));` +
    `}` +
    `const __scratchPks=new Set(${foldersVar}.filter(__f=>__f.group?.isScratch).map(__f=>__f.group.projectKey));` +
    `const __realFolders=${foldersVar}.filter(__f=>!__f.group?.isScratch);` +
    `if(__realFolders.length>0){` +
    `const __allCol=__realFolders.every(__f=>__f.collapsed);` +
    `__res.push((0,${jsxNs}.jsxs)("li",{className:"t3-sb-sec-head list-none","data-quota-ui-managed":"true",children:[` +
    `(0,${jsxNs}.jsxs)("span",{className:"t3-sb-sec-l",children:[(0,${jsxNs}.jsx)("span",{children:__t3Zh?"我的项目":"Projects"}),(0,${jsxNs}.jsx)("span",{className:"t3-sb-sec-cnt",children:__realFolders.length})]}),` +
    `(0,${jsxNs}.jsx)("button",{type:"button",className:"t3-sb-fold-btn",onClick:()=>{const __next=!__allCol;for(const __f of __realFolders){if(__f.collapsed!==__next)${toggleFolderFn}(__f.group)}},children:__t3Zh?(__allCol?"全部展开":"全部收起"):(__allCol?"Expand all":"Collapse all")})` +
    `]},"t3-sb-sec-projects"));` +
    `for(const __el of ${outArrVar}){` +
    `if(!__el)continue;const __k=String(__el.key||"");` +
    `if(__k.startsWith("project-folder:")){const __pk=__k.slice(15);if(!__scratchPks.has(__pk))__res.push(__el);continue;}` +
    `if(__k.startsWith("project-folder-more:")){const __pk=__k.slice(20);if(!__scratchPks.has(__pk))__res.push(__el);continue;}` +
    `const __np=String(__el.props?.navigationParent||"");` +
    `if(__np.startsWith("folder:")){const __pk=__np.slice(7);if(!__scratchPks.has(__pk)&&!__el.props?.thread?.group){const __th=__el.props?.thread;if(!__th||!__shelfKeys.has(${keyFn}(__th)))__res.push(__el);}}` +
    `}` +
    `}` +
    `const __grpEls=${outArrVar}.filter(__el=>Boolean(__el&&(__el.props?.outline?.group||__el.props?.thread?.group)));` +
    `if(__grpEls.length>0){` +
    `__res.push((0,${jsxNs}.jsx)("li",{className:"t3-sb-sec-head list-none","data-quota-ui-managed":"true",children:(0,${jsxNs}.jsxs)("span",{className:"t3-sb-sec-l",children:[(0,${jsxNs}.jsx)("span",{children:__t3Zh?"会话分组":"Thread Groups"}),(0,${jsxNs}.jsx)("span",{className:"t3-sb-sec-cnt",children:${groupOutlinesVar}.size})]})},"t3-sb-sec-groups"));` +
    `__res.push((0,${jsxNs}.jsx)("li",{className:"t3-sb-grp-card list-none","data-quota-ui-managed":"true",children:(0,${jsxNs}.jsx)("ul",{className:"flex flex-col gap-px",children:__grpEls})},"t3-sb-grp-card"));` +
    `}` +
    `const __soloSeen=new Set(),__soloThreads=[];` +
    `for(const __f of ${foldersVar}){` +
    `if(!__f.group?.isScratch)continue;` +
    `for(const __th of [...__f.threads,...(__f.hiddenThreads||[])]){` +
    `if(!__th)continue;const __k=${keyFn}(__th);if(__soloSeen.has(__k)||__shelfKeys.has(__k)||__th.group)continue;__soloSeen.add(__k);__soloThreads.push(__th);` +
    `}` +
    `}` +
    `if(__soloThreads.length>0){` +
    `__res.push((0,${jsxNs}.jsx)("li",{className:"t3-sb-sep list-none","aria-hidden":!0},"t3-sb-solo-sep"));` +
    `__res.push((0,${jsxNs}.jsx)("li",{className:"t3-sb-sec-head list-none","data-quota-ui-managed":"true",children:(0,${jsxNs}.jsxs)("span",{className:"t3-sb-sec-l",children:[(0,${jsxNs}.jsx)("span",{children:__t3Zh?"独立对话":"Standalone"}),(0,${jsxNs}.jsx)("span",{className:"t3-sb-sec-cnt",children:__soloThreads.length})]})},"t3-sb-sec-solo"));` +
    `for(const __th of __soloThreads)__res.push(${rowRenderFn}(__th,"active","folder:solo"));` +
    `}` +
    `for(const __el of ${outArrVar}){` +
    `if(!__el)continue;const __k=String(__el.key||"");` +
    `if(__k.includes("snoozed")||__k.includes("settled")||__el.props?.section==="snoozed"||__el.props?.section==="settled")__res.push(__el);` +
    `}` +
    `return __res;` +
    `}` +
    `return ${outArrVar}})(),`;
  out = out.replace(loopFull, () => `${loopPrefix}${hierarchyReturnBlock}`);

  // 2. Mount compact inline view switcher on the exact same row as the search bar inside fixedHeader
  const focusBarJsx =
    `(0,${jsxNs}.jsx)(__T3SidebarFocusBar,{` +
    `isProjectFocus:Boolean(${boringVar}),` +
    `onToggleView:__next=>{if(typeof globalThis.__t3NativeUpdateSettings==="function")globalThis.__t3NativeUpdateSettings({boringSidebarEnabled:Boolean(__next)})}` +
    `})`;

  if (fixedHdrMatch) {
    const [fixedHdrFull, , hdrWrapComp, searchBarJsx] = fixedHdrMatch;
    out = out.replace(
      fixedHdrFull,
      () => `fixedHeader:(0,${jsxNs}.jsxs)(${hdrWrapComp},{className:"z-[1] t3-sb-hdr-row",children:[${searchBarJsx},${focusBarJsx}]})`,
    );
  } else {
    const [fixedHdrFullV17, csVar, onBlurVar, searchBarVar, , hdrWrapComp] = fixedHdrMatchV17;
    out = out.replace(
      fixedHdrFullV17,
      () => `const ${csVar}=(0,${reactNs}.useMemo)(()=>(0,${jsxNs}.jsxs)(${hdrWrapComp},{className:"z-[1] t3-sb-hdr-row",onBlur:${onBlurVar},children:[${searchBarVar},${focusBarJsx}]}),[${onBlurVar},${searchBarVar},${boringVar}]);`,
    );
  }

  // 3. Append lightweight bilingual __T3SidebarFocusBar component (single frameless ghost toggle + one-time Project Focus seed)
  const focusComp = `
function __T3SidebarFocusBar({isProjectFocus,onToggleView}){
  const[,setTick]=(0,${reactNs}.useState)(0);
  (0,${reactNs}.useEffect)(()=>{if(!globalThis.__t3QuotaUi?.subscribe)return;return globalThis.__t3QuotaUi.subscribe(()=>setTick(x=>x+1))},[]);
  (0,${reactNs}.useEffect)(()=>{try{const k="t3code:glass-sidebar-focus-seeded-v1";if(!window.localStorage.getItem(k)){window.localStorage.setItem(k,"1");if(!isProjectFocus&&typeof onToggleView==="function")onToggleView(!0)}}catch{}},[]);
  (0,${reactNs}.useEffect)(()=>{try{document.documentElement.dataset.t3SbMode=isProjectFocus?"project":"stream"}catch{}},[isProjectFocus]);
  const zh=globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0;
  const treeSvg=(0,${jsxNs}.jsxs)("svg",{viewBox:"0 0 16 16",fill:"none",stroke:"currentColor",strokeWidth:"1.2",strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,children:[(0,${jsxNs}.jsx)("path",{d:"M8.5 2.25 L9.086 2.25 C9.351 2.25 9.605 2.355 9.793 2.543 L10.207 2.957 C10.395 3.145 10.649 3.25 10.914 3.25 L13 3.25 C13.552 3.25 14 3.698 14 4.25 L14 6 C14 6.552 13.552 7 13 7 L8.5 7 C7.948 7 7.5 6.552 7.5 6 L7.5 3.25 C7.5 2.698 7.948 2.25 8.5 2.25 Z"}),(0,${jsxNs}.jsx)("path",{d:"M8.5 9.5 L9.086 9.5 C9.351 9.5 9.605 9.605 9.793 9.793 L10.207 10.207 C10.395 10.395 10.649 10.5 10.914 10.5 L13 10.5 C13.552 10.5 14 10.948 14 11.5 L14 13 C14 13.552 13.552 14 13 14 L8.5 14 C7.948 14 7.5 13.552 7.5 13 L7.5 10.5 C7.5 9.948 7.948 9.5 8.5 9.5 Z"}),(0,${jsxNs}.jsx)("path",{d:"M3 1.75 L3 9.75 C3 10.855 3.895 11.75 5 11.75 L7.5 11.75"}),(0,${jsxNs}.jsx)("line",{x1:"3",y1:"4.75",x2:"7.5",y2:"4.75"})]});
  const streamSvg=(0,${jsxNs}.jsxs)("svg",{viewBox:"0 0 16 16",fill:"none",stroke:"currentColor",strokeWidth:"1.2",strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,children:[(0,${jsxNs}.jsx)("circle",{cx:"8",cy:"8",r:"6"}),(0,${jsxNs}.jsx)("path",{d:"M8 4.75 L8 8 L10.5 9.5"})]});
  const label=isProjectFocus?(zh?"切换到时间流视图":"Switch to Recent Stream View"):(zh?"切换到项目聚焦视图":"Switch to Project Focus View");
  return(0,${jsxNs}.jsx)("button",{type:"button",className:"t3-sb-view-btn","data-t3-sidebar-focus-bar":"true","data-t3-sidebar-mode":isProjectFocus?"project":"stream","data-quota-ui-managed":"true",title:label,"aria-label":label,onClick:()=>onToggleView(!isProjectFocus),children:isProjectFocus?streamSvg:treeSvg})
}
`;
  out += focusComp;
  return out;
}

function patchTimelineTelemetryBundle(src) {
  if (src.includes("__T3TurnTelemetryBadge") || src.includes("data-turn-telemetry")) return src;
  let out = src;

  const footerMatchV13 = out.match(
    /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{let ([A-Za-z0-9_$]+)=\(0,[A-Za-z0-9_$]+\.c\)\(\d+\),\{className:([A-Za-z0-9_$]+),projectedItem:([A-Za-z0-9_$]+),message:([A-Za-z0-9_$]+),showCopyButton:[A-Za-z0-9_$]+,copyStreaming:[A-Za-z0-9_$]+,alwaysVisible:[A-Za-z0-9_$]+\}=\2,[A-Za-z0-9_$]+=[A-Za-z0-9_$]+!==void 0&&[A-Za-z0-9_$]+,([A-Za-z0-9_$]+)=\(0,([A-Za-z0-9_$]+)\.use\)\([A-Za-z0-9_$]+\),[\s\S]{0,220}?([A-Za-z0-9_$]+)\([`"']flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200[`"'],([A-Za-z0-9_$]+),\4\)[\s\S]{0,1600}?\(0,([A-Za-z0-9_$]+)\.jsx\)\(([A-Za-z0-9_$]+),\{render:\(0,\11\.jsx\)\([`"']p[`"'],\{className:[`"']text-muted-foreground text-xs tabular-nums[`"']\}\),label:[\s\S]{1,120}?,children:[^}]+\}\)[\s\S]{0,420}?\(0,\11\.jsxs\)\([`"']div[`"'],\{className:([A-Za-z0-9_$]+),children:\[([A-Za-z0-9_$,]+)\]\}\)/,
  );
  if (!footerMatchV13) return src;

  const [
    fullMatch, , , , propClsVar, projVar, msgVar, ctxVar, reactNs, cnFn, opacityVar, jsxNs,
    tipWrap, clsVar, childrenList,
  ] = footerMatchV13;

  // Keep action buttons (copy/fork/reply/read-aloud/timestamp) hover-only while keeping TTFT · t/s ALWAYS visible & right-aligned
  const injected = fullMatch.replace(
    new RegExp(
      `\\(0,${jsxNs.replace(/\$/g, "\\$")}\\.jsxs\\)\\([\`"']div[\`"'],\\{className:${clsVar.replace(/\$/g, "\\$")},children:\\[${childrenList.replace(/\$/g, "\\$")}\\]\\}\\)`,
    ),
    () => `(0,${jsxNs}.jsxs)("div",{className:${cnFn}("flex items-center gap-2 text-xs tabular-nums",${propClsVar}),children:[(0,${jsxNs}.jsxs)("div",{className:${cnFn}("flex items-center gap-2 transition-opacity duration-200",${opacityVar}),children:[${childrenList}]}),(0,${jsxNs}.jsx)(__T3TurnTelemetryBadge,{projectedItem:${projVar},message:${msgVar},threadRef:${ctxVar}?.threadRef})]})`,
  );
  if (injected === fullMatch) return src;
  out = out.replace(fullMatch, () => injected);

  const badgeLabelExpr = `(0,${jsxNs}.jsx)("div",{className:"grid min-w-44 grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-0.5 py-0.5 text-xs tabular-nums",children:rows.map(([k,v],idx)=>(0,${jsxNs}.jsxs)(${jsxNs}.Fragment,{children:[(0,${jsxNs}.jsx)("span",{className:"text-muted-foreground",children:k}),(0,${jsxNs}.jsx)("span",{className:"text-right font-mono text-foreground",children:v})]},idx))})`;
  const badgeChildrenArr = `[ttftStr?(0,${jsxNs}.jsxs)("span",{children:[(0,${jsxNs}.jsx)("span",{style:{opacity:0.65},children:"TTFT "}),ttftStr]}):null,ttftStr&&tpsCompact?(0,${jsxNs}.jsx)("span",{style:{opacity:0.35},children:"·"}):null,tpsCompact?(0,${jsxNs}.jsx)("span",{children:tpsCompact}):(!ttftStr&&outStr?(0,${jsxNs}.jsx)("span",{children:outStr+" tok"}):null)]`;
  const badgeReturn = `(0,${jsxNs}.jsx)(${tipWrap},{render:trig,side:"top",align:"end",label:${badgeLabelExpr},children:(0,${jsxNs}.jsxs)(${jsxNs}.Fragment,{children:${badgeChildrenArr}})})`;

  const badgeComp = `function __T3TurnTelemetryBadge({projectedItem,message,threadRef}){const[,setTick]=(0,${reactNs}.useState)(0);(0,${reactNs}.useEffect)(()=>{const u1=globalThis.__t3QuotaUi?.subscribeTelemetry?.(()=>setTick(x=>x+1));const u2=globalThis.__t3QuotaUi?.subscribe?.(()=>setTick(x=>x+1));return()=>{if(typeof u1==="function")u1();if(typeof u2==="function")u2()}},[]);if(!message||message.streaming)return null;const qApi=globalThis.__t3QuotaUi;const m=qApi?.getTurnTelemetry?.(threadRef,projectedItem?.item?.providerTurnId??null,message?.runId??null);if(!m)return null;const ttftStr=m.ttftMs!==null?qApi.fmtDurationMs(m.ttftMs):null;const tpsCompact=m.generationTps!==null?qApi.fmtTps(m.generationTps,!0):null;const tpsFull=m.generationTps!==null?qApi.fmtTps(m.generationTps,!1):null;const outStr=m.outputTokens!==null?qApi.fmtCompactTok(m.outputTokens,!0):null;const inStr=m.inputTokens!==null?qApi.fmtCompactTok(m.inputTokens,!0):null;if(!ttftStr&&!tpsCompact&&!outStr)return null;const zh=qApi?qApi.isZh():!0;const rows=[ttftStr?["TTFT",ttftStr]:null,m.firstAnswerMs!==null?[zh?"首屏回复":"First answer",qApi.fmtDurationMs(m.firstAnswerMs)]:null,tpsFull?[zh?"生成速度":"Gen speed",tpsFull]:null,m.endToEndTps!==null&&m.toolDurationMs!==null&&m.toolDurationMs>=100?[zh?"端到端速度":"End-to-end",qApi.fmtTps(m.endToEndTps,!1)]:null,outStr?[zh?"输出":"Output",outStr+(m.reasoningTokens>0?" ("+(zh?"推理 ":"reasoning ")+qApi.fmtCompactTok(m.reasoningTokens,!0)+")":"")]:null,inStr?[zh?"输入":"Input",inStr+(m.cachedInputTokens>0?" ("+(zh?"缓存 ":"cached ")+qApi.fmtCompactTok(m.cachedInputTokens,!0)+")":"")]:null,m.cacheHitPercent!==null?[zh?"提示词缓存":"Prompt cache",Math.round(m.cacheHitPercent)+"%"]:null,(m.generationDurationMs??m.totalDurationMs)!==null?[zh?"耗时":"Duration",qApi.fmtDurationMs(m.generationDurationMs??m.totalDurationMs)]:null,m.totalDurationMs!==null&&m.toolDurationMs!==null&&m.toolDurationMs>=100?[zh?"总耗时":"Wall time",qApi.fmtDurationMs(m.totalDurationMs)]:null].filter(Boolean);const trig=(0,${jsxNs}.jsx)("span",{"data-turn-telemetry":"true","data-quota-ui-managed":"true",className:"t3-turn-badge"});return${badgeReturn}}`;

  out += `\n${badgeComp}\n`;
  return out;
}

function patchMainLocaleBundle(src) {
  if (src.includes("__t3NativeSetLocale")) return src;
  const v13 = src.replace(
    /(function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{if\(([A-Za-z0-9_$]+)\.catalogLocale!==\3\)return;[\s\S]{0,220}?document\.documentElement\.lang=\3;)([\s\S]{0,60}?\}\})(function ([A-Za-z0-9_$]+)\(\)\{\4=[A-Za-z0-9_$]+\(([A-Za-z0-9_$]+)\(\)\.language,[\s\S]{0,120}?\})function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\)\{([A-Za-z0-9_$]+)\(\{language:\10\}\)\}function ([A-Za-z0-9_$]+)\(\)\{([A-Za-z0-9_$]+)\(\9\),([A-Za-z0-9_$]+)\(\7\),\7\(\)\}/,
    (
      _,
      applyHead,
      _applyFn,
      langArg,
      _curLangVar,
      applyTail,
      refreshFnBlock,
      refreshFn,
      getSettingsFn,
      setLangFn,
      setLangArg,
      saveSettingsFn,
      initFn,
      rleFn,
      subFn,
    ) =>
      `${applyHead}try{if((${langArg}==="zh"||${langArg}==="en")&&globalThis.__t3QuotaUi&&globalThis.__t3QuotaUi.getLang()!==${langArg}){window.localStorage.setItem("t3code:quota-ui-lang",${langArg});document.documentElement.dataset.quotaUiLang=${langArg};window.dispatchEvent(new CustomEvent("t3-quota-ui:change",{detail:{lang:${langArg},currency:globalThis.__t3QuotaUi.getCurrency(),rate:globalThis.__t3QuotaUi.getRate()}}))}}catch{}${applyTail}${refreshFnBlock}function ${setLangFn}(${setLangArg}){${saveSettingsFn}({language:${setLangArg}})}globalThis.__t3NativeSetLocale=${setLangFn};function ${initFn}(){${rleFn}(${setLangFn}),${subFn}(${refreshFn}),${refreshFn}();try{const __q=globalThis.__t3QuotaUi;if(__q){const __nativeLang=${getSettingsFn}().language;if(__nativeLang==="zh"||__nativeLang==="en"){if(__q.getLang()!==__nativeLang){window.localStorage.setItem("t3code:quota-ui-lang",__nativeLang);document.documentElement.dataset.quotaUiLang=__nativeLang}}else if((!__nativeLang||__nativeLang==="system")&&!window.localStorage.getItem("t3code:quota-ui-native-lang-seeded")){window.localStorage.setItem("t3code:quota-ui-native-lang-seeded","1");if(__q.getLang()==="zh")${setLangFn}("zh")}}}catch{}}`,
  );
  if (v13 !== src) return v13;
  // v0.1.14–0.1.16 runtime-*.js locale provider bridge
  const v14 = src.replace(
    /(return [A-Za-z0-9_$]+\.current\?\?=new [A-Za-z0-9_$]+,)(\(0,[A-Za-z0-9_$]+\.jsxs\)\([A-Za-z0-9_$]+,\{locale:[^}]+?,setLocale:([A-Za-z0-9_$]+),setRegion:[A-Za-z0-9_$]+,setEnableI18n:[A-Za-z0-9_$]+,i18nStore:)/,
    (_, retPrefix, jsxTail, setLocVar) =>
      `${retPrefix}(globalThis.__t3NativeSetLocale=l=>{try{${setLocVar}(l==="zh"?"zh-CN":"en")}catch{}}),${jsxTail}`,
  );
  if (v14 !== src) return v14;
  // v0.1.17+ ownerWindow-*.js locale provider bridge (no setRegion/setEnableI18n props)
  return src.replace(
    /(return)(\(0,[A-Za-z0-9_$]+\.jsxs\)\([A-Za-z0-9_$]+,\{locale:[^}]+?,setLocale:([A-Za-z0-9_$]+),i18nStore:)/,
    (_, ret, jsxTail, setLocVar) =>
      `${ret} (globalThis.__t3NativeSetLocale=l=>{try{${setLocVar}(l==="zh"?"zh-CN":"en")}catch{}}),${jsxTail}`,
  );
}

function patchPreviewPanelBundle(src) {
  if (src.includes("__T3PreviewPinBtn")) return src;
  let out = src;
  const reactMatch = out.match(/var ([A-Za-z0-9_$]+)=e\(t\(\),1\)/) || out.match(/\(0,([A-Za-z0-9_$]+)\.useRef\)\(/);
  const formMatch = out.match(
    /onClick:e=>([A-Za-z0-9_$]+)\(e\.shiftKey\)[\s\S]{0,2800}?"data-surface-subheader":!0,children:\[([A-Za-z0-9_$,]+)\]\}\)/,
  );
  const jsxMatch = out.match(/\(0,([A-Za-z0-9_$]+)\.jsxs\)\([`"']form[`"'],\{onSubmit:/);
  if (!reactMatch || !formMatch || !jsxMatch) return src;
  const reactNs = reactMatch[1];
  const captureFn = formMatch[1];
  const children = formMatch[2].split(",").filter(Boolean);
  if (children.length < 3) return src;
  const jsxNs = jsxMatch[1];

  const insertAt = Math.max(0, children.length - 2);
  const nextChildren = [
    ...children.slice(0, insertAt),
    `(0,${jsxNs}.jsx)(__T3PreviewPinBtn,{onCapture:${captureFn}})`,
    ...children.slice(insertAt),
  ].join(",");

  out = out.replace(
    `children:[${formMatch[2]}]`,
    () => `children:[${nextChildren}]`,
  );

  out += `\nfunction __T3PreviewPinBtn({onCapture}){const[st,setSt]=(0,${reactNs}.useState)({active:!1,count:0});(0,${reactNs}.useEffect)(()=>{if(!globalThis.__t3QuotaUi?.subscribePreviewPins)return;return globalThis.__t3QuotaUi.subscribePreviewPins(setSt)},[]);const zh=globalThis.__t3QuotaUi?globalThis.__t3QuotaUi.isZh():!0;const pinIco=(0,${jsxNs}.jsxs)("svg",{width:13,height:13,viewBox:"0 0 16 16",fill:"none",stroke:"currentColor",strokeWidth:"1.25",strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,className:"shrink-0",children:[(0,${jsxNs}.jsx)("path",{d:"M5.726 2.25 L10.274 2.25 C10.661 2.25 10.873 2.702 10.625 3 L10 3.75 L10 6.96 C10 7.148 10.066 7.329 10.185 7.473 L11.407 8.938 C11.841 9.459 11.47 10.25 10.792 10.25 L5.208 10.25 C4.53 10.25 4.159 9.459 4.593 8.938 L5.815 7.473 C5.934 7.329 6 7.148 6 6.96 L6 3.75 L5.375 3 C5.127 2.702 5.339 2.25 5.726 2.25 Z"}),(0,${jsxNs}.jsx)("line",{x1:"8",y1:"10.25",x2:"8",y2:"14.25"})]});return(0,${jsxNs}.jsxs)("div",{className:"inline-flex shrink-0 items-center gap-1","data-quota-ui-managed":"true",children:[(0,${jsxNs}.jsxs)("button",{type:"button",className:"t3-pin-bar-btn"+(st.active?" active":""),title:zh?"点击在预览页面扎图钉写修改意见":"Drop numbered pins on preview to annotate",onClick:ev=>globalThis.__t3QuotaUi?.togglePreviewPins?.(ev.currentTarget),children:[pinIco,(0,${jsxNs}.jsx)("span",{children:zh?(st.active?"退出批注":"批注"):(st.active?"Exit Pins":"Pins")})]}),st.active?(0,${jsxNs}.jsx)("button",{type:"button",className:"t3-pin-bar-btn send",disabled:st.count===0,onClick:()=>globalThis.__t3QuotaUi?.sendPreviewPins?.(onCapture),children:zh?"发送 ("+st.count+")":"Send ("+st.count+")"}):null]})}\n`;
  return out;
}

export async function fetchAntigravityQuotaWithDiagnostics(ctx) {
  let geminiQuotaWindows = [];
  const nowFn = typeof ctx?.nowMs === "function" ? ctx.nowMs : () => Date.now();
  const safeText = (val, maxLen = 200) => {
    const cleaned = String(val ?? "")
      .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
      .replace(/GOCS[P]X-[A-Za-z0-9_-]+/g, "[redacted-secret]")
      .replace(/\bya29\.[A-Za-z0-9._-]+/g, "[redacted-access-token]")
      .replace(/\b1\/\/[A-Za-z0-9._-]+/g, "[redacted-refresh-token]")
      .replace(/\d{10,}-[a-z0-9]{10,}\.apps\.googleusercontent\.com/gi, "[redacted-client-id]")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return cleaned.length > maxLen ? cleaned.slice(0, maxLen - 1) + "…" : cleaned;
  };
  const shortErr = (err) => {
    const name = err?.name && err.name !== "Error" ? err.name : "";
    const code = err?.cause?.code || err?.code || "";
    const msg = err?.message || String(err || "unknown error");
    const parts = [name, code ? "(" + code + ")" : "", msg].filter(Boolean);
    return safeText(parts.join(" "), 120) || "unknown error";
  };
  const emitDiag = (info) => {
    try {
      if (typeof ctx?.onDiag === "function") ctx.onDiag(info);
    } catch {}
  };
  const makeUnavailable = (stage, detail, reason = "probeFailed", extra = null) => {
    const msg = safeText("[agy-quota:" + stage + "] " + (detail || stage), 260) || ("[agy-quota:" + stage + "]");
    const out = {
      checkedAt: new Date(nowFn()).toISOString(),
      windows: [],
      ...(geminiQuotaWindows.length ? { geminiQuotaWindows } : {}),
      unavailable: { reason, message: msg },
    };
    emitDiag({ ok: false, stage, reason, message: msg, ...(extra || {}) });
    return out;
  };

  try {
    const authType = ctx?.authType;
    if (authType === "gemini-api-key" || authType === "agent-platform") {
      return makeUnavailable(
        "unsupported-auth",
        "Auth method " + authType + " does not provide Google subscription quota",
        "unsupported",
      );
    }
    const profDir = ctx?.profileDirectory;
    if (!profDir) {
      return makeUnavailable("no-profile-dir", "profileDirectory is missing");
    }
    const __fs = ctx?.fs || process.getBuiltinModule("node:fs");
    const __p = ctx?.path || process.getBuiltinModule("node:path");
    const __cp = ctx?.cp || process.getBuiltinModule("node:child_process");
    const __http = ctx?.http || process.getBuiltinModule?.("node:http");
    const __https = ctx?.https || process.getBuiltinModule?.("node:https");
    const __env = ctx?.env || process.env || {};
    const __platform = ctx?.platform || process.platform;
    const __arch = ctx?.arch || process.arch;
    const caches = ctx?.caches || { tok: null, proj: null, meta: null };
    const timeoutMs = Number.isFinite(ctx?.timeoutMs) ? ctx.timeoutMs : 10000;

    const parseProxyUrl = (raw) => {
      if (typeof raw !== "string" || !raw.trim()) return null;
      try {
        const s = /^[a-z]+:\/\//i.test(raw.trim()) ? raw.trim() : "http://" + raw.trim();
        const u = new URL(s);
        if (u.protocol !== "http:" && u.protocol !== "https:") return null;
        const port = Number(u.port) || (u.protocol === "https:" ? 443 : 80);
        if (!u.hostname || !Number.isFinite(port) || port <= 0) return null;
        const auth = u.username || u.password
          ? "Basic " + Buffer.from(decodeURIComponent(u.username) + ":" + decodeURIComponent(u.password)).toString("base64")
          : null;
        return { host: u.hostname, port, auth };
      } catch {
        return null;
      }
    };

    const resolveHttpsProxy = () => {
      const now = nowFn();
      if (caches.proxy && caches.proxy.checkedAt + 30000 > now) return caches.proxy.val;
      let proxy =
        parseProxyUrl(__env.HTTPS_PROXY || __env.https_proxy || __env.HTTP_PROXY || __env.http_proxy) || null;
      if (!proxy && __platform === "darwin" && __cp?.execFileSync) {
        for (const scBin of ["/usr/sbin/scutil", "scutil"]) {
          try {
            const out = __cp.execFileSync(scBin, ["--proxy"], {
              encoding: "utf8",
              timeout: 1500,
              stdio: ["ignore", "pipe", "ignore"],
            });
            const pick = (prefix) => {
              const en = new RegExp(`\\b${prefix}Enable\\s*:\\s*1\\b`).test(out);
              if (!en) return null;
              const h = out.match(new RegExp(`\\b${prefix}Proxy\\s*:\\s*(\\S+)`))?.[1];
              const pt = Number(out.match(new RegExp(`\\b${prefix}Port\\s*:\\s*(\\d+)`))?.[1]);
              return h && Number.isFinite(pt) && pt > 0 ? { host: h, port: pt, auth: null } : null;
            };
            proxy = pick("HTTPS") || pick("HTTP");
            break;
          } catch {}
        }
      }
      caches.proxy = { checkedAt: now, val: proxy };
      return proxy;
    };

    const fetchViaProxy = (targetUrl, init, proxy) =>
      new Promise((resolve, reject) => {
        const u = new URL(targetUrl);
        const bodyBuf =
          init?.body == null
            ? null
            : Buffer.isBuffer(init.body)
              ? init.body
              : Buffer.from(typeof init.body === "string" ? init.body : String(init.body), "utf8");
        const reqHeaders = { ...(init?.headers || {}) };
        if (bodyBuf && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === "content-length")) {
          reqHeaders["Content-Length"] = String(bodyBuf.length);
        }
        if (!Object.keys(reqHeaders).some((k) => k.toLowerCase() === "connection")) {
          reqHeaders.Connection = "close";
        }
        const connectHeaders = { Host: `${u.hostname}:${u.port || 443}` };
        if (proxy.auth) connectHeaders["Proxy-Authorization"] = proxy.auth;
        let settled = false;
        const done = (fn, val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn(val);
        };
        let connectReq = null;
        let tunnelSock = null;
        let hreq = null;
        const timer = setTimeout(() => {
          const err = new Error("The operation was aborted due to timeout");
          err.name = "TimeoutError";
          try { connectReq?.destroy(); } catch {}
          try { hreq?.destroy(); } catch {}
          try { tunnelSock?.destroy(); } catch {}
          done(reject, err);
        }, timeoutMs);
        connectReq = __http.request({
          host: proxy.host,
          port: proxy.port,
          method: "CONNECT",
          path: `${u.hostname}:${u.port || 443}`,
          headers: connectHeaders,
        });
        connectReq.on("connect", (res, socket) => {
          if (res.statusCode !== 200) {
            socket.destroy();
            const err = new Error("Proxy CONNECT HTTP " + res.statusCode);
            err.isProxyError = true;
            done(reject, err);
            return;
          }
          tunnelSock = socket;
          const agent = typeof __https.Agent === "function" ? new __https.Agent({ keepAlive: false }) : undefined;
          hreq = __https.request(
            {
              hostname: u.hostname,
              port: u.port || 443,
              path: u.pathname + u.search,
              method: init?.method || "GET",
              headers: reqHeaders,
              ...(agent ? { agent } : {}),
              socket,
              servername: u.hostname,
            },
            (hres) => {
              const chunks = [];
              hres.on("data", (c) => chunks.push(c));
              hres.on("end", () => {
                const rawText = Buffer.concat(chunks).toString("utf8");
                const status = hres.statusCode || 0;
                done(resolve, {
                  ok: status >= 200 && status < 300,
                  status,
                  text: async () => rawText,
                  json: async () => JSON.parse(rawText),
                });
              });
              hres.on("error", (err) => done(reject, err));
            },
          );
          hreq.on("error", (err) => done(reject, err));
          if (bodyBuf) hreq.write(bodyBuf);
          hreq.end();
        });
        connectReq.on("error", (err) => {
          err.isProxyError = true;
          done(reject, err);
        });
        connectReq.end();
      });

    const __fetch = ctx?.fetchImpl
      ? ctx.fetchImpl
      : async (url, init) => {
          const proxy = __http && __https ? resolveHttpsProxy() : null;
          if (proxy) {
            try {
              return await fetchViaProxy(url, init, proxy);
            } catch (err) {
              if (err?.isProxyError) {
                caches.proxy = null;
                return globalThis.fetch(url, init);
              }
              throw err;
            }
          }
          return globalThis.fetch(url, init);
        };

    const isLikelyCid = (id) =>
      typeof id === "string" && id.trim().length > 25 && id.trim().endsWith(".apps.googleusercontent.com");
    const isLikelySec = (s) =>
      typeof s === "string" && s.trim().length >= 16 && s.trim().length <= 128 && !/\s/.test(s.trim());
    const isStrictBinSec = (s) => typeof s === "string" && s.length === 35 && /^GOCS[P]X-[A-Za-z0-9_-]{28}$/.test(s);

    const acpDir = __p.join(profDir, "antigravity-acp");
    const tokenPath = __p.join(acpDir, "acp_token.json");
    const oauthPath = __p.join(acpDir, "antigravity-oauth-token");
    const srcNotes = [];
    let tok = null;
    let oauthParsed = null;

    if (__fs.existsSync(tokenPath)) {
      try {
        tok = JSON.parse(__fs.readFileSync(tokenPath, "utf8"));
        const keys = tok && typeof tok === "object" ? Object.keys(tok).slice(0, 8) : [];
        srcNotes.push("acp_token.json=ok(keys:" + keys.join(",") + ")");
      } catch (err) {
        srcNotes.push("acp_token.json=parse-err(" + shortErr(err) + ")");
      }
    } else {
      srcNotes.push("acp_token.json=missing");
    }

    let refresh = tok?.refresh_token || tok?.token?.refresh_token || null;
    let refreshSource = refresh ? "acp_token.json" : "";
    const tokProjectId = tok?.project_id || tok?.projectId || null;
    let fileAccessToken = null;
    let fileAccessExpiresAt = 0;
    const considerFileAccessToken = (obj) => {
      if (!obj || typeof obj !== "object") return;
      const tObj = obj.token && typeof obj.token === "object" ? obj.token : obj;
      const at = typeof tObj.access_token === "string" && tObj.access_token.trim().length > 20 ? tObj.access_token.trim() : null;
      if (!at) return;
      const expRaw = tObj.expiry ?? tObj.expires_at ?? tObj.expiresAt ?? obj.expiry ?? obj.expires_at ?? obj.expiresAt;
      let expMs = 0;
      if (typeof expRaw === "number" && Number.isFinite(expRaw)) {
        expMs = expRaw > 1e12 ? expRaw : expRaw * 1000;
      } else if (typeof expRaw === "string" && expRaw.trim()) {
        const parsed = Date.parse(expRaw);
        if (Number.isFinite(parsed)) expMs = parsed;
      }
      if (expMs > fileAccessExpiresAt) {
        fileAccessToken = at;
        fileAccessExpiresAt = expMs;
      }
    };
    considerFileAccessToken(tok);

    if (__fs.existsSync(oauthPath)) {
      try {
        oauthParsed = JSON.parse(__fs.readFileSync(oauthPath, "utf8"));
        const keys = oauthParsed && typeof oauthParsed === "object" ? Object.keys(oauthParsed).slice(0, 8) : [];
        srcNotes.push("antigravity-oauth-token=ok(keys:" + keys.join(",") + ")");
        considerFileAccessToken(oauthParsed);
        if (!refresh) {
          refresh = oauthParsed?.token?.refresh_token || oauthParsed?.refresh_token || null;
          if (refresh) refreshSource = "antigravity-oauth-token";
        }
      } catch (err) {
        srcNotes.push("antigravity-oauth-token=parse-err(" + shortErr(err) + ")");
      }
    } else {
      srcNotes.push("antigravity-oauth-token=missing");
    }

    if (!refresh && __platform === "darwin" && __cp?.execFileSync) {
      try {
        const kc = __cp
          .execFileSync("security", ["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          })
          .trim();
        const jsonStr = kc.startsWith("go-keyring-base64:")
          ? Buffer.from(kc.slice(18), "base64").toString("utf8")
          : kc;
        const parsed = JSON.parse(jsonStr);
        considerFileAccessToken(parsed);
        refresh = parsed?.token?.refresh_token || parsed?.refresh_token || null;
        if (refresh) refreshSource = "keychain";
        srcNotes.push(refresh ? "keychain=ok" : "keychain=no-refresh");
      } catch {
        srcNotes.push("keychain=unavailable");
      }
    }

    const hasFreshFileAccess = Boolean(fileAccessToken && fileAccessExpiresAt > nowFn() + 120000);
    if (!refresh && !hasFreshFileAccess) {
      return makeUnavailable("no-refresh-token", "No OAuth refresh_token (" + srcNotes.join("; ") + ")");
    }

    const candidates = [];
    const seenCand = new Set();
    const addCandidate = (id, s, src) => {
      if (!isLikelyCid(id) || !isLikelySec(s)) return;
      const cidTrim = id.trim();
      const secTrim = s.trim();
      const key = cidTrim + "::" + secTrim;
      if (seenCand.has(key)) return;
      seenCand.add(key);
      candidates.push({ id: cidTrim, s: secTrim, src });
    };

    if (caches.meta?.id && caches.meta?.s) {
      addCandidate(caches.meta.id, caches.meta.s, "cache");
    }
    const tokHasClient = isLikelyCid(tok?.client_id) && isLikelySec(tok?.client_secret);
    if (tokHasClient) addCandidate(tok.client_id, tok.client_secret, "acp_token");
    if (isLikelyCid(oauthParsed?.client_id) && isLikelySec(oauthParsed?.client_secret)) {
      addCandidate(oauthParsed.client_id, oauthParsed.client_secret, "oauth_file");
    }

    let binScanned = false;
    const binStats = { found: false, cids: 0, secs: 0 };
    const scanBinaryCandidates = () => {
      if (binScanned) return;
      binScanned = true;
      try {
        const toolsRoot = ctx?.toolsRoot || __p.resolve(profDir, "../../../..", "tools", "antigravity-acp");
        const binPaths = [];
        const seenPath = new Set();
        const pushBin = (fp) => {
          if (!fp || seenPath.has(fp)) return;
          try {
            if (__fs.existsSync(fp) && __fs.statSync(fp).isFile()) {
              seenPath.add(fp);
              binPaths.push(fp);
            }
          } catch {}
        };
        const platDir = __p.join(toolsRoot, __platform + "-" + __arch);
        const activeJsonPath = __p.join(platDir, "active.json");
        try {
          if (__fs.existsSync(activeJsonPath)) {
            const act = JSON.parse(__fs.readFileSync(activeJsonPath, "utf8"));
            if (act?.releaseId) {
              pushBin(__p.join(platDir, "versions", String(act.releaseId), "antigravity"));
              pushBin(__p.join(platDir, "versions", String(act.releaseId), "antigravity.exe"));
            }
          }
        } catch {}
        const stack = [toolsRoot];
        while (stack.length > 0 && binPaths.length < 4) {
          const cur = stack.pop();
          let ents;
          try {
            ents = __fs.readdirSync(cur, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const ent of ents) {
            const full = __p.join(cur, ent.name);
            if (ent.isDirectory()) stack.push(full);
            else if (ent.name === "antigravity" || ent.name === "antigravity.exe") pushBin(full);
          }
        }
        const cidRe = /\d{10,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/g;
        const secRe = /GOCS[P]X-[A-Za-z0-9_-]{28}/g;
        for (const bp of binPaths) {
          binStats.found = true;
          const bin = __fs.readFileSync(bp, "latin1");
          const cidHits = [];
          const secHits = [];
          let m;
          while ((m = cidRe.exec(bin)) !== null) cidHits.push({ val: m[0], idx: m.index });
          while ((m = secRe.exec(bin)) !== null) {
            if (isStrictBinSec(m[0])) secHits.push({ val: m[0], idx: m.index });
          }
          const uniqCids = [...new Set(cidHits.map((x) => x.val))];
          const uniqSecs = [...new Set(secHits.map((x) => x.val))];
          binStats.cids = Math.max(binStats.cids, uniqCids.length);
          binStats.secs = Math.max(binStats.secs, uniqSecs.length);
          if (uniqCids.length === 0 || uniqSecs.length === 0) continue;

          // Prioritize non-8843549 client IDs first, then 8843549 as fallback, pairing with nearest secret in binary
          const orderedCidHits = cidHits.slice().sort((a, b) => {
            const ap = a.val.startsWith("8843549") ? 1 : 0;
            const bp2 = b.val.startsWith("8843549") ? 1 : 0;
            return ap - bp2;
          });
          let addedFromBin = 0;
          for (const ch of orderedCidHits) {
            if (addedFromBin >= 6) break;
            let bestSec = null;
            let bestDist = Infinity;
            for (const sh of secHits) {
              const d = Math.abs(sh.idx - ch.idx);
              if (d < bestDist && d <= 4096) {
                bestDist = d;
                bestSec = sh.val;
              }
            }
            if (bestSec) {
              const beforeLen = candidates.length;
              addCandidate(ch.val, bestSec, "binary-near");
              if (candidates.length > beforeLen) addedFromBin += 1;
            }
          }
          // Index-aligned fallback preserving original binary order first (non-8843549 first, keeping original index i),
          // then bounded Cartesian cross-product (Go binaries group string literals by length so cid/sec may be >4KB apart & reordered).
          const origPairIdxs = [];
          for (let i = 0; i < Math.min(uniqCids.length, uniqSecs.length); i += 1) {
            if (!uniqCids[i].startsWith("8843549")) origPairIdxs.push(i);
          }
          for (let i = 0; i < Math.min(uniqCids.length, uniqSecs.length); i += 1) {
            if (uniqCids[i].startsWith("8843549")) origPairIdxs.push(i);
          }
          for (const idx of origPairIdxs) {
            if (addedFromBin >= 16) break;
            const beforeLen = candidates.length;
            addCandidate(uniqCids[idx], uniqSecs[idx], "binary-idx");
            if (candidates.length > beforeLen) addedFromBin += 1;
          }
          const orderedUniqCids = uniqCids
            .filter((x) => !x.startsWith("8843549"))
            .concat(uniqCids.filter((x) => x.startsWith("8843549")));
          for (const cidVal of orderedUniqCids) {
            for (const secVal of uniqSecs) {
              if (addedFromBin >= 16) break;
              const beforeLen = candidates.length;
              addCandidate(cidVal, secVal, "binary-cross");
              if (candidates.length > beforeLen) addedFromBin += 1;
            }
            if (addedFromBin >= 16) break;
          }
          if (addedFromBin > 0) break;
        }
      } catch {}
    };

    let accessToken = null;
    if (caches.tok && caches.tok.refresh === refresh && caches.tok.expiresAt > nowFn() + 120000) {
      accessToken = caches.tok.accessToken;
    } else if (hasFreshFileAccess) {
      accessToken = fileAccessToken;
    } else {
      if (candidates.length === 0) scanBinaryCandidates();
      if (candidates.length === 0) {
        return makeUnavailable(
          "no-oauth-client",
          "refresh_token from " +
            refreshSource +
            " but no OAuth client_id/secret found (tokenFileClient=" +
            (tokHasClient ? "yes" : "no") +
            ", binFound=" +
            binStats.found +
            ", binCids=" +
            binStats.cids +
            ", binSecs=" +
            binStats.secs +
            ")",
        );
      }
      let lastOauthErr = "";
      let tried = 0;
      for (let i = 0; i < candidates.length; i += 1) {
        const cand = candidates[i];
        tried += 1;
        let rTok;
        try {
          rTok = await __fetch("https://oauth2.googleapis.com/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              client_id: cand.id,
              client_secret: cand.s,
              refresh_token: refresh,
              grant_type: "refresh_token",
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (err) {
          return makeUnavailable(
            "oauth-token-network",
            "POST oauth2.googleapis.com/token failed (" + cand.src + "): " + shortErr(err),
          );
        }
        let jTok = null;
        try {
          jTok = await rTok.json();
        } catch {}
        if (!rTok.ok) {
          const errCode = jTok?.error ? String(jTok.error) : "";
          const errDesc = jTok?.error_description ? String(jTok.error_description) : "";
          lastOauthErr =
            "HTTP " + rTok.status + (errCode ? " " + errCode : "") + (errDesc ? ": " + safeText(errDesc, 80) : "") + " (src=" + cand.src + ")";
          const retryableClient =
            errCode === "invalid_client" || errCode === "unauthorized_client" || rTok.status === 401;
          if (retryableClient) {
            if (i === candidates.length - 1 && !binScanned) scanBinaryCandidates();
            continue;
          }
          return makeUnavailable("oauth-token-http", lastOauthErr);
        }
        if (!jTok?.access_token) {
          const keys = jTok && typeof jTok === "object" ? Object.keys(jTok).slice(0, 6).join(",") : "none";
          return makeUnavailable("oauth-token-http", "HTTP 200 missing access_token (keys=" + keys + ")");
        }
        accessToken = jTok.access_token;
        caches.tok = {
          refresh,
          accessToken,
          expiresAt: nowFn() + Math.max(300, Number(jTok.expires_in) || 3600) * 1000,
        };
        caches.meta = { id: cand.id, s: cand.s };
        break;
      }
      if (!accessToken) {
        return makeUnavailable(
          "oauth-token-http",
          "Token refresh failed across " + tried + " client candidate(s): " + (lastOauthErr || "unknown"),
        );
      }
    }

    const hosts = [
      { name: "daily-sandbox", url: "https://daily-cloudcode-pa.sandbox.googleapis.com" },
      { name: "prod", url: "https://cloudcode-pa.googleapis.com" },
    ];
    if (caches.host) {
      hosts.sort((a, b) => (a.name === caches.host ? -1 : b.name === caches.host ? 1 : 0));
    } else if (caches.proj?.host) {
      hosts.sort((a, b) => (a.url === caches.proj.host ? -1 : b.url === caches.proj.host ? 1 : 0));
    }
    const hdrs = {
      Authorization: "Bearer " + accessToken,
      "Content-Type": "application/json",
      "User-Agent": "antigravity/1.15.8 " + __platform + "/" + __arch,
    };
    let fm = null;
    let fmHost = "";
    let sawEmpty200 = false;
    let empty200Keys = [];
    const hostTraces = [];
    async function fetchGeminiWindows(project) {
      // The Hub summary reports both periods for this authenticated provider instance.
      const response = await __fetch("https://daily-cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary", {
        method: "POST",
        headers: { ...hdrs, "User-Agent": "antigravity/hub/2.24.0 " + __platform + "/" + __arch },
        body: JSON.stringify(project ? { project } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return [];
      const summary = await response.json();
      const buckets = (summary.groups ?? []).flatMap(group => group?.buckets ?? []);
      const windows = [];
      for (const period of ["weekly", "5h"]) {
        const id = "gemini-" + period;
        const bucket = buckets.find(b => b?.bucketId === id && b.window === period && !b.disabled);
        const remaining = bucket?.remainingFraction;
        if (!Number.isFinite(remaining) || remaining < 0 || remaining > 1) continue;
        const weekly = period === "weekly";
        windows.push({
          id, kind: weekly ? "weekly" : "session", label: weekly ? "Gemini · Weekly" : "Gemini · 5-hour",
          usedPercent: Math.round((1 - remaining) * 1000) / 10,
          windowDurationMins: weekly ? 7 * 24 * 60 : 300,
          ...(Date.parse(bucket.resetTime) > 0 ? { resetsAt: bucket.resetTime } : {}),
        });
      }
      return windows;
    }
    let summaryRequest;

    for (const host of hosts) {
      let lcTrace = "";
      let fmTrace = "";
      try {
        let proj =
          caches.proj && caches.proj.host === host.url && caches.proj.refresh === refresh
            ? caches.proj.proj
            : tokProjectId;
        if (proj) {
          lcTrace = caches.proj && caches.proj.host === host.url ? "cached" : "tok";
        } else {
          try {
            const rLc = await __fetch(host.url + "/v1internal:loadCodeAssist", {
              method: "POST",
              headers: hdrs,
              body: JSON.stringify({ metadata: { ideType: "ANTIGRAVITY" } }),
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (rLc.ok) {
              const lc = await rLc.json().catch(() => null);
              proj =
                typeof lc?.cloudaicompanionProject === "string"
                  ? lc.cloudaicompanionProject
                  : lc?.cloudaicompanionProject?.id || null;
              if (proj) caches.proj = { host: host.url, refresh, proj };
              lcTrace = "200(proj=" + (proj ? "yes" : "no") + ")";
            } else {
              lcTrace = "HTTP" + rLc.status;
            }
          } catch (err) {
            lcTrace = "net:" + shortErr(err);
            hostTraces.push(host.name + "[lc=" + lcTrace + ",fm=skip]");
            continue;
          }
        }

        // A shared Keychain fallback cannot identify which T3 instance owns the buckets.
        if (refreshSource !== "keychain") summaryRequest ??= fetchGeminiWindows(proj).catch(() => []);
        const rFm = await __fetch(host.url + "/v1internal:fetchAvailableModels", {
          method: "POST",
          headers: hdrs,
          body: JSON.stringify(proj ? { project: proj } : {}),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!rFm.ok) {
          let errHint = "";
          try {
            const ej = await rFm.json();
            errHint = ej?.error?.status || ej?.error?.message || "";
          } catch {}
          fmTrace = "HTTP" + rFm.status + (errHint ? "(" + safeText(errHint, 40) + ")" : "");
          hostTraces.push(host.name + "[lc=" + lcTrace + ",fm=" + fmTrace + "]");
          continue;
        }
        const body = await rFm.json().catch(() => null);
        const modelCount = body?.models && typeof body.models === "object" ? Object.keys(body.models).length : 0;
        if (modelCount > 0) {
          fm = body;
          fmHost = host.name;
          caches.host = host.name;
          fmTrace = "200(models=" + modelCount + ")";
          hostTraces.push(host.name + "[lc=" + lcTrace + ",fm=" + fmTrace + "]");
          break;
        }
        sawEmpty200 = true;
        empty200Keys = body && typeof body === "object" ? Object.keys(body).slice(0, 6) : [];
        fmTrace = "200(models=0)";
        hostTraces.push(host.name + "[lc=" + lcTrace + ",fm=" + fmTrace + "]");
      } catch (err) {
        fmTrace = "net:" + shortErr(err);
        hostTraces.push(host.name + "[lc=" + (lcTrace || "skip") + ",fm=" + fmTrace + "]");
      }
    }

    geminiQuotaWindows = (await summaryRequest) ?? [];
    if (!fm || !fm.models) {
      if (sawEmpty200) {
        return makeUnavailable(
          "empty-models",
          "fetchAvailableModels returned 0 models (" +
            hostTraces.join("; ") +
            (empty200Keys.length ? "; keys=[" + empty200Keys.join(",") + "]" : "") +
            ")",
        );
      }
      return makeUnavailable("cloudcode-api-error", "Cloud Code API failed (" + hostTraces.join("; ") + ")");
    }

    const stats = {
      nonTab: 0,
      withQuotaInfo: 0,
      withRemaining: 0,
      withResetTime: 0,
      missingRemainingOnly: 0,
      missingResetOnly: 0,
      missingBoth: 0,
    };
    const sampleSlugs = [];
    const sampleQuotaKeys = new Set();
    const parsedItems = [];

    for (const [rawSlug, info] of Object.entries(fm.models)) {
      const slug = String(rawSlug || "").replace(/^models\//i, "");
      const low = slug.toLowerCase();
      if (!low || low.startsWith("tab_")) continue;
      stats.nonTab += 1;
      if (sampleSlugs.length < 3) sampleSlugs.push(slug);
      const qi = info?.quotaInfo || info?.quota_info || null;
      if (!qi || typeof qi !== "object") continue;
      stats.withQuotaInfo += 1;
      for (const k of Object.keys(qi)) {
        if (sampleQuotaKeys.size < 6) sampleQuotaKeys.add(k);
      }
      const rawRem = qi.remainingFraction !== undefined ? qi.remainingFraction : qi.remaining_fraction;
      const rawReset = qi.resetTime !== undefined ? qi.resetTime : qi.reset_time;
      const numRem = rawRem !== undefined && rawRem !== null && rawRem !== "" ? Number(rawRem) : NaN;
      const hasRem = Number.isFinite(numRem);
      const resetMs = rawReset ? Date.parse(String(rawReset)) : NaN;
      const hasReset = Number.isFinite(resetMs);
      if (hasRem) stats.withRemaining += 1;
      if (hasReset) stats.withResetTime += 1;
      if (hasRem && !hasReset) stats.missingResetOnly += 1;
      else if (!hasRem && hasReset) stats.missingRemainingOnly += 1;
      else if (!hasRem && !hasReset) stats.missingBoth += 1;
      parsedItems.push({
        slug,
        low,
        displayName: String(info?.displayName || info?.display_name || info?.model || ""),
        hasRem,
        rem: hasRem ? Math.max(0, Math.min(1, numRem)) : null,
        hasReset,
        resetIso: hasReset ? new Date(resetMs).toISOString() : void 0,
      });
    }

    if (stats.withQuotaInfo === 0) {
      return makeUnavailable(
        "no-quota-info",
        "host=" + fmHost + " models=" + stats.nonTab + ": 0 models contain quotaInfo (sample=" + sampleSlugs.join(",") + ")",
        "probeFailed",
        { host: fmHost, stats, hostTraces },
      );
    }

    // Plan A: if ZERO models returned remainingFraction, do not fabricate 0% — report exact field counts
    if (stats.withRemaining === 0) {
      return makeUnavailable(
        "missing-quota-fields",
        "host=" +
          fmHost +
          " models=" +
          stats.nonTab +
          ": quotaInfo=" +
          stats.withQuotaInfo +
          ", remainingFraction=0, resetTime=" +
          stats.withResetTime +
          " (missingRemainingOnly=" +
          stats.missingRemainingOnly +
          ", missingBoth=" +
          stats.missingBoth +
          ", keys=[" +
          [...sampleQuotaKeys].join(",") +
          "])",
        "probeFailed",
        { host: fmHost, stats, hostTraces },
      );
    }

    const pickLowest = (entries) => {
      if (!entries.length) return null;
      let best = null;
      for (const item of entries) {
        const rem = Number(item.rem);
        if (!Number.isFinite(rem)) continue;
        if (!best || rem < best.rem) best = item;
      }
      return best;
    };

    const geminiPro = [];
    const geminiFlash = [];
    const geminiAll = [];
    const claudeAll = [];
    const gptAll = [];
    const unmatchedSamples = [];

    for (const item of parsedItems) {
      // Plan A: when response DOES emit remainingFraction on other models, resetTime-only implies proto3 zero-omission (0%)
      let effRem = item.rem;
      if (!item.hasRem) {
        if (!item.hasReset) continue;
        effRem = 0;
      }
      const rec = { slug: item.slug, rem: effRem, resetIso: item.resetIso };
      const low = item.low;
      const dispLow = item.displayName.toLowerCase();
      if (low.startsWith("gemini-") || /\bgemini\b/.test(dispLow)) {
        geminiAll.push(rec);
        if (/(?:pro|neon|argon|carbon|hydrogen|ultra)/.test(low + " " + dispLow)) geminiPro.push(rec);
        else geminiFlash.push(rec);
      } else if (low.startsWith("claude-") || /\bclaude\b/.test(dispLow)) {
        claudeAll.push(rec);
      } else if (low.startsWith("gpt-") || /\bgpt\b/.test(dispLow)) {
        gptAll.push(rec);
      } else if (unmatchedSamples.length < 3) {
        unmatchedSamples.push(item.slug + (item.displayName ? "(" + safeText(item.displayName, 24) + ")" : ""));
      }
    }

    const toWin = (id, label, rec) => {
      const win = {
        id,
        kind: "session",
        label,
        usedPercent: Math.max(0, Math.min(100, Math.round((1 - rec.rem) * 1000) / 10)),
        windowDurationMins: 300,
      };
      if (rec.resetIso) win.resetsAt = rec.resetIso;
      return win;
    };

    const windows = [];
    const gp = pickLowest(geminiPro);
    const gf = pickLowest(geminiFlash);
    if (gp && gf && (Math.abs(gp.rem - gf.rem) > 0.005 || gp.resetIso !== gf.resetIso)) {
      windows.push(toWin("gemini-pro-session", "Gemini Pro", gp));
      windows.push(toWin("gemini-flash-session", "Gemini Flash", gf));
    } else {
      const ga = pickLowest(geminiAll);
      if (ga) windows.push(toWin("gemini-session", "Gemini", ga));
    }
    const ca = pickLowest(claudeAll);
    if (ca) windows.push(toWin("claude-session", "Claude", ca));
    const ga3 = pickLowest(gptAll);
    if (ga3 && (!ca || Math.abs(ga3.rem - ca.rem) > 0.005 || ga3.resetIso !== ca.resetIso)) {
      windows.push(toWin("gpt-session", "GPT", ga3));
    }

    if (windows.length === 0) {
      return makeUnavailable(
        "unmatched-model-slugs",
        "host=" +
          fmHost +
          " models=" +
          stats.nonTab +
          ": remainingFraction=" +
          stats.withRemaining +
          ", 0 matched gemini/claude/gpt (sample=" +
          unmatchedSamples.join(",") +
          ")",
        "probeFailed",
        { host: fmHost, stats, hostTraces },
      );
    }

    const result = {
      checkedAt: new Date(nowFn()).toISOString(), windows,
      ...(geminiQuotaWindows.length ? { geminiQuotaWindows } : {}),
    };
    emitDiag({ ok: true, stage: "ok", host: fmHost, stats, hostTraces, windows });
    return result;
  } catch (err) {
    return makeUnavailable("unexpected-error", shortErr(err));
  }
}

export function patchServerBundle(src) {
  let out = src;

  // 1. Surface custom Claude API endpoints cleanly in Usage -> Limits (v0.1.13/v0.1.14 unminified + v0.1.15 minified)
  if (!out.includes('id: "custom_api"') && !out.includes('id:"custom_api"')) {
    out = out.replace(
      /usageLimits:\s*resetCredits\s*\?\s*\{\s*\.\.\.usageLimits,\s*resetCredits\s*\}\s*:\s*usageLimits/g,
      `usageLimits: resetCredits ? { ...usageLimits, resetCredits } : (customApiEndpoint && usageLimits.unavailable ? { checkedAt: usageCheckedAt, windows: [{ id: "custom_api", kind: "other", label: endpoint ? "API · " + endpoint.replace(/^https?:\\/\\//, "") : "Custom API", usedPercent: 0 }] } : usageLimits)`,
    );
    if (!out.includes('id: "custom_api"')) {
      out = out.replace(
        /(let ([A-Za-z0-9_$]+)=(?:[A-Za-z0-9_$]+\.settingsBaseUrl\?\?)?\(yield\*[A-Za-z0-9_$]+\([^)]+\)\)\.ANTHROPIC_BASE_URL\?\?[A-Za-z0-9_$]+\.ANTHROPIC_BASE_URL,([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\(\2\)!==void 0,([A-Za-z0-9_$]+)=\3\?URL\.parse\(\2\?\.trim\(\)\?\?[`"'][`"']\)\?\.origin:void 0;[\s\S]{0,1600}?([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\.usageCheckedAt\?\?[A-Za-z0-9_$]+,([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\.usage\?[\s\S]{0,240}?,([A-Za-z0-9_$]+)=[\s\S]{0,520}?usageLimits:)(\7\?\{\.\.\.\6,resetCredits:\7\}:\6)/,
        (_, pre, _baseVar, isCustomVar, originVar, checkedAtVar, ulVar, rcVar) =>
          `${pre}(${rcVar}?{...${ulVar},resetCredits:${rcVar}}:(${isCustomVar}&&${ulVar}.unavailable?{checkedAt:${checkedAtVar},windows:[{id:"custom_api",kind:"other",label:${originVar}?"API · "+${originVar}.replace(/^https?:\\/\\//,""):"Custom API",usedPercent:0}]}:${ulVar}))`,
      );
    }
  }

  // 2. Per-instance Antigravity OAuth file isolation on macOS:
  //    - Only pass SSH_CONNECTION when this profile ALREADY has antigravity-oauth-token (so browser OAuth sign-in still works when signing in).
  //    - Auto-heal v1.1.2's overly aggressive readdirSync SSH_CONNECTION patch if present.
  //    - Before starting a new sign-in on a profile without antigravity-oauth-token, if another profile already has its own file, clear shared macOS Keychain so Google browser OAuth opens cleanly for a second account.
  //    - Right after onAuthenticated succeeds, snapshot the newly authorized macOS Keychain token into this profile's own antigravity-oauth-token file (0600) and drop stale acp_token.json so quota probe syncs immediately.
  const safeSshExpr = `...(auth.authMethod === "oauth-personal" && (() => { try { return process.getBuiltinModule("node:fs").existsSync(profile.acpDirectory + "/antigravity-oauth-token"); } catch { return false; } })() ? { SSH_CONNECTION: "127.0.0.1 0 127.0.0.1 0" } : {}),`;
  if (out.includes("readdirSync(__p.dirname(profile.geminiHome))")) {
    out = out.replace(
      /\.\.\.\(auth\.authMethod === "oauth-personal" && \(\(\) => \{[\s\S]*?readdirSync\(__p\.dirname\(profile\.geminiHome\)\)[\s\S]*?\}\)\(\) \? \{ SSH_CONNECTION: "127\.0\.0\.1 0 127\.0\.0\.1 0" \} : \{\}\),/,
      () => safeSshExpr,
    );
  } else if (out.includes("AGY_ACP_FORCE_FILE_STORAGE") && !out.includes('"/antigravity-oauth-token"')) {
    out = out.replace(
      /(GEMINI_HOME:\s*profile\.geminiHome,\s*AGY_ACP_FORCE_FILE_STORAGE:\s*"1",)/,
      (_, prefix) => `${prefix} ${safeSshExpr}`,
    );
  }

  if (out.includes("onAuthenticated: (started, runtime) =>") && !out.includes("__t3SnapshotAgyOAuth")) {
    out = out.replace(
      `const authFlow = yield* makeAntigravityAuth({\n\t\t\tinstanceId,\n\t\t\tmakeRuntime: makeDisposableRuntime,\n\t\t\tonAuthenticated: (started, runtime) => suspend(() => provider.onSignedIn).pipe(andThen(publishCatalog(started, runtime))),\n\t\t\tonSignedOut: suspend(() => provider.onSignedOut),`,
      `const __t3SnapshotAgyOAuth = () => {
			try {
				if (process.platform !== "darwin") return;
				const __fs = process.getBuiltinModule("node:fs");
				const __p = process.getBuiltinModule("node:path");
				const __cp = process.getBuiltinModule("node:child_process");
				const __oauthPath = __p.join(profileDirectory, "antigravity-acp", "antigravity-oauth-token");
				const __acpPath = __p.join(profileDirectory, "antigravity-acp", "acp_token.json");
				if (!__fs.existsSync(__oauthPath)) {
					const __kc = __cp.execFileSync("security", ["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
					const __json = __kc.startsWith("go-keyring-base64:") ? Buffer.from(__kc.slice(18), "base64").toString("utf8") : __kc;
					if (__json.startsWith("{") && __json.includes("refresh_token")) {
						__fs.mkdirSync(__p.dirname(__oauthPath), { recursive: true });
						__fs.writeFileSync(__oauthPath, __json, { mode: 384 });
						try { if (__fs.existsSync(__acpPath)) __fs.unlinkSync(__acpPath); } catch {}
					}
				}
			} catch {}
		};
		const __t3ClearAgyOAuth = () => {
			try {
				const __fs = process.getBuiltinModule("node:fs");
				const __p = process.getBuiltinModule("node:path");
				for (const __f of ["antigravity-oauth-token", "acp_token.json"]) {
					const __fp = __p.join(profileDirectory, "antigravity-acp", __f);
					if (__fs.existsSync(__fp)) __fs.unlinkSync(__fp);
				}
			} catch {}
		};
		const __t3PrepareAgySignIn = () => {
			try {
				if (process.platform !== "darwin") return;
				const __fs = process.getBuiltinModule("node:fs");
				const __p = process.getBuiltinModule("node:path");
				const __cp = process.getBuiltinModule("node:child_process");
				const __oauthPath = __p.join(profileDirectory, "antigravity-acp", "antigravity-oauth-token");
				if (__fs.existsSync(__oauthPath)) __fs.unlinkSync(__oauthPath);
				const __acpPath = __p.join(profileDirectory, "antigravity-acp", "acp_token.json");
				if (__fs.existsSync(__acpPath)) __fs.unlinkSync(__acpPath);
				const __parent = __p.dirname(profileDirectory);
				const __siblings = __fs.readdirSync(__parent).filter((d) => !d.startsWith(".") && __p.join(__parent, d) !== profileDirectory);
				const __sibTokens = new Set();
				for (const d of __siblings) {
					try {
						const fp = __p.join(__parent, d, "antigravity-acp", "antigravity-oauth-token");
						if (!__fs.existsSync(fp)) continue;
						const parsed = JSON.parse(__fs.readFileSync(fp, "utf8"));
						const rt = parsed?.token?.refresh_token || parsed?.refresh_token;
						if (typeof rt === "string" && rt.length > 0) __sibTokens.add(rt);
					} catch {}
				}
				if (__sibTokens.size > 0) {
					try {
						const __kc = __cp.execFileSync("security", ["find-generic-password", "-s", "gemini", "-a", "antigravity", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
						const __json = __kc.startsWith("go-keyring-base64:") ? Buffer.from(__kc.slice(18), "base64").toString("utf8") : __kc;
						const __kcParsed = JSON.parse(__json);
						const __kcRt = __kcParsed?.token?.refresh_token || __kcParsed?.refresh_token;
						if (typeof __kcRt === "string" && __sibTokens.has(__kcRt)) {
							__cp.execFileSync("security", ["delete-generic-password", "-s", "gemini", "-a", "antigravity"], { stdio: "ignore" });
						}
					} catch {}
				}
			} catch {}
		};
		const authFlow = yield* makeAntigravityAuth({
			instanceId,
			makeRuntime: (runtimeOpts) => { if (runtimeOpts && runtimeOpts.onAuthorizationUrl) __t3PrepareAgySignIn(); return makeDisposableRuntime(runtimeOpts); },
			onAuthenticated: (started, runtime) => sync(__t3SnapshotAgyOAuth).pipe(andThen(suspend(() => provider.onSignedIn)), andThen(publishCatalog(started, runtime))),
			onSignedOut: sync(__t3ClearAgyOAuth).pipe(andThen(suspend(() => provider.onSignedOut))),`,
    );
  } else if (!out.includes("__t3SnapshotAgyOAuth") && /onAuthenticated:\([A-Za-z0-9_$]+,[A-Za-z0-9_$]+\)=>/.test(out)) {
    // v0.1.15+ minified makeAntigravityAuth caller (comma-separated declaration)
    const minAuthRe = /([A-Za-z0-9_$]+)=yield\*([A-Za-z0-9_$]+)\(\{instanceId:([A-Za-z0-9_$]+),makeRuntime:([A-Za-z0-9_$]+),onAuthenticated:\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)=>([A-Za-z0-9_$]+)\(\(\)=>([A-Za-z0-9_$]+)\.onSignedIn\)\.pipe\(([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+)\(\5,\6\)\)\),onSignedOut:\7\(\(\)=>\8\.onSignedOut\),/;
    const minAuthMatch = out.match(minAuthRe);
    const syncFnMatch = out.match(/\b([A-Za-z0-9_$]+)\(\(\)=>\{[A-Za-z0-9_$]+\.signal/);
    const profVarMatch = minAuthMatch
      ? out.slice(Math.max(0, minAuthMatch.index - 5000), minAuthMatch.index + 5000).match(/profileDirectory:([A-Za-z0-9_$]+),authMethod:/)
      : null;
    if (minAuthMatch && syncFnMatch && profVarMatch) {
      const [fullM, flowVar, makeAuthFn, instVar, makeRtVar, a1, a2, suspFn, provVar, andThenFn, pubCatFn] = minAuthMatch;
      const syncFn = syncFnMatch[1];
      const profVar = profVarMatch[1];
      const minOAuthBindings = `__t3SnapshotAgyOAuth=()=>{try{if(process.platform!=="darwin")return;const __fs=process.getBuiltinModule("node:fs"),__p=process.getBuiltinModule("node:path"),__cp=process.getBuiltinModule("node:child_process"),__oauthPath=__p.join(${profVar},"antigravity-acp","antigravity-oauth-token"),__acpPath=__p.join(${profVar},"antigravity-acp","acp_token.json");if(!__fs.existsSync(__oauthPath)){const __kc=__cp.execFileSync("security",["find-generic-password","-s","gemini","-a","antigravity","-w"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim();const __json=__kc.startsWith("go-keyring-base64:")?Buffer.from(__kc.slice(18),"base64").toString("utf8"):__kc;if(__json.startsWith("{")&&__json.includes("refresh_token")){__fs.mkdirSync(__p.dirname(__oauthPath),{recursive:!0});__fs.writeFileSync(__oauthPath,__json,{mode:384});try{if(__fs.existsSync(__acpPath))__fs.unlinkSync(__acpPath)}catch{}}}}catch{}},__t3ClearAgyOAuth=()=>{try{const __fs=process.getBuiltinModule("node:fs"),__p=process.getBuiltinModule("node:path");for(const __f of["antigravity-oauth-token","acp_token.json"]){const __fp=__p.join(${profVar},"antigravity-acp",__f);if(__fs.existsSync(__fp))__fs.unlinkSync(__fp)}}catch{}},__t3PrepareAgySignIn=()=>{try{if(process.platform!=="darwin")return;const __fs=process.getBuiltinModule("node:fs"),__p=process.getBuiltinModule("node:path"),__cp=process.getBuiltinModule("node:child_process");for(const __f of["antigravity-oauth-token","acp_token.json"]){const __fp=__p.join(${profVar},"antigravity-acp",__f);if(__fs.existsSync(__fp))__fs.unlinkSync(__fp)}const __parent=__p.dirname(${profVar}),__siblings=__fs.readdirSync(__parent).filter(d=>!d.startsWith(".")&&__p.join(__parent,d)!==${profVar}),__sibTokens=new Set;for(const d of __siblings){try{const fp=__p.join(__parent,d,"antigravity-acp","antigravity-oauth-token");if(!__fs.existsSync(fp))continue;const parsed=JSON.parse(__fs.readFileSync(fp,"utf8")),rt=parsed?.token?.refresh_token||parsed?.refresh_token;if(typeof rt==="string"&&rt.length>0)__sibTokens.add(rt)}catch{}}if(__sibTokens.size>0){try{const __kc=__cp.execFileSync("security",["find-generic-password","-s","gemini","-a","antigravity","-w"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim(),__json=__kc.startsWith("go-keyring-base64:")?Buffer.from(__kc.slice(18),"base64").toString("utf8"):__kc,__kcParsed=JSON.parse(__json),__kcRt=__kcParsed?.token?.refresh_token||__kcParsed?.refresh_token;if(typeof __kcRt==="string"&&__sibTokens.has(__kcRt))__cp.execFileSync("security",["delete-generic-password","-s","gemini","-a","antigravity"],{stdio:"ignore"})}catch{}}}catch{}},${flowVar}=yield*${makeAuthFn}({instanceId:${instVar},makeRuntime:__ro=>{if(__ro&&__ro.onAuthorizationUrl)__t3PrepareAgySignIn();return ${makeRtVar}(__ro)},onAuthenticated:(${a1},${a2})=>${syncFn}(__t3SnapshotAgyOAuth).pipe(${andThenFn}(${suspFn}(()=>${provVar}.onSignedIn)),${andThenFn}(${pubCatFn}(${a1},${a2}))),onSignedOut:${syncFn}(__t3ClearAgyOAuth).pipe(${andThenFn}(${suspFn}(()=>${provVar}.onSignedOut))),`;
      out = out.replace(fullM, () => minOAuthBindings);
    }
  }

  // 3. v1.4.8 Hardened Local macOS Disk Cache Preview (GET) & Safe Cleanup (POST-only) API (S1)
  if (out.includes("const layerAssetRoute =") && !out.includes("__t3CacheApiHandle")) {
    const assetRouteHead = out.match(
      /const layerAssetRoute = ([A-Za-z0-9_$]+)\("GET", `\$\{ASSET_ROUTE_PREFIX\}\/\*`, gen\(function\* \(\) \{[\s\S]{0,360}?if \(isNone\(url\)\) return ([A-Za-z0-9_$]+)\("Bad Request", \{ status: 400 \}\);/,
    );
    const addRouteFn = assetRouteHead ? assetRouteHead[1] : "add$2";
    const textReplyFn = assetRouteHead ? assetRouteHead[2] : "text$4";
    const cacheHelperDef = `const __t3CacheApiHandle = (request, url, isCleanPost) => {
	const hdrs = request?.headers || {};
	const hdr = (k) => {
		const v = hdrs[k] ?? hdrs[k.toLowerCase()];
		return Array.isArray(v) ? String(v[0] || "") : String(v || "");
	};
	const origin = hdr("origin");
	const sfs = hdr("sec-fetch-site").toLowerCase();
	const allowedOrigin = !origin || DESKTOP_RENDERER_ORIGINS.includes(origin) || /^https?:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?$/i.test(origin);
	if (hdr("x-t3-quota-ui") !== "1" || !allowedOrigin || sfs === "cross-site") {
		return ${textReplyFn}(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
	}
	const __fs = process.getBuiltinModule("node:fs");
	const __p = process.getBuiltinModule("node:path");
	const __os = process.getBuiltinModule("node:os");
	const __home = __os.homedir();
	const __isSafeDir = (dir) => {
		try { const st = __fs.lstatSync(dir); return st.isDirectory() && !st.isSymbolicLink(); } catch { return false; }
	};
	const __collectDirs = () => {
		const agyRoot = __p.join(__home, ".t3", "userdata", "providers", "antigravity");
		const agyLogs = [], agyCaches = [];
		try {
			if (__isSafeDir(agyRoot)) {
				for (const d of __fs.readdirSync(agyRoot)) {
					if (d.startsWith(".")) continue;
					const lp = __p.join(agyRoot, d, "antigravity-acp", "log");
					const cp = __p.join(agyRoot, d, "antigravity-acp", "cache");
					if (__isSafeDir(lp)) agyLogs.push(lp);
					if (__isSafeDir(cp)) agyCaches.push(cp);
				}
			}
		} catch {}
		const libCaches = [];
		try {
			const lc = __p.join(__home, "Library", "Caches");
			if (__isSafeDir(lc)) {
				for (const d of __fs.readdirSync(lc)) {
					const fp = __p.join(lc, d);
					if (/^(t3|com\\.t3tools|t3code)/i.test(d) && __isSafeDir(fp)) libCaches.push(fp);
				}
			}
		} catch {}
		const gpuCaches = [];
		try {
			const asDir = __p.join(__home, "Library", "Application Support");
			if (__isSafeDir(asDir)) {
				for (const d of __fs.readdirSync(asDir)) {
					if (/^t3/i.test(d)) {
						for (const sub of ["GPUCache", "Code Cache", "Cache", "DawnGraphiteCache", "DawnWebGPUCache"]) {
							const sp = __p.join(asDir, d, sub);
							if (__isSafeDir(sp)) gpuCaches.push(sp);
						}
					}
				}
			}
		} catch {}
		const staleBackups = [];
		try {
			const bRoot = __p.join(__home, ".t3", "quota-ui-backups");
			if (__isSafeDir(bRoot)) {
				for (const d of __fs.readdirSync(bRoot)) {
					if (d.startsWith(".")) continue;
					const bp = __p.join(bRoot, d);
					if (!__isSafeDir(bp)) continue;
					let targetApp = "";
					let recordedVer = "";
					try { targetApp = __fs.readFileSync(__p.join(bp, "target-app.txt"), "utf8").trim(); } catch {}
					try { recordedVer = __fs.readFileSync(__p.join(bp, "version.txt"), "utf8").trim(); } catch {}
					let isStale = false;
					if (targetApp && !__fs.existsSync(targetApp)) {
						isStale = true;
					} else if (targetApp && recordedVer) {
						try {
							const plist = __fs.readFileSync(__p.join(targetApp, "Contents", "Info.plist"), "utf8");
							const vm = plist.match(/<key>CFBundleShortVersionString<\\/key>\\s*<string>([^<]+)<\\/string>/);
							const installedVer = vm ? vm[1].trim() : "";
							if (installedVer && installedVer !== recordedVer) isStale = true;
						} catch {}
					}
					if (isStale) staleBackups.push(bp);
				}
			}
		} catch {}
		const __ACTIVE_T3_LOGS = new Set(["desktop.trace.ndjson", "server.trace.ndjson", "renderer-history.ndjson"]);
		return [
			{ id: "t3-logs", labelZh: "T3 历史运行日志", labelEn: "T3 Historical Logs", descZh: "仅清理历史轮转日志与旧会话日志（保留当前活跃日志）", descEn: "Rotated & historical logs only (keeps active log files)", displayPath: "~/.t3/userdata/logs", dirs: [__p.join(__home, ".t3", "userdata", "logs")].filter(__isSafeDir), skipFile: (full, name, root) => __p.dirname(full) === root && __ACTIVE_T3_LOGS.has(name), defaultSelected: true },
			{ id: "agy-logs", labelZh: "Antigravity 进程日志", labelEn: "Antigravity ACP Logs", descZh: "多实例 ACP 历史调试日志", descEn: "Historical ACP server debug logs", displayPath: "~/.t3/userdata/providers/antigravity/*/antigravity-acp/log", dirs: agyLogs, defaultSelected: true },
			{ id: "agy-cache", labelZh: "Antigravity 临时缓存", labelEn: "Antigravity Temp Cache", descZh: "可安全重建的临时运行缓存（不动登录凭证）", descEn: "Rebuildable runtime cache (keeps auth tokens)", displayPath: "~/.t3/userdata/providers/antigravity/*/antigravity-acp/cache", dirs: agyCaches, defaultSelected: true },
			{ id: "app-caches", labelZh: "macOS 应用系统缓存", labelEn: "macOS App Caches", descZh: "系统级缓存与更新残留包", descEn: "System-level caches & updater artifacts", displayPath: "~/Library/Caches/t3*", dirs: libCaches, defaultSelected: true },
			{ id: "electron-gpu", labelZh: "Electron GPU / 编译缓存", labelEn: "Electron GPU & Code Cache", descZh: "Chromium 渲染与 JS 字节码缓存", descEn: "Chromium GPU & JS bytecode cache", displayPath: "~/Library/Application Support/t3*/{GPUCache,Code Cache,Cache}", dirs: gpuCaches, defaultSelected: true },
			{ id: "old-backups", labelZh: "过期补丁备份", labelEn: "Stale Patch Backups", descZh: "已升级或已卸载应用的旧版 app.asar 备份（自动保留当前版本备份）", descEn: "Outdated app.asar backups from older/removed apps (keeps active backup)", displayPath: "~/.t3/quota-ui-backups", dirs: staleBackups, removeRoot: true, defaultSelected: false }
		];
	};
	const __statDir = (dir, skipFile, rootDir = dir) => {
		let bytes = 0, files = 0;
		if (!__isSafeDir(dir)) return { bytes, files };
		const stack = [dir];
		while (stack.length) {
			const cur = stack.pop();
			let ents;
			try { ents = __fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
			for (const e of ents) {
				if (e.isSymbolicLink()) continue;
				const full = __p.join(cur, e.name);
				if (e.isDirectory()) { if (__isSafeDir(full)) stack.push(full); }
				else if (e.isFile()) {
					if (typeof skipFile === "function" && skipFile(full, e.name, rootDir)) continue;
					try { const st = __fs.lstatSync(full); if (!st.isSymbolicLink() && st.isFile()) { bytes += st.size; files += 1; } } catch {}
				}
			}
		}
		return { bytes, files };
	};
	const __cleanDir = (dir, skipFile, rootDir = dir) => {
		let freed = 0, removed = 0;
		if (!__isSafeDir(dir)) return { freed, removed };
		let ents;
		try { ents = __fs.readdirSync(dir, { withFileTypes: true }); } catch { return { freed, removed }; }
		for (const e of ents) {
			if (e.isSymbolicLink()) continue;
			const full = __p.join(dir, e.name);
			if (e.isDirectory()) {
				if (!__isSafeDir(full)) continue;
				const sub = __cleanDir(full, skipFile, rootDir);
				freed += sub.freed; removed += sub.removed;
				try { __fs.rmdirSync(full); } catch {}
			} else if (e.isFile()) {
				if (typeof skipFile === "function" && skipFile(full, e.name, rootDir)) continue;
				try { const st = __fs.lstatSync(full); if (!st.isSymbolicLink() && st.isFile()) { __fs.unlinkSync(full); freed += st.size; removed += 1; } } catch {}
			}
		}
		return { freed, removed };
	};
	const defs = __collectDirs();
	let freedBytes = 0, removedFiles = 0;
	if (isCleanPost && url.value.searchParams.get("confirm") === "1") {
		const allow = new Set((url.value.searchParams.get("ids") || "").split(",").filter(Boolean));
		for (const def of defs) {
			if (!allow.has(def.id)) continue;
			for (const d of def.dirs) {
				if (__isSafeDir(d)) {
					const r = __cleanDir(d, def.skipFile, d);
					freedBytes += r.freed; removedFiles += r.removed;
					if (def.removeRoot) { try { __fs.rmdirSync(d); } catch {} }
				}
			}
		}
	}
	const items = defs.map((def) => {
		let bytes = 0, files = 0;
		for (const d of def.dirs) { if (__isSafeDir(d)) { const s = __statDir(d, def.skipFile, d); bytes += s.bytes; files += s.files; } }
		return { id: def.id, labelZh: def.labelZh, labelEn: def.labelEn, descZh: def.descZh, descEn: def.descEn, displayPath: def.displayPath, defaultSelected: def.defaultSelected !== false, bytes, files };
	});
	return ${textReplyFn}(JSON.stringify({ freedBytes, removedFiles, items }), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
};
const layerT3CacheCleanRoute = ${addRouteFn}("POST", \`\${ASSET_ROUTE_PREFIX}/__t3_cache_clean\`, gen(function* () {
	const request = yield* HttpServerRequest;
	const url = requestUrl(request);
	if (isNone(url)) return ${textReplyFn}("Bad Request", { status: 400 });
	return __t3CacheApiHandle(request, url, true);
}));
const layerAssetRoute =`;
    out = out.replace("const layerAssetRoute =", () => cacheHelperDef);
    out = out.replace(
      `const suffix = url.value.pathname.slice(\`\${ASSET_ROUTE_PREFIX}/\`.length);`,
      () => `const suffix = url.value.pathname.slice(\`\${ASSET_ROUTE_PREFIX}/\`.length);
	if (suffix === "__t3_cache_clean") return ${textReplyFn}(JSON.stringify({ error: "Method Not Allowed" }), { status: 405, headers: { "content-type": "application/json; charset=utf-8", "allow": "POST" } });
	if (suffix === "__t3_cache_scan") return __t3CacheApiHandle(request, url, false);`,
    );
    out = out.replace(
      "layerAssetRoute, layerAttachmentUploadRoute",
      () => "layerAssetRoute, layerT3CacheCleanRoute, layerAttachmentUploadRoute",
    );
  } else if (!out.includes("__t3CacheApiHandle")) {
    // v0.1.15+ minified HTTP asset route (comma-separated declaration)
    const minAssetRe =
      /([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(`GET`,`\$\{([A-Za-z0-9_$]+)\}\/\*`,([A-Za-z0-9_$]+)\(function\*\(\)\{let ([A-Za-z0-9_$]+)=yield\*([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)=([A-Za-z0-9_$]+)\(\5\);if\(([A-Za-z0-9_$]+)\(\7\)\)return ([A-Za-z0-9_$]+)\(`Bad Request`,\{status:400\}\);let ([A-Za-z0-9_$]+)=\7\.value\.pathname\.slice\(`\$\{\3\}\/`\.length\),/;
    const minAssetMatch = out.match(minAssetRe);
    if (minAssetMatch) {
      const [
        fullM, assetRouteVar, addRouteFn, prefixVar, genFn, reqVar, httpReqTag,
        urlVar, reqUrlFn, isNoneFn, textReplyFn, suffixVar,
      ] = minAssetMatch;
      const minCacheHelper = `__t3CacheApiHandle=(request,url,isCleanPost)=>{const hdrs=request?.headers||{};const hdr=k=>{const v=hdrs[k]??hdrs[k.toLowerCase()];return Array.isArray(v)?String(v[0]||""):String(v||"")};const origin=hdr("origin");const sfs=hdr("sec-fetch-site").toLowerCase();const allowedOrigin=!origin||/^(?:https?:\\/\\/(?:127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?|(?:file|app|t3code|capacitor):\\/\\/.*)$/i.test(origin);if(hdr("x-t3-quota-ui")!=="1"||!allowedOrigin||sfs==="cross-site"){return ${textReplyFn}(JSON.stringify({error:"Forbidden"}),{status:403,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}})}const __fs=process.getBuiltinModule("node:fs"),__p=process.getBuiltinModule("node:path"),__os=process.getBuiltinModule("node:os"),__home=__os.homedir();const __isSafeDir=dir=>{try{const st=__fs.lstatSync(dir);return st.isDirectory()&&!st.isSymbolicLink()}catch{return !1}};const __collectDirs=()=>{const agyRoot=__p.join(__home,".t3","userdata","providers","antigravity"),agyLogs=[],agyCaches=[];try{if(__isSafeDir(agyRoot)){for(const d of __fs.readdirSync(agyRoot)){if(d.startsWith("."))continue;const lp=__p.join(agyRoot,d,"antigravity-acp","log"),cp=__p.join(agyRoot,d,"antigravity-acp","cache");if(__isSafeDir(lp))agyLogs.push(lp);if(__isSafeDir(cp))agyCaches.push(cp)}}}catch{}const libCaches=[];try{const lc=__p.join(__home,"Library","Caches");if(__isSafeDir(lc)){for(const d of __fs.readdirSync(lc)){const fp=__p.join(lc,d);if(/^(t3|com\\.t3tools|t3code)/i.test(d)&&__isSafeDir(fp))libCaches.push(fp)}}}catch{}const gpuCaches=[];try{const asDir=__p.join(__home,"Library","Application Support");if(__isSafeDir(asDir)){for(const d of __fs.readdirSync(asDir)){if(/^t3/i.test(d)){for(const sub of["GPUCache","Code Cache","Cache","DawnGraphiteCache","DawnWebGPUCache"]){const sp=__p.join(asDir,d,sub);if(__isSafeDir(sp))gpuCaches.push(sp)}}}}}catch{}const staleBackups=[];try{const bRoot=__p.join(__home,".t3","quota-ui-backups");if(__isSafeDir(bRoot)){for(const d of __fs.readdirSync(bRoot)){if(d.startsWith("."))continue;const bp=__p.join(bRoot,d);if(!__isSafeDir(bp))continue;let targetApp="",recordedVer="";try{targetApp=__fs.readFileSync(__p.join(bp,"target-app.txt"),"utf8").trim()}catch{}try{recordedVer=__fs.readFileSync(__p.join(bp,"version.txt"),"utf8").trim()}catch{}let isStale=!1;if(targetApp&&!__fs.existsSync(targetApp))isStale=!0;else if(targetApp&&recordedVer){try{const plist=__fs.readFileSync(__p.join(targetApp,"Contents","Info.plist"),"utf8"),vm=plist.match(/<key>CFBundleShortVersionString<\\/key>\\s*<string>([^<]+)<\\/string>/),installedVer=vm?vm[1].trim():"";if(installedVer&&installedVer!==recordedVer)isStale=!0}catch{}}if(isStale)staleBackups.push(bp)}}}catch{}const __ACTIVE_T3_LOGS=new Set(["desktop.trace.ndjson","server.trace.ndjson","renderer-history.ndjson"]);return[{id:"t3-logs",labelZh:"T3 历史运行日志",labelEn:"T3 Historical Logs",descZh:"仅清理历史轮转日志与旧会话日志（保留当前活跃日志）",descEn:"Rotated & historical logs only (keeps active log files)",displayPath:"~/.t3/userdata/logs",dirs:[__p.join(__home,".t3","userdata","logs")].filter(__isSafeDir),skipFile:(full,name,root)=>__p.dirname(full)===root&&__ACTIVE_T3_LOGS.has(name),defaultSelected:!0},{id:"agy-logs",labelZh:"Antigravity 进程日志",labelEn:"Antigravity ACP Logs",descZh:"多实例 ACP 历史调试日志",descEn:"Historical ACP server debug logs",displayPath:"~/.t3/userdata/providers/antigravity/*/antigravity-acp/log",dirs:agyLogs,defaultSelected:!0},{id:"agy-cache",labelZh:"Antigravity 临时缓存",labelEn:"Antigravity Temp Cache",descZh:"可安全重建的临时运行缓存（不动登录凭证）",descEn:"Rebuildable runtime cache (keeps auth tokens)",displayPath:"~/.t3/userdata/providers/antigravity/*/antigravity-acp/cache",dirs:agyCaches,defaultSelected:!0},{id:"app-caches",labelZh:"macOS 应用系统缓存",labelEn:"macOS App Caches",descZh:"系统级缓存与更新残留包",descEn:"System-level caches & updater artifacts",displayPath:"~/Library/Caches/t3*",dirs:libCaches,defaultSelected:!0},{id:"electron-gpu",labelZh:"Electron GPU / 编译缓存",labelEn:"Electron GPU & Code Cache",descZh:"Chromium 渲染与 JS 字节码缓存",descEn:"Chromium GPU & JS bytecode cache",displayPath:"~/Library/Application Support/t3*/{GPUCache,Code Cache,Cache}",dirs:gpuCaches,defaultSelected:!0},{id:"old-backups",labelZh:"过期补丁备份",labelEn:"Stale Patch Backups",descZh:"已升级或已卸载应用的旧版 app.asar 备份（自动保留当前版本备份）",descEn:"Outdated app.asar backups from older/removed apps (keeps active backup)",displayPath:"~/.t3/quota-ui-backups",dirs:staleBackups,removeRoot:!0,defaultSelected:!1}]};const __statDir=(dir,skipFile,rootDir=dir)=>{let bytes=0,files=0;if(!__isSafeDir(dir))return{bytes,files};const stack=[dir];while(stack.length){const cur=stack.pop();let ents;try{ents=__fs.readdirSync(cur,{withFileTypes:!0})}catch{continue}for(const e of ents){if(e.isSymbolicLink())continue;const full=__p.join(cur,e.name);if(e.isDirectory()){if(__isSafeDir(full))stack.push(full)}else if(e.isFile()){if(typeof skipFile==="function"&&skipFile(full,e.name,rootDir))continue;try{const st=__fs.lstatSync(full);if(!st.isSymbolicLink()&&st.isFile()){bytes+=st.size;files+=1}}catch{}}}}return{bytes,files}};const __cleanDir=(dir,skipFile,rootDir=dir)=>{let freed=0,removed=0;if(!__isSafeDir(dir))return{freed,removed};let ents;try{ents=__fs.readdirSync(dir,{withFileTypes:!0})}catch{return{freed,removed}}for(const e of ents){if(e.isSymbolicLink())continue;const full=__p.join(dir,e.name);if(e.isDirectory()){if(!__isSafeDir(full))continue;const sub=__cleanDir(full,skipFile,rootDir);freed+=sub.freed;removed+=sub.removed;try{__fs.rmdirSync(full)}catch{}}else if(e.isFile()){if(typeof skipFile==="function"&&skipFile(full,e.name,rootDir))continue;try{const st=__fs.lstatSync(full);if(!st.isSymbolicLink()&&st.isFile()){__fs.unlinkSync(full);freed+=st.size;removed+=1}}catch{}}}return{freed,removed}};const defs=__collectDirs();let freedBytes=0,removedFiles=0;if(isCleanPost&&url.value.searchParams.get("confirm")==="1"){const allow=new Set((url.value.searchParams.get("ids")||"").split(",").filter(Boolean));for(const def of defs){if(!allow.has(def.id))continue;for(const d of def.dirs){if(__isSafeDir(d)){const r=__cleanDir(d,def.skipFile,d);freedBytes+=r.freed;removedFiles+=r.removed;if(def.removeRoot){try{__fs.rmdirSync(d)}catch{}}}}}}const items=defs.map(def=>{let bytes=0,files=0;for(const d of def.dirs){if(__isSafeDir(d)){const s=__statDir(d,def.skipFile,d);bytes+=s.bytes;files+=s.files}}return{id:def.id,labelZh:def.labelZh,labelEn:def.labelEn,descZh:def.descZh,descEn:def.descEn,displayPath:def.displayPath,defaultSelected:def.defaultSelected!==!1,bytes,files}});return ${textReplyFn}(JSON.stringify({freedBytes,removedFiles,items}),{status:200,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}})},__t3LayerCacheCleanRoute=${addRouteFn}("POST",\`\${${prefixVar}}/__t3_cache_clean\`,${genFn}(function*(){const __req=yield*${httpReqTag},__url=${reqUrlFn}(__req);if(${isNoneFn}(__url))return ${textReplyFn}("Bad Request",{status:400});return __t3CacheApiHandle(__req,__url,!0)})),`;
      const patchedAssetHead =
        minCacheHelper +
        fullM.slice(0, -1) +
        `;if(${suffixVar}==="__t3_cache_clean")return ${textReplyFn}(JSON.stringify({error:"Method Not Allowed"}),{status:405,headers:{"content-type":"application/json; charset=utf-8",allow:"POST"}});if(${suffixVar}==="__t3_cache_scan")return __t3CacheApiHandle(${reqVar},${urlVar},!1);let `;
      out = out.replace(fullM, () => patchedAssetHead);
      const mountRe = new RegExp(`(,${assetRouteVar.replace(/\$/g, "\\$")},)([A-Za-z0-9_$]+,)`);
      out = out.replace(mountRe, "$1__t3LayerCacheCleanRoute,$2");
    }
  }

  // 5. v0.1.13+ Native Antigravity / Gemini Live Quota Poller (dynamically extracts get/update/enrichSnapshot for 0.1.13 & 0.1.14+)
  const agyDefIdx = out.indexOf("const makeAntigravityProvider =");
  const agyEnrichMatch =
    agyDefIdx !== -1
      ? out
          .slice(agyDefIdx, agyDefIdx + 28000)
          .match(
            /enrichSnapshot:\s*\(\{\s*publishSnapshot\s*\}\)\s*=>\s*([^\n]+runForEach\(\(state\)\s*=>\s*options\.stampIdentity\(state\.draft\)\.pipe\(flatMap\(publishSnapshot\)\)\)\))/,
          )
      : null;
  if (agyDefIdx !== -1 && agyEnrichMatch && !out.includes("__t3FetchAgyQuotaV13")) {
    const agyBody = out.slice(agyDefIdx, agyDefIdx + 28000);
    const agyGetFn = agyBody.match(/\b(get(?:\$\d+)?)\(metadata\)/)?.[1] || "get$6";
    const agyUpdateFn = agyBody.match(/\b(update(?:\$\d+)?)\(metadata,/)?.[1] || "update$4";
    const agyEnrichFull = agyEnrichMatch[0];
    const agyEnrichExpr = agyEnrichMatch[1];
    out = out.replace(
      /const provider = yield\* makeAntigravityProvider\(settings, \{\s*environment: processEnvironment,/,
      (m) => m.replace("environment: processEnvironment,", "profileDirectory,\n\t\t\tenvironment: processEnvironment,"),
    );
    out = out.replace(
      /const refreshUsage = fn\("AntigravityProvider\.refreshUsage"\)\(function\* \(throttled = false\) \{/,
      (m) => `${m}\n\t\treturn;`,
    );
    const __agyFetcherSrc = fetchAntigravityQuotaWithDiagnostics.toString().replace(/^export\s+/, "");
    const agyQuotaPollerBlock = `	const __t3AgyQuotaCaches = { tok: null, proj: null, meta: null };
	let __t3AgyLastLogSig = "";
	let __t3AgyFailStreak = 0;
	let __t3AgyGeminiFailStreak = 0;
	const __t3QuotaSig = (ul) => (ul ? JSON.stringify({ w: ul.windows || [], u: ul.unavailable || null, gemini: ul.geminiQuotaWindows }) : "");
	const __t3FetchAgyQuotaCore = ${__agyFetcherSrc};
	const __t3FetchAgyQuotaV13 = () => __t3FetchAgyQuotaCore({
		profileDirectory: options.profileDirectory,
		authType: options.auth?.type,
		caches: __t3AgyQuotaCaches
	});
	const __t3ApplyAgyQuotaOnce = ${agyGetFn}(metadata).pipe(
		flatMap((beforeState) => {
			if (!settings.enabled || beforeState.draft.auth.status === "unauthenticated") return void_;
			const beforeRev = beforeState.authRevision;
			const authStatus = beforeState.draft.auth.status;
			return promise(() => __t3FetchAgyQuotaV13()).pipe(
				flatMap((limits) => {
					if (!limits || !settings.enabled) return void_;
					const isProbeFail = limits.unavailable?.reason === "probeFailed";
					const isNoTokBeforeAuth = isProbeFail && authStatus === "unknown" && typeof limits.unavailable?.message === "string" && limits.unavailable.message.startsWith("[agy-quota:no-refresh-token]");
					if (isNoTokBeforeAuth) return void_;
					const prevLim = beforeState.draft.usageLimits;
					const hadValidWins = Boolean(prevLim && ((!prevLim.unavailable && Array.isArray(prevLim.windows) && prevLim.windows.length > 0) || prevLim.geminiQuotaWindows?.length > 0));
					if (isProbeFail) {
						__t3AgyFailStreak += 1;
						const logSig = "fail:" + (limits.unavailable?.message || "");
						if (logSig !== __t3AgyLastLogSig) {
							__t3AgyLastLogSig = logSig;
							try { console.warn("[t3code-quota-ui][antigravity-quota]", limits.unavailable?.message || "probeFailed"); } catch {}
						}
						if (hadValidWins && __t3AgyFailStreak < 3) {
							if (!limits.geminiQuotaWindows?.length) return void_;
							limits = { ...prevLim, geminiQuotaWindows: limits.geminiQuotaWindows };
						}
					} else {
						if (__t3AgyFailStreak > 0 && __t3AgyLastLogSig.startsWith("fail:")) {
							const okSig = "ok:" + (limits.windows?.length || 0);
							__t3AgyLastLogSig = okSig;
							try { console.info("[t3code-quota-ui][antigravity-quota] recovered (" + (limits.windows?.length || 0) + " window(s))"); } catch {}
						}
						__t3AgyFailStreak = 0;
						if (limits.geminiQuotaWindows?.length) {
							__t3AgyGeminiFailStreak = 0;
						} else if (prevLim?.geminiQuotaWindows?.length && __t3AgyGeminiFailStreak < 3) {
							__t3AgyGeminiFailStreak += 1;
							limits = { ...limits, geminiQuotaWindows: prevLim.geminiQuotaWindows };
						} else {
							__t3AgyGeminiFailStreak = 0;
						}
					}
					const sig = __t3QuotaSig(limits);
					if (sig === __t3QuotaSig(prevLim)) return void_;
					return ${agyUpdateFn}(metadata, (state) => {
						if (state.authRevision !== beforeRev || state.draft.auth.status === "unauthenticated") return state;
						if (sig === __t3QuotaSig(state.draft.usageLimits)) return state;
						return {
							...state,
							draft: { ...state.draft, usageLimits: limits }
						};
					});
				})
			);
		}),
		orElseSucceed(() => void 0)
	);
	const __t3AgyQuotaLoop = !settings.enabled
		? void_
		: forever(__t3ApplyAgyQuotaOnce.pipe(flatMap(() => sleep("60 seconds"))));
	const managed = yield* makeManagedServerProvider({
		quotaFromProviderDraft: true,`;
    const agyManagedIdx = out.indexOf("\tconst managed = yield* makeManagedServerProvider({", agyDefIdx);
    if (agyManagedIdx !== -1 && agyManagedIdx < agyDefIdx + 28000) {
      out =
        out.slice(0, agyManagedIdx) +
        agyQuotaPollerBlock +
        out.slice(agyManagedIdx + "\tconst managed = yield* makeManagedServerProvider({".length);
    }
    out = out.replace(
      agyEnrichFull,
      () => `enrichSnapshot: ({ publishSnapshot }) => all([\n\t\t${agyEnrichExpr},\n\t\t__t3AgyQuotaLoop\n\t], { concurrency: "unbounded" })`,
    );
    out = out.replace(
      /const clearAccountMetadata = fn\("AntigravityProvider\.clearAccountMetadata"\)\(function\* \(\) \{([\s\S]{0,600}?)supportsTextGeneration: false/,
      (m) => m.replace("supportsTextGeneration: false", "supportsTextGeneration: false,\n\t\t\t\tusageLimits: void 0").replace("if (!settings.enabled) return;", "if (!settings.enabled) return;\n\t\t__t3AgyLastLogSig = \"\";\n\t\t__t3AgyFailStreak = 0;\n\t\t__t3AgyGeminiFailStreak = 0;\n\t\t__t3AgyQuotaCaches.tok = null;\n\t\t__t3AgyQuotaCaches.proj = null;\n\t\t__t3AgyQuotaCaches.meta = null;"),
    );
  } else if (!out.includes("__t3FetchAgyQuotaV13")) {
    // v0.1.15+ minified makeAntigravityProvider (Rolldown output)
    const minFpHeadRe = /([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\(`makeAntigravityProvider`\)\(function\*\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{/;
    const minFpMatch = out.match(minFpHeadRe);
    if (minFpMatch) {
      const [ , fpFnName, settingsVar, optsVar ] = minFpMatch;
      const fpIdx = minFpMatch.index;
      const fpBody = out.slice(fpIdx, fpIdx + 12000);
      const metaMatch = fpBody.match(/([A-Za-z0-9_$]+)=yield\*[A-Za-z0-9_$]+\(\{draft:[A-Za-z0-9_$]+,authRevision:0(?:,[^}]+)?\}\)/);
      const genMatch = fpBody.match(/=([A-Za-z0-9_$]+)\(function\*\(\)\{/);
      const managedMatch = fpBody.match(/([A-Za-z0-9_$]+)=yield\*([A-Za-z0-9_$]+)\(\{resolveMaintenance:/);
      const enrichMatchV15 = fpBody.match(
        /enrichSnapshot:\(\{publishSnapshot:([A-Za-z0-9_$]+)\}\)=>([^\n;}]+\.pipe\([A-Za-z0-9_$]+\([A-Za-z0-9_$]+=>[A-Za-z0-9_$]+\.stampIdentity\([A-Za-z0-9_$]+\.draft\)\.pipe\([A-Za-z0-9_$]+\(\1\)\)\)\))/,
      );
      const enrichMatchV17 = !enrichMatchV15
        ? fpBody.match(
            /enrichSnapshot:(\(\{[^}]*publishSnapshot:[A-Za-z0-9_$]+[^}]*\}\))=>([\s\S]{0,420}?\.stampIdentity\([A-Za-z0-9_$]+\)\)\)\}\)\)\))/,
          )
        : null;
      const enrichMatch = enrichMatchV15 || enrichMatchV17;
      const tryPromiseMatch = out.match(/([A-Za-z0-9_$]+)\(\{try:(?:\(\)|[A-Za-z0-9_$]+)=>new Promise\(\(/);
      const allMatch = out.match(/=yield\*([A-Za-z0-9_$]+)\(\[[^\]]+\],\{concurrency:`unbounded`\}\)/);
      const metaVar = metaMatch?.[1];
      const getMatch = metaVar ? fpBody.match(new RegExp(`yield\\*([A-Za-z0-9_$]+)\\(${metaVar.replace(/\$/g, "\\$")}\\)`)) : null;
      const updMatch = metaVar
        ? fpBody.match(new RegExp(`([A-Za-z0-9_$]+)\\(${metaVar.replace(/\$/g, "\\$")},[A-Za-z0-9_$]+=>\\(\\{\\.\\.\\.[A-Za-z0-9_$]+,draft:\\{`)) ||
          fpBody.match(new RegExp(`([A-Za-z0-9_$]+)\\(${metaVar.replace(/\$/g, "\\$")},([A-Za-z0-9_$]+)=>\\2\\.draft\\.auth\\.status===\`unauthenticated\`\\?\\2:\\{\\.\\.\\.\\2,draft:\\{`))
        : null;
      if (metaVar && genMatch && managedMatch && enrichMatch && tryPromiseMatch && allMatch && getMatch && updMatch) {
        const genFn = genMatch[1];
        const getFn = getMatch[1];
        const updFn = updMatch[1];
        const tryPromiseFn = tryPromiseMatch[1];
        const allFn = allMatch[1];
        const enrichArgsExpr = enrichMatchV15 ? `({publishSnapshot:${enrichMatchV15[1]}})` : enrichMatchV17[1];
        const origEnrichExpr = enrichMatch[2];

        // 1. Pass profileDirectory into makeAntigravityProvider caller
        const callRe = new RegExp(
          `(profileDirectory:([A-Za-z0-9_$]+),authMethod:[\\s\\S]{0,400}?yield\\*${fpFnName.replace(/\$/g, "\\$")}\\([A-Za-z0-9_$]+,\\{)(environment:)`,
        );
        out = out.replace(callRe, (_, pre, profVar, envKey) => `${pre}profileDirectory:${profVar},${envKey}`);

        // 2. Short-circuit native AntigravityProvider.refreshUsage to avoid colliding with our 5h+weekly poller
        const usageGateMatch = fpBody.match(
          /AntigravityProvider\.refreshUsage`\)\(function\*\([^)]*\)\{if\(!([A-Za-z0-9_$]+)\.probeUsage(?:\|\|\(yield\*[A-Za-z0-9_$]+\))?\)return;if\(!\(yield\*([A-Za-z0-9_$]+)\)\)return yield\*([A-Za-z0-9_$]+);/,
        );
        const usageAccessGuard = usageGateMatch
          ? `if(!(yield*${usageGateMatch[2]}))return yield*${usageGateMatch[3]};`
          : "";
        const nativeKeychainFallback = `if(limits&&limits.unavailable?.reason==="probeFailed"&&typeof limits.unavailable?.message==="string"&&limits.unavailable.message.startsWith("[agy-quota:no-refresh-token]")&&${optsVar}.probeUsage){const __nat=yield*${optsVar}.probeUsage;if(__nat&&(!__nat.unavailable||(Array.isArray(__nat.windows)&&__nat.windows.length>0)))limits=__nat;}`;
        out = out.replace(
          /([A-Za-z0-9_$]+\(`AntigravityProvider\.refreshUsage`\)\(function\*\([^)]*\)\{)/,
          "$1return;",
        );

        // 3. Inject quota poller bindings right before managed = yield* makeManagedServerProvider({ ... })
        const __agyFetcherSrc = fetchAntigravityQuotaWithDiagnostics.toString().replace(/^export\s+/, "");
        const agyMinBlock = `__t3AgyQuotaCaches={tok:null,proj:null,meta:null},__t3AgyState={lastLogSig:"",failStreak:0,geminiFailStreak:0},__t3QuotaSig=ul=>ul?JSON.stringify({w:ul.windows||[],u:ul.unavailable||null,gemini:ul.geminiQuotaWindows}):"",__t3FetchAgyQuotaCore=${__agyFetcherSrc},__t3FetchAgyQuotaV13=()=>__t3FetchAgyQuotaCore({profileDirectory:${optsVar}.profileDirectory,authType:${optsVar}.auth?.type,caches:__t3AgyQuotaCaches}),__t3ApplyAgyQuotaOnce=${genFn}(function*(){const beforeState=yield*${getFn}(${metaVar});if(!${settingsVar}.enabled||beforeState.draft.auth.status==="unauthenticated")return;${usageAccessGuard}const beforeRev=beforeState.authRevision,authStatus=beforeState.draft.auth.status;let limits=yield*${tryPromiseFn}({try:async()=>{try{return await __t3FetchAgyQuotaV13()}catch{return null}},catch:()=>null});${nativeKeychainFallback}if(!limits||!${settingsVar}.enabled)return;const isProbeFail=limits.unavailable?.reason==="probeFailed";const isNoTokBeforeAuth=isProbeFail&&authStatus==="unknown"&&typeof limits.unavailable?.message==="string"&&limits.unavailable.message.startsWith("[agy-quota:no-refresh-token]");if(isNoTokBeforeAuth)return;const prevLim=beforeState.draft.usageLimits;const hadValidWins=Boolean(prevLim&&((!prevLim.unavailable&&Array.isArray(prevLim.windows)&&prevLim.windows.length>0)||prevLim.geminiQuotaWindows?.length>0));if(isProbeFail){__t3AgyState.failStreak+=1;const logSig="fail:"+(limits.unavailable?.message||"");if(logSig!==__t3AgyState.lastLogSig){__t3AgyState.lastLogSig=logSig;try{console.warn("[t3code-quota-ui][antigravity-quota]",limits.unavailable?.message||"probeFailed")}catch{}}if(hadValidWins&&__t3AgyState.failStreak<3){if(!limits.geminiQuotaWindows?.length)return;limits={...prevLim,geminiQuotaWindows:limits.geminiQuotaWindows}}}else{if(__t3AgyState.failStreak>0&&__t3AgyState.lastLogSig.startsWith("fail:")){__t3AgyState.lastLogSig="ok:"+(limits.windows?.length||0);try{console.info("[t3code-quota-ui][antigravity-quota] recovered ("+(limits.windows?.length||0)+" window(s))")}catch{}}__t3AgyState.failStreak=0;if(limits.geminiQuotaWindows?.length){__t3AgyState.geminiFailStreak=0}else if(prevLim?.geminiQuotaWindows?.length&&__t3AgyState.geminiFailStreak<3){__t3AgyState.geminiFailStreak+=1;limits={...limits,geminiQuotaWindows:prevLim.geminiQuotaWindows}}else{__t3AgyState.geminiFailStreak=0}}const sig=__t3QuotaSig(limits);if(sig===__t3QuotaSig(prevLim))return;yield*${updFn}(${metaVar},state=>{if(state.authRevision!==beforeRev||state.draft.auth.status==="unauthenticated")return state;if(sig===__t3QuotaSig(state.draft.usageLimits))return state;return{...state,draft:{...state.draft,usageLimits:limits}}})}),__t3AgyQuotaLoop=${genFn}(function*(){if(!${settingsVar}.enabled)return;for(;;){yield*__t3ApplyAgyQuotaOnce;yield*${tryPromiseFn}({try:sig=>new Promise(res=>{if(sig?.aborted){res();return}const tm=setTimeout(res,60000);sig?.addEventListener("abort",()=>{clearTimeout(tm);res()},{once:!0})}),catch:()=>void 0})}}),${managedMatch[1]}=yield*${managedMatch[2]}({quotaFromProviderDraft:!0,resolveMaintenance:`;

        const minManagedPos = out.indexOf(managedMatch[0], fpIdx);
        if (minManagedPos !== -1) {
          out =
            out.slice(0, minManagedPos) +
            agyMinBlock +
            out.slice(minManagedPos + managedMatch[0].length);
        }

        // 4. Merge __t3AgyQuotaLoop into enrichSnapshot
        out = out.replace(
          enrichMatch[0],
          () => `enrichSnapshot:${enrichArgsExpr}=>${allFn}([${origEnrichExpr},__t3AgyQuotaLoop],{concurrency:"unbounded"})`,
        );

        // 5. Reset quota caches on clearAccountMetadata
        out = out.replace(
          /([A-Za-z0-9_$]+\(`AntigravityProvider\.clearAccountMetadata`\)\(function\*\(\)\{if\(yield\*[A-Za-z0-9_$]+,![A-Za-z0-9_$]+\.enabled\)return;)/,
          '$1__t3AgyState.lastLogSig="";__t3AgyState.failStreak=0;__t3AgyState.geminiFailStreak=0;__t3AgyQuotaCaches.tok=null;__t3AgyQuotaCaches.proj=null;__t3AgyQuotaCaches.meta=null;',
        );
      }
    }
  }

  // 6. Guard Antigravity model catalog against degraded session/resume or configOptions updates returning [].
  //    When agy_acp_server authenticate times out or flakes, it still returns success with fieldCount:0 and
  //    session/resume omits configOptions/models (fieldCount:2). Without this guard, onSessionStarted sets
  //    status:"ready" + models:[] and wipes the global catalog & disk cache.
  if (!out.includes("__t3AgyM")) {
    out = out.replace(
      /(\b(?:let|const)\s*\{\s*message\s*:\s*[A-Za-z0-9_$]+\s*,\s*\.\.\.([A-Za-z0-9_$]+)\s*\}\s*=\s*[A-Za-z0-9_$]+\.draft[\s\S]{0,650}?\bmodels\s*:\s*)(buildAntigravityModelsFromSession\([^)]+\))([\s\S]{0,220}?isOtherAccount\((\2(?:\.auth\.email)?)\s*,\s*([A-Za-z0-9_$]+)\))/,
      (_, pre, draftVar, callExpr, post, otherArg, emailVar) =>
        `${pre}((__t3AgyM)=>__t3AgyM.length>0||isOtherAccount(${otherArg},${emailVar})?__t3AgyM:(${draftVar}.models?.length?${draftVar}.models:__t3AgyM))(${callExpr})${post}`,
    );
  }
  if (!out.includes("__t3AgyCfgGuard")) {
    const cfgV17Re =
      /(AntigravityProvider\.onConfigOptionsUpdated[`"']\)\(function\*\([^)]*\)\{[\s\S]{0,200}?if\([A-Za-z0-9_$]+\.draft\.auth\.status!==[`"']authenticated[`"']\)return ([A-Za-z0-9_$]+\(\));\s*\b(?:let|const)\s+([A-Za-z0-9_$]+)\s*=\s*buildAntigravityModelsFromSession\([^)]+\)\s*;)/;
    if (cfgV17Re.test(out)) {
      out = out.replace(
        cfgV17Re,
        (_, pre, noneExpr, modelsVar) => `${pre}if(${modelsVar}.length===0)return ${noneExpr};/*__t3AgyCfgGuard*/`,
      );
    } else {
      out = out.replace(
        /(AntigravityProvider\.onConfigOptionsUpdated[`"']\)\(function\*\([^)]*\)\{[\s\S]{0,260}?\b(?:let|const)\s+([A-Za-z0-9_$]+)\s*=\s*buildAntigravityModelsFromSession\([^)]+\)\s*;)/,
        (_, pre, modelsVar) => `${pre}if(${modelsVar}.length===0)return;/*__t3AgyCfgGuard*/`,
      );
    }
  }

  return out;
}

export function patchQuotaPublisherBundle(pubText) {
  let pubUpdated = pubText.replace(
    /\}, state\.snapshot\.usageLimits\);(\s*if \()(state\.published && )?(equals\(state\.snapshot, merged\)\))/,
    (_, ifPrefix, pubGuard = "", eqTail) =>
      `}, input.quotaFromProviderDraft ? nextSnapshot.usageLimits : state.snapshot.usageLimits);${ifPrefix}${pubGuard}${eqTail}`,
  );
  // v0.1.15+ minified makeManagedServerProvider & publishEnrichedSnapshot
  if (!pubUpdated.includes("__t3QuotaFromDraft") && !pubUpdated.includes("input.quotaFromProviderDraft ?")) {
    const minMgrRe = /([A-Za-z0-9_$]+\(`makeManagedServerProvider`\)\(function\*\(([A-Za-z0-9_$]+)\)\{)/;
    const minPubRe = /([A-Za-z0-9_$]+\(`publishEnrichedSnapshot`\)\(function\*\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{let [A-Za-z0-9_$]+=yield\*[A-Za-z0-9_$]+\([A-Za-z0-9_$]+,([A-Za-z0-9_$]+)=>\{if\(\4\.enrichmentGeneration!==\2\)return\[null,\4\];let [A-Za-z0-9_$]+=withUsageLimits\([^;]+?,)(\4\.snapshot\.usageLimits)(\);return \4\.published&&)/;
    if (minMgrRe.test(pubUpdated) && minPubRe.test(pubUpdated)) {
      pubUpdated = pubUpdated.replace(
        minMgrRe,
        (_, head, outerParam) => `${head}const __t3QuotaFromDraft=Boolean(${outerParam}.quotaFromProviderDraft);`,
      );
      pubUpdated = pubUpdated.replace(
        minPubRe,
        (_, pre, _genArg, snapArg, stateArg, oldUl, tail) =>
          `${pre}(__t3QuotaFromDraft?${snapArg}.usageLimits:${oldUl})${tail}`,
      );
    }
  }
  pubUpdated = pubUpdated.replace(
    /return \{\s*\.\.\.probed,\s*checkedAt:\s*published\.checkedAt,\s*windows:\s*published\.windows\s*\};/,
    (m) =>
      m.replace(
        "windows: published.windows",
        "windows: published.windows,\n\t\t...(published.geminiQuotaWindows?.length && !probed.geminiQuotaWindows?.length ? { geminiQuotaWindows: published.geminiQuotaWindows } : {})",
      ),
  );
  // v0.1.15–0.1.17+ minified resolveUsageLimitsAfterProbe
  if (!pubUpdated.includes("geminiQuotaWindows:")) {
    pubUpdated = pubUpdated.replace(
      /(function resolveUsageLimitsAfterProbe\([A-Za-z0-9_$]+\)\{let\{published:([A-Za-z0-9_$]+),probed:([A-Za-z0-9_$]+)(?:,[^}]+)?\}=[A-Za-z0-9_$]+;[\s\S]{0,900}?\.\.\.\3,checkedAt:\2\.checkedAt,windows:\2\.windows)(\})/,
      (_, pre, pubVar, probeVar, close) =>
        `${pre},...(${pubVar}.geminiQuotaWindows?.length&&!${probeVar}.geminiQuotaWindows?.length?{geminiQuotaWindows:${pubVar}.geminiQuotaWindows}:{})}${close.slice(1)}`,
    );
  }
  // Retain cached Antigravity models when an enabled, installed, authenticated snapshot emits models:[]
  // (protects even right after server restart before draft.models has been populated in-memory).
  // Still clears cleanly on sign-out (auth.status === "unauthenticated"), disable, or uninstall.
  if (!pubUpdated.includes("__t3AgyRetainModels")) {
    pubUpdated = pubUpdated.replace(
      /(mergeProviderModels\s*=\s*\(([A-Za-z0-9_$]+)\s*,\s*[A-Za-z0-9_$]+\s*,\s*([A-Za-z0-9_$]+)\)\s*=>\s*\{[\s\S]{0,420}?\bif\s*\()([A-Za-z0-9_$]+)(\s*&&\s*\3\.length\s*===\s*0\s*&&\s*([A-Za-z0-9_$]+)\.length\s*>\s*0\)\s*return\s+\6\s*;)/,
      (_, pre, snapVar, _nextVar, retainVar, tail) =>
        `${pre}(${retainVar}||(${snapVar}.driver==="antigravity"&&${snapVar}.enabled&&${snapVar}.installed&&${snapVar}.auth?.status==="authenticated")/*__t3AgyRetainModels*/)${tail}`,
    );
  }
  return pubUpdated;
}

// Leave download, admission, shutdown and failed-install recovery with the desktop updater.
export function patchDesktopUpdateBundle(src, lang) {
  if (src.includes("T3_GLASS_EXPECTED_VERSION")) return src;
  const install = /yield\* electronUpdater\.quitAndInstall\(\{\s*isSilent: true,\s*isForceRunAfter: true\s*\}\);/;
  return src.replace(install, native => `if (environment.platform === "darwin" && !mockUpdates && policy.feedUrl === void 0 &&
        /^\\d+\\.\\d+\\.\\d+$/.test(environment.appVersion) && /^\\d+\\.\\d+\\.\\d+$/.test(downloadedVersion)) {
      yield* tryPromise({
        try: async () => {
          const path = require("node:path");
          const electron = require("electron");
          const app = path.resolve(process.resourcesPath, "../..");
          const installer = path.join(process.resourcesPath, "t3-glass", "install.sh");
          await new Promise((resolve, reject) => {
            require("node:child_process").execFile("/bin/bash", [
              installer, "--update", "--app", app, "--lang", ${JSON.stringify(lang)}
            ], {
              cwd: require("node:os").tmpdir(),
              env: { ...process.env, T3_GLASS_EXPECTED_VERSION: downloadedVersion }
            }, error => error ? reject(error) : resolve());
          });
          electron.app.relaunch({ args: [] });
          electron.autoUpdater.emit("before-quit-for-update");
          electron.app.quit();
        },
        catch: cause => new ElectronUpdaterQuitAndInstallError({
          channel: "latest", isSilent: true, isForceRunAfter: true, cause
        })
      });
    } else {
      ${native}
    }`);
}

// Floating Liquid Glass Desktop Notification HUD (focus-safe, full-screen-aware, ad-hoc-codesign-proof)
export function patchDesktopNotificationMainBundle(src) {
  if (src.includes(DESKTOP_NOTIF_MAIN_VERSION)) return src;
  if (src.includes("__t3CreateGlassNotificationHud") || src.includes("__t3InstallGlassNotificationHud")) return src;
  const anchorRe =
    /(const installNotificationBadge = fn\("desktop\.ipc\.installNotificationBadge"\)\(function\* \(\) \{\s*const ipc = yield\* DesktopIpc;\s*const app = yield\* ElectronApp;\s*const platform = yield\* Platform;\s*const clear = \(\) => \{[\s\S]{0,220}?)(for \(const window of electron\.BrowserWindow\.getAllWindows\(\)\) if \(!window\.isDestroyed\(\)\) window\.webContents\.send\(SET_NOTIFICATION_BADGE_CHANNEL\);)(\s*\};[\s\S]{0,600}?yield\* app\.on\("browser-window-focus", clear\);)\s*yield\* app\.on\("before-quit", clear\);\s*yield\* addFinalizer\(\(\) => sync\(clear\)\);/;
  if (!anchorRe.test(src)) return src;

  let next = src;

  // Exclude HUD window from ElectronWindow.currentMainOrFirst (macOS Dock reopen), syncAllAppearance (transparency), and sendAll
  if (next.includes("auxiliaryWindows.has(window)")) {
    const firstRe = /(\(yield\* listWindows\)\.find\(\(window\) => !auxiliaryWindows\.has\(window\))(\) \?\? null\))/;
    if (!firstRe.test(next)) return src;
    next = next.replace(firstRe, "$1 && !window.__t3GlassHud$2");
  }
  if (next.includes("syncAllAppearance:")) {
    const syncRe = /(syncAllAppearance: fn\("desktop\.electron\.window\.syncAllAppearance"\)\(function\* \(sync\) \{\s*const windows = yield\* listWindows;\s*for \(const window of windows\) \{\s*)if \(yield\* isWindowDestroyed\(window\)\) continue;/;
    if (!syncRe.test(next)) return src;
    next = next.replace(syncRe, "$1if ((yield* isWindowDestroyed(window)) || window.__t3GlassHud) continue;");
  }
  if (next.includes("sendAll:")) {
    next = next.replace(
      /(sendAll: fnUntraced\(function\* \(channel, \.\.\.args\) \{\s*for \(const window of yield\* listWindows\) \{\s*)if \(yield\* isWindowDestroyed\(window\)\) continue;/,
      "$1if ((yield* isWindowDestroyed(window)) || window.__t3GlassHud) continue;",
    );
  }

  const hudHelperCode = `
function __t3CreateGlassNotificationHud() {
	/*${DESKTOP_NOTIF_MAIN_VERSION}*/
	const CLICK_CH = "desktop:glass-notification-click";
	const MAX_ITEMS = 3;
	const DEFAULT_TTL_MS = 7000;
	const ID_RE = /^[A-Za-z0-9:._-]{1,128}$/;
	const CTRL_RE = /[\\u0000-\\u001f\\u007f]/;
	const VALID_STATUSES = new Set(["", "ready", "approval", "input", "request", "failed", "limited"]);
	let hudWin = null;
	let hudReady = false;
	let hudLoading = false;
	let hideTimer = null;
	let hovering = false;
	let disposed = false;
	let lastTrustedMainWin = null;
	const observedMainWins = new Map();
	const items = [];

	const hasLiveMainWindow = () =>
		electron.BrowserWindow.getAllWindows().some((w) => w !== hudWin && !w.__t3GlassHud && !w.isDestroyed());

	const isMainFocused = () =>
		electron.BrowserWindow.getAllWindows().some((w) => w !== hudWin && !w.__t3GlassHud && !w.isDestroyed() && w.isFocused());

	const resolveTrustedMainWindow = (senderWebContentsId) => {
		if (senderWebContentsId) {
			const match = electron.BrowserWindow.getAllWindows().find(
				(w) => w !== hudWin && !w.__t3GlassHud && !w.isDestroyed() && w.webContents && w.webContents.id === senderWebContentsId,
			);
			if (match) return match;
		}
		if (lastTrustedMainWin && !lastTrustedMainWin.isDestroyed()) return lastTrustedMainWin;
		return null;
	};

	const isMac = process.platform === "darwin";

	const buildHudHtml = () => {
		return [
			"<!doctype html><html><head><meta charset=\\"utf-8\\"><style>",
			":root{--t3-hud-radius:22px}",
			"*,*::before,*::after{box-sizing:border-box}",
			"html,body{margin:0;padding:0;width:100%;height:100%;background:transparent;overflow:hidden;user-select:none;-webkit-user-select:none;font-family:-apple-system,BlinkMacSystemFont,\\"PingFang SC\\",\\"SF Pro Text\\",sans-serif;-webkit-font-smoothing:antialiased}",
			"body{padding:8px 12px 16px 12px;pointer-events:none}",
			"#shell{position:relative;width:100%;height:100%;overflow:hidden;pointer-events:auto;border-radius:var(--t3-hud-radius,22px);color:#0b1220;background:radial-gradient(115% 85% at var(--t3-lg-x,22%) var(--t3-lg-y,12%),rgba(255,255,255,.32) 0%,rgba(255,255,255,.06) 46%,rgba(255,255,255,0) 74%),radial-gradient(90% 80% at 88% 106%,rgba(125,211,252,.18) 0%,rgba(196,181,253,.10) 44%,rgba(255,255,255,0) 72%),linear-gradient(168deg,rgba(255,255,255,.22) 0%,rgba(248,252,255,.10) 52%,rgba(255,255,255,.18) 100%);box-shadow:0 14px 30px -10px rgba(15,23,42,.34),0 4px 12px -4px rgba(15,23,42,.16),inset 0 2px 1.5px rgba(255,255,255,.92),inset 0 -1.5px 2px rgba(15,23,42,.14),inset 2px 0 3px rgba(255,255,255,.42),inset -2px 0 3px rgba(147,197,253,.34);transition:opacity 140ms ease}",
			"body.dark #shell{color:#ffffff;background:radial-gradient(115% 85% at var(--t3-lg-x,22%) var(--t3-lg-y,12%),rgba(255,255,255,.22) 0%,rgba(255,255,255,.04) 48%,rgba(0,0,0,0) 76%),radial-gradient(90% 80% at 88% 106%,rgba(56,189,248,.18) 0%,rgba(168,85,247,.12) 44%,rgba(0,0,0,0) 72%),linear-gradient(168deg,rgba(22,28,42,.28) 0%,rgba(12,16,26,.16) 52%,rgba(22,28,42,.24) 100%);box-shadow:0 16px 34px -10px rgba(0,0,0,.52),0 4px 14px -4px rgba(0,0,0,.28),inset 0 2px 1.5px rgba(255,255,255,.52),inset 0 -1.5px 2px rgba(0,0,0,.34),inset 2px 0 3px rgba(255,255,255,.20),inset -2px 0 3px rgba(56,189,248,.24)}",
			"body.empty #shell{opacity:0}",
			"#shell::before{content:\\"\\";position:absolute;left:18px;right:18px;top:.5px;height:1.5px;border-radius:999px;background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.90) 28%,rgba(255,255,255,.98) 52%,rgba(186,230,253,.62) 78%,rgba(255,255,255,0) 100%);pointer-events:none;z-index:4}",
			"body.dark #shell::before{background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.68) 28%,rgba(255,255,255,.86) 52%,rgba(125,211,252,.52) 78%,rgba(255,255,255,0) 100%)}",
			"#shell::after{content:\\"\\";position:absolute;inset:0;border-radius:var(--t3-hud-radius,22px);pointer-events:none;z-index:5;padding:1.5px;-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;background:linear-gradient(var(--t3-lg-angle,132deg),rgba(255,255,255,.96) 0%,rgba(255,255,255,.24) 32%,rgba(125,211,252,.68) 62%,rgba(196,181,253,.46) 82%,rgba(255,255,255,.92) 100%)}",
			"body.dark #shell::after{padding:1.4px;background:linear-gradient(var(--t3-lg-angle,132deg),rgba(255,255,255,.64) 0%,rgba(255,255,255,.14) 34%,rgba(125,211,252,.52) 64%,rgba(196,181,253,.36) 84%,rgba(255,255,255,.48) 100%)}",
			"#stack{position:relative;z-index:2;display:flex;flex-direction:column;width:100%}",
			".card{position:relative;display:flex;align-items:center;gap:11px;height:74px;padding:12px 14px 14px;cursor:pointer;overflow:hidden;background:transparent;transition:background 150ms ease,transform 150ms cubic-bezier(.22,1,.36,1);animation:t3In 210ms cubic-bezier(.22,1,.36,1) both}",
			".card.compact{height:52px;padding:9px 14px 11px}",
			".card+.card{border-top:1px solid rgba(255,255,255,.26)}",
			"body.dark .card+.card{border-top-color:rgba(255,255,255,.14)}",
			".card:hover{background:rgba(255,255,255,.14)}",
			"body.dark .card:hover{background:rgba(255,255,255,.08)}",
			".card:active{background:rgba(15,23,42,.08);transform:scale(.992)}",
			"body.dark .card:active{background:rgba(255,255,255,.12)}",
			".orb{position:relative;z-index:2;width:34px;height:34px;border-radius:12px;flex:none;display:flex;align-items:center;justify-content:center;color:#059669;background:linear-gradient(180deg,rgba(16,185,129,.26) 0%,rgba(16,185,129,.12) 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.88),inset 0 -1px 0 rgba(16,185,129,.28),0 0 0 1px rgba(16,185,129,.34),0 4px 12px -3px rgba(16,185,129,.36)}",
			".card.compact .orb{width:28px;height:28px;border-radius:9px}",
			"body.dark .orb{color:#6ee7b7;background:linear-gradient(180deg,rgba(16,185,129,.32) 0%,rgba(16,185,129,.14) 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.42),0 0 0 1px rgba(110,231,183,.38),0 4px 14px -3px rgba(16,185,129,.45)}",
			".orb.warn{color:#d97706;background:linear-gradient(180deg,rgba(245,158,11,.26) 0%,rgba(245,158,11,.12) 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.88),0 0 0 1px rgba(245,158,11,.34),0 4px 12px -3px rgba(245,158,11,.36)}",
			"body.dark .orb.warn{color:#fcd34d;box-shadow:inset 0 1px 0 rgba(255,255,255,.38),0 0 0 1px rgba(252,211,77,.38),0 4px 14px -3px rgba(245,158,11,.45)}",
			".orb.danger{color:#dc2626;background:linear-gradient(180deg,rgba(239,68,68,.24) 0%,rgba(239,68,68,.12) 100%);box-shadow:inset 0 1px 0 rgba(255,255,255,.86),0 0 0 1px rgba(239,68,68,.34),0 4px 12px -3px rgba(239,68,68,.36)}",
			"body.dark .orb.danger{color:#fca5a5;box-shadow:inset 0 1px 0 rgba(255,255,255,.38),0 0 0 1px rgba(252,165,165,.38),0 4px 14px -3px rgba(239,68,68,.45)}",
			".content{position:relative;z-index:2;flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}",
			".head{display:flex;align-items:center;gap:6px;min-width:0;height:20px}",
			".title{font-size:13px;font-weight:680;line-height:1.25;letter-spacing:-.01em;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 0 10px rgba(255,255,255,.92),0 1px 2px rgba(255,255,255,.96)}",
			"body.dark .title{text-shadow:0 1px 6px rgba(0,0,0,.68),0 0 2px rgba(0,0,0,.48)}",
			".app{font-size:10px;font-weight:600;padding:1.5px 6.5px;border-radius:999px;background:rgba(255,255,255,.46);color:rgba(15,23,42,.74);box-shadow:inset 0 1px 0 rgba(255,255,255,.85),0 0 0 .5px rgba(15,23,42,.12);flex:none}",
			"body.dark .app{background:rgba(255,255,255,.14);color:rgba(255,255,255,.88);box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 0 0 .5px rgba(255,255,255,.18)}",
			".close{appearance:none;border:0;background:rgba(255,255,255,.38);color:inherit;opacity:.76;width:20px;height:20px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex:none;padding:0;box-shadow:inset 0 1px 0 rgba(255,255,255,.72);transition:opacity 120ms ease,background 120ms ease,transform 120ms ease}",
			".close:hover{opacity:1;background:rgba(255,255,255,.68);transform:scale(1.06)}",
			"body.dark .close{background:rgba(255,255,255,.14);box-shadow:inset 0 1px 0 rgba(255,255,255,.24)}",
			"body.dark .close:hover{background:rgba(255,255,255,.26)}",
			".body{font-size:12px;font-weight:500;line-height:1.35;color:rgba(11,18,32,.86);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 0 9px rgba(255,255,255,.92),0 1px 2px rgba(255,255,255,.96)}",
			"body.dark .body{color:rgba(248,250,252,.88);text-shadow:0 1px 6px rgba(0,0,0,.64),0 0 2px rgba(0,0,0,.44)}",
			".bar-track{position:absolute;left:18px;right:18px;bottom:4.5px;height:2.5px;border-radius:999px;background:rgba(255,255,255,.28);overflow:hidden;z-index:3}",
			"body.dark .bar-track{background:rgba(255,255,255,.16)}",
			".bar{width:100%;height:100%;border-radius:999px;background:linear-gradient(90deg,rgba(16,185,129,.72),rgba(52,211,153,1));box-shadow:0 0 10px rgba(16,185,129,.72);transform-origin:left center;animation:t3Bar var(--ttl,7000ms) linear forwards}",
			".bar.warn{background:linear-gradient(90deg,rgba(245,158,11,.74),rgba(251,191,36,1));box-shadow:0 0 10px rgba(245,158,11,.68)}",
			".bar.danger{background:linear-gradient(90deg,rgba(239,68,68,.74),rgba(248,113,113,1));box-shadow:0 0 10px rgba(239,68,68,.68)}",
			"body.hovering .bar{animation-play-state:paused}",
			"@keyframes t3In{from{opacity:0;transform:translate3d(12px,0,0)}to{opacity:1;transform:none}}",
			"@keyframes t3Bar{from{transform:scaleX(1)}to{transform:scaleX(0)}}",
			"@media(prefers-reduced-transparency:reduce){#shell{background:rgba(244,247,252,.95)!important}body.dark #shell{background:rgba(24,27,36,.96)!important}#shell::before{display:none!important}}",
			"@media(prefers-reduced-motion:reduce){.card,.bar,#shell{animation:none!important;transition:none!important}}",
			"</style></head><body class=\\"pure-glass\\"><div id=\\"shell\\"><div id=\\"stack\\"></div></div><script>",
			"const shell=document.getElementById(\\"shell\\");",
			"const stack=document.getElementById(\\"stack\\");",
			"const cardMap=new Map();",
			"let isHov=false;",
			"let raf=0,px=0,py=0;",
			"document.addEventListener(\\"pointermove\\",(ev)=>{px=ev.clientX;py=ev.clientY;if(raf)return;raf=requestAnimationFrame(()=>{raf=0;const r=typeof shell.getBoundingClientRect===\\"function\\"?shell.getBoundingClientRect():null;const w=Math.max(1,r&&r.width>0?r.width:window.innerWidth),h=Math.max(1,r&&r.height>0?r.height:window.innerHeight);const lx=r&&r.width>0?px-r.left:px,ly=r&&r.height>0?py-r.top:py;const nx=Math.max(0,Math.min(1,lx/w)),ny=Math.max(0,Math.min(1,ly/h));const ang=Math.round((Math.atan2(ny-.5,nx-.5)*180/Math.PI)+90);shell.style.setProperty(\\"--t3-lg-angle\\",ang+\\"deg\\");shell.style.setProperty(\\"--t3-lg-x\\",Math.round(nx*100)+\\"%\\");shell.style.setProperty(\\"--t3-lg-y\\",Math.round(ny*100)+\\"%\\");});},{passive:true});",
			"const setHov=(next)=>{if(isHov===next)return;isHov=next;document.body.classList.toggle(\\"hovering\\",next);window.open(\\"t3hud://hover/\\"+(next?\\"1\\":\\"0\\"));};",
			"shell.addEventListener(\\"mouseenter\\",()=>{if(cardMap.size>0)setHov(true);});",
			"shell.addEventListener(\\"mouseleave\\",()=>setHov(false));",
			"document.addEventListener(\\"mouseleave\\",()=>setHov(false));",
			"const SVG_NS=\\"http://www.w3.org/2000/svg\\";",
			"const mkOrbSvg=(tone)=>{",
			"  const svg=document.createElementNS(SVG_NS,\\"svg\\");svg.setAttribute(\\"width\\",\\"16\\");svg.setAttribute(\\"height\\",\\"16\\");svg.setAttribute(\\"viewBox\\",\\"0 0 24 24\\");svg.setAttribute(\\"fill\\",\\"none\\");svg.setAttribute(\\"stroke\\",\\"currentColor\\");svg.setAttribute(\\"stroke-width\\",\\"2.4\\");svg.setAttribute(\\"stroke-linecap\\",\\"round\\");svg.setAttribute(\\"stroke-linejoin\\",\\"round\\");",
			"  const add=(tag,attrs)=>{const el=document.createElementNS(SVG_NS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);svg.appendChild(el);};",
			"  if(tone===\\"warn\\"){add(\\"path\\",{d:\\"M12 9v4\\"});add(\\"path\\",{d:\\"M12 17h.01\\"});add(\\"path\\",{d:\\"M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z\\"});}",
			"  else if(tone===\\"danger\\"){add(\\"circle\\",{cx:\\"12\\",cy:\\"12\\",r:\\"9\\"});add(\\"path\\",{d:\\"M15 9l-6 6M9 9l6 6\\"});}",
			"  else{add(\\"path\\",{d:\\"M20 6 9 17l-5-5\\"});}",
			"  return svg;",
			"};",
			"const setOrbTone=(entry,tone)=>{",
			"  const t=tone||\\"ok\\";",
			"  entry.orb.className=\\"orb \\"+t;",
			"  if(entry.tone===t)return;",
			"  entry.tone=t;",
			"  while(entry.orb.children&&entry.orb.children.length>0){entry.orb.children[0].remove();}",
			"  entry.orb.appendChild(mkOrbSvg(t));",
			"};",
			"const createCard=(it)=>{",
			"  const card=document.createElement(\\"div\\");card.className=it.body?\\"card\\":\\"card compact\\";card.dataset.id=it.id;",
			"  card.addEventListener(\\"click\\",()=>window.open(\\"t3hud://click/\\"+encodeURIComponent(it.id)));",
			"  const orb=document.createElement(\\"div\\");",
			"  const content=document.createElement(\\"div\\");content.className=\\"content\\";",
			"  const head=document.createElement(\\"div\\");head.className=\\"head\\";",
			"  const title=document.createElement(\\"span\\");title.className=\\"title\\";title.textContent=it.title||\\"T3 Code\\";",
			"  const app=document.createElement(\\"span\\");app.className=\\"app\\";app.textContent=\\"T3 Code\\";",
			"  const btn=document.createElement(\\"button\\");btn.type=\\"button\\";btn.className=\\"close\\";btn.setAttribute(\\"aria-label\\",\\"Close\\");",
			"  const xSvg=document.createElementNS(SVG_NS,\\"svg\\");xSvg.setAttribute(\\"width\\",\\"10\\");xSvg.setAttribute(\\"height\\",\\"10\\");xSvg.setAttribute(\\"viewBox\\",\\"0 0 24 24\\");xSvg.setAttribute(\\"fill\\",\\"none\\");xSvg.setAttribute(\\"stroke\\",\\"currentColor\\");xSvg.setAttribute(\\"stroke-width\\",\\"2.4\\");xSvg.setAttribute(\\"stroke-linecap\\",\\"round\\");const xPath=document.createElementNS(SVG_NS,\\"path\\");xPath.setAttribute(\\"d\\",\\"M18 6 6 18M6 6l12 12\\");xSvg.appendChild(xPath);btn.appendChild(xSvg);",
			"  btn.addEventListener(\\"click\\",(ev)=>{ev.stopPropagation();window.open(\\"t3hud://dismiss/\\"+encodeURIComponent(it.id));});",
			"  head.append(title,app,btn);content.appendChild(head);",
			"  const body=document.createElement(\\"div\\");body.className=\\"body\\";",
			"  if(it.body){body.textContent=it.body;content.appendChild(body);}",
			"  const track=document.createElement(\\"div\\");track.className=\\"bar-track\\";",
			"  const bar=document.createElement(\\"div\\");bar.className=\\"bar \\"+(it.tone||\\"ok\\");bar.style.setProperty(\\"--ttl\\",(it.ttlMs||7000)+\\"ms\\");track.appendChild(bar);",
			"  card.append(orb,content,track);",
			"  const entry={card,orb,content,title,body,bar,tone:\\"\\"};",
			"  setOrbTone(entry,it.tone||\\"ok\\");",
			"  return entry;",
			"};",
			"window.__t3HudSync=function(state){",
			"  document.body.classList.toggle(\\"dark\\",Boolean(state&&state.dark));",
			"  const list=Array.isArray(state&&state.items)?state.items:[];",
			"  document.body.classList.toggle(\\"empty\\",list.length===0);",
			"  if(list.length===0||(state&&state.hovering===false)){isHov=false;document.body.classList.remove(\\"hovering\\");}",
			"  const keep=new Set(list.map((it)=>it.id));",
			"  for(const [id,entry] of cardMap){if(!keep.has(id)){entry.card.remove();cardMap.delete(id);}}",
			"  let nextRef=null;",
			"  for(let i=list.length-1;i>=0;i-=1){",
			"    const it=list[i];",
			"    let entry=cardMap.get(it.id);",
			"    if(!entry){entry=createCard(it);cardMap.set(it.id,entry);stack.insertBefore(entry.card,nextRef);}",
			"    else{",
			"      entry.card.className=it.body?\\"card\\":\\"card compact\\";",
			"      setOrbTone(entry,it.tone||\\"ok\\");",
			"      entry.title.textContent=it.title||\\"T3 Code\\";",
			"      if(it.body){entry.body.textContent=it.body;if(!entry.body.isConnected)entry.content.appendChild(entry.body);}else if(entry.body.isConnected){entry.body.remove();}",
			"      entry.bar.className=\\"bar \\"+(it.tone||\\"ok\\");",
			"      if(entry.card.nextSibling!==nextRef){stack.insertBefore(entry.card,nextRef);}",
			"    }",
			"    nextRef=entry.card;",
			"  }",
			"};",
			"</script></body></html>",
		].join("");
	};

	const clearItemTimer = (it) => {
		if (it && it.timer) {
			clearTimeout(it.timer);
			it.timer = null;
		}
	};

	const clearItemsOnly = () => {
		hovering = false;
		while (items.length > 0) clearItemTimer(items.pop());
	};

	const scheduleItemTimer = (it, delayMs) => {
		clearItemTimer(it);
		it.remainingMs = Math.max(0, Number.isFinite(delayMs) ? delayMs : DEFAULT_TTL_MS);
		if (hovering) {
			it.timerStartedAt = 0;
			return;
		}
		if (it.remainingMs === 0) {
			it.timerStartedAt = 0;
			removeItem(it.id);
			return;
		}
		it.timerStartedAt = Date.now();
		it.timer = setTimeout(() => {
			it.timer = null;
			it.timerStartedAt = 0;
			removeItem(it.id);
		}, it.remainingMs);
	};

	const destroyHudWindow = () => {
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
		hovering = false;
		const win = hudWin;
		hudWin = null;
		hudReady = false;
		hudLoading = false;
		if (win && !win.isDestroyed()) {
			try { win.destroy(); } catch {}
		}
	};

	const syncHudWindow = () => {
		if (hideTimer) {
			clearTimeout(hideTimer);
			hideTimer = null;
		}
		if (disposed) return;
		if (!hasLiveMainWindow()) {
			clearItemsOnly();
			destroyHudWindow();
			return;
		}
		if (items.length === 0) {
			hovering = false;
			if (hudWin && !hudWin.isDestroyed() && hudWin.isVisible()) {
				hudWin.webContents.executeJavaScript("window.__t3HudSync({dark:" + Boolean(electron.nativeTheme.shouldUseDarkColors) + ",hovering:false,items:[]})").catch(() => {});
				hideTimer = setTimeout(() => {
					hideTimer = null;
					if (items.length === 0 && hudWin && !hudWin.isDestroyed()) {
						hovering = false;
						hudWin.hide();
					}
				}, 150);
			}
			return;
		}
		ensureHudWindow();
		if (!hudWin || hudWin.isDestroyed() || !hudReady) return;
		const pt = electron.screen.getCursorScreenPoint();
		const wa = electron.screen.getDisplayNearestPoint(pt).workArea;
		const winW = 380;
		const winH = Math.min(264, items.reduce((sum, it) => sum + (it.body ? 74 : 52), 0) + 24);
		hudWin.setBounds({
			x: Math.round(wa.x + wa.width - winW - 2),
			y: Math.round(wa.y + 4),
			width: winW,
			height: winH,
		}, false);
		const payload = {
			dark: Boolean(electron.nativeTheme.shouldUseDarkColors),
			hovering,
			items: items.map((it) => ({
				id: it.id,
				title: it.title,
				body: it.body,
				tone: it.tone,
				ttlMs: it.ttlMs,
			})),
		};
		hudWin.webContents.executeJavaScript("window.__t3HudSync(" + JSON.stringify(payload) + ")").catch(() => {});
		if (!hudWin.isVisible()) hudWin.showInactive();
	};

	const removeItem = (id) => {
		const idx = items.findIndex((x) => x.id === id);
		if (idx < 0) return false;
		clearItemTimer(items[idx]);
		items.splice(idx, 1);
		if (items.length === 0) hovering = false;
		syncHudWindow();
		return true;
	};

	const clearAll = () => {
		hovering = false;
		while (items.length > 0) clearItemTimer(items.pop());
		syncHudWindow();
	};

	const handleClear = (onlyId) => {
		if (onlyId === void 0 || onlyId === null) {
			clearAll();
			return true;
		}
		if (typeof onlyId === "string" && ID_RE.test(onlyId)) {
			return removeItem(onlyId);
		}
		return false;
	};

	const handleClick = (id) => {
		const idx = items.findIndex((x) => x.id === id);
		if (idx < 0) return;
		const it = items[idx];
		clearItemTimer(it);
		items.splice(idx, 1);
		if (items.length === 0) hovering = false;
		syncHudWindow();
		const targetWin = resolveTrustedMainWindow(it.senderWebContentsId);
		if (targetWin) {
			if (targetWin.isMinimized()) targetWin.restore();
			if (process.platform === "darwin") electron.app.focus({ steal: true });
			targetWin.show();
			targetWin.focus();
			if (it.environmentId && it.threadId) {
				targetWin.webContents.send(CLICK_CH, { environmentId: it.environmentId, threadId: it.threadId });
			}
		}
	};

	const observeMainWindow = (event) => {
		let win = null;
		try {
			if (event?.sender && typeof electron.BrowserWindow.fromWebContents === "function") {
				win = electron.BrowserWindow.fromWebContents(event.sender) || null;
			}
		} catch {}
		if (!win && event?.sender?.id) {
			win = electron.BrowserWindow.getAllWindows().find(
				(w) => w !== hudWin && !w.__t3GlassHud && !w.isDestroyed() && w.webContents && w.webContents.id === event.sender.id,
			) || null;
		}
		if (!win || win === hudWin || win.__t3GlassHud || win.isDestroyed()) return null;
		lastTrustedMainWin = win;
		if (!observedMainWins.has(win)) {
			const onClosed = () => {
				observedMainWins.delete(win);
				if (lastTrustedMainWin === win) lastTrustedMainWin = null;
				clearItemsOnly();
				destroyHudWindow();
			};
			observedMainWins.set(win, onClosed);
			if (typeof win.once === "function") win.once("closed", onClosed);
		}
		return win;
	};

	const ensureHudWindow = () => {
		if (disposed || !hasLiveMainWindow()) return;
		if (hudWin && !hudWin.isDestroyed()) return;
		if (hudLoading) return;
		hudLoading = true;
		hudReady = false;
		let win = null;
		try {
			win = new electron.BrowserWindow({
				width: 380,
				height: 98,
				frame: false,
				transparent: true,
				backgroundColor: "#00000000",
				resizable: false,
				movable: false,
				minimizable: false,
				maximizable: false,
				fullscreenable: false,
				skipTaskbar: true,
				hasShadow: false,
				roundedCorners: false,
				focusable: false,
				acceptFirstMouse: true,
				show: false,
				type: isMac ? "panel" : void 0,
				webPreferences: {
					sandbox: true,
					contextIsolation: true,
					nodeIntegration: false,
				},
			});
			win.__t3GlassHud = true;
			hudWin = win;
			try { win.setAlwaysOnTop(true, "floating", 1); } catch {}
			try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true }); } catch {}
			win.webContents.setWindowOpenHandler(({ url }) => {
				if (typeof url === "string" && url.startsWith("t3hud://")) {
					const rest = url.slice("t3hud://".length);
					const slash = rest.indexOf("/");
					if (slash > 0) {
						const action = rest.slice(0, slash);
						let arg = "";
						try {
							arg = decodeURIComponent(rest.slice(slash + 1));
						} catch {
							return { action: "deny" };
						}
						if (action === "click" && ID_RE.test(arg)) handleClick(arg);
						else if (action === "dismiss" && ID_RE.test(arg)) removeItem(arg);
						else if (action === "hover" && (arg === "1" || arg === "0")) {
							const nextHover = arg === "1" && items.length > 0;
							if (nextHover !== hovering) {
								hovering = nextHover;
								const now = Date.now();
								if (hovering) {
									for (const it of items) {
										if (it.timerStartedAt > 0) {
											it.remainingMs = Math.max(0, it.remainingMs - Math.max(0, now - it.timerStartedAt));
										}
										it.timerStartedAt = 0;
										clearItemTimer(it);
									}
								} else {
									for (const it of [...items]) scheduleItemTimer(it, it.remainingMs);
								}
							}
						}
					}
				}
				return { action: "deny" };
			});
			const onFailed = () => {
				if (hudWin === win) {
					clearItemsOnly();
					destroyHudWindow();
				}
			};
			win.on("closed", () => {
				if (hudWin === win) {
					clearItemsOnly();
					hudWin = null;
					hudReady = false;
					hudLoading = false;
					hovering = false;
				}
			});
			if (typeof win.on === "function") {
				win.on("hide", () => {
					if (hudWin === win) {
						hovering = false;
						if (items.length > 0) {
							for (const it of [...items]) scheduleItemTimer(it, it.remainingMs);
						}
					}
				});
			}
			if (typeof win.webContents.on === "function") {
				win.webContents.on("did-fail-load", onFailed);
				win.webContents.on("render-process-gone", onFailed);
			}
			win.webContents.once("did-finish-load", () => {
				if (hudWin !== win || disposed || !hasLiveMainWindow()) return;
				hudReady = true;
				hudLoading = false;
				syncHudWindow();
			});
			win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(buildHudHtml())).catch(onFailed);
		} catch (err) {
			if (win && !win.isDestroyed()) {
				try { win.destroy(); } catch {}
			}
			destroyHudWindow();
			throw err;
		}
	};

	const onThemeUpdated = () => {
		if (disposed || items.length === 0) return;
		if (!hasLiveMainWindow()) {
			clearItemsOnly();
			destroyHudWindow();
			return;
		}
		syncHudWindow();
	};
	electron.nativeTheme.on("updated", onThemeUpdated);

	const handleShow = (raw, event) => {
		if (disposed) return false;
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
		if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) return false;
		const groupKey = raw.groupKey === void 0 || raw.groupKey === "" ? raw.id : raw.groupKey;
		if (typeof groupKey !== "string" || !ID_RE.test(groupKey)) return false;
		const kind = raw.kind === void 0 ? "completion" : raw.kind;
		if (kind !== "completion" && kind !== "input") return false;
		const status = raw.status === void 0 ? "" : raw.status;
		if (typeof status !== "string" || !VALID_STATUSES.has(status)) return false;
		if (raw.title !== void 0 && typeof raw.title !== "string") return false;
		if (raw.body !== void 0 && typeof raw.body !== "string") return false;
		if (raw.environmentId !== void 0 && (typeof raw.environmentId !== "string" || raw.environmentId.length > 256 || CTRL_RE.test(raw.environmentId))) return false;
		if (raw.threadId !== void 0 && (typeof raw.threadId !== "string" || raw.threadId.length > 256 || CTRL_RE.test(raw.threadId))) return false;
		if (raw.ttlMs !== void 0 && !Number.isFinite(raw.ttlMs)) return false;
		observeMainWindow(event);
		if (!hasLiveMainWindow() || isMainFocused()) return false;
		ensureHudWindow();
		const tone = status === "failed" || status === "limited" ? "danger" : kind !== "completion" || status === "approval" || status === "input" || status === "request" ? "warn" : "ok";
		const ttlMs = raw.ttlMs !== void 0 ? Math.max(2500, Math.min(20000, Number(raw.ttlMs))) : DEFAULT_TTL_MS;
		for (let i = items.length - 1; i >= 0; i -= 1) {
			if (items[i].id === raw.id || items[i].groupKey === groupKey) {
				clearItemTimer(items[i]);
				items.splice(i, 1);
			}
		}
		const cleanTitle = (raw.title || "").trim().slice(0, 120) || "T3 Code";
		const entry = {
			id: raw.id,
			groupKey,
			title: cleanTitle,
			body: (raw.body || "").slice(0, 180),
			tone,
			ttlMs,
			remainingMs: ttlMs,
			timerStartedAt: 0,
			environmentId: raw.environmentId || "",
			threadId: raw.threadId || "",
			senderWebContentsId: event?.sender?.id || 0,
			timer: null,
		};
		items.unshift(entry);
		while (items.length > MAX_ITEMS) clearItemTimer(items.pop());
		scheduleItemTimer(entry, ttlMs);
		syncHudWindow();
		return true;
	};

	const destroy = () => {
		disposed = true;
		if (typeof electron.nativeTheme?.removeListener === "function") {
			electron.nativeTheme.removeListener("updated", onThemeUpdated);
		}
		for (const [win, onClosed] of observedMainWins) {
			try {
				if (typeof win.removeListener === "function") win.removeListener("closed", onClosed);
			} catch {}
		}
		observedMainWins.clear();
		lastTrustedMainWin = null;
		while (items.length > 0) clearItemTimer(items.pop());
		destroyHudWindow();
	};

	return { clearAll, handleShow, handleClear, destroy };
}
`;

  next = next.replace(
    anchorRe,
    (_, head, sendLoop, middle) =>
      `${hudHelperCode}\n${head.replace("const clear = () => {", "const __t3Hud = __t3CreateGlassNotificationHud();\n\tconst clear = () => {")}${sendLoop.replace("!window.isDestroyed()", "!window.isDestroyed() && !window.__t3GlassHud")}\n\t\t__t3Hud.clearAll();${middle}\n\tyield* ipc.handle({\n\t\tchannel: "desktop:show-glass-notification",\n\t\thandler: (raw, event) => sync(() => __t3Hud.handleShow(raw, event))\n\t});\n\tyield* ipc.handle({\n\t\tchannel: "desktop:clear-glass-notifications",\n\t\thandler: (onlyId) => sync(() => __t3Hud.handleClear(onlyId))\n\t});\n\tyield* app.on("before-quit", () => {\n\t\tclear();\n\t\t__t3Hud.destroy();\n\t});\n\tyield* addFinalizer(() => sync(() => {\n\t\tclear();\n\t\t__t3Hud.destroy();\n\t}));`,
  );

  return next.includes(DESKTOP_NOTIF_MAIN_VERSION) && next.includes("__t3CreateGlassNotificationHud") ? next : src;
}

export function patchDesktopPreloadBundle(src) {
  if (src.includes("showGlassNotification")) return src;
  return src.replace(
    /(setNotificationBadge:\s*\(badge\)\s*=>\s*electron\.ipcRenderer\.invoke\(SET_NOTIFICATION_BADGE_CHANNEL,\s*badge\),)/,
    `$1
	showGlassNotification: (payload) => electron.ipcRenderer.invoke("desktop:show-glass-notification", payload),
	clearGlassNotifications: (id) => electron.ipcRenderer.invoke("desktop:clear-glass-notifications", id),
	onGlassNotificationClick: (listener) => {
		const handler = (_event, payload) => {
			if (typeof payload === "object" && payload !== null) listener(payload);
		};
		electron.ipcRenderer.on("desktop:glass-notification-click", handler);
		return () => electron.ipcRenderer.removeListener("desktop:glass-notification-click", handler);
	},`,
  );
}

function patchTelemetryPrivacyBundle(src) {
  let out = src;

  // 1. Make PostHog product analytics strictly opt-in (T3CODE_TELEMETRY_ENABLED defaults to false)
  out = out.replace(
    /(enabled:\s*[A-Za-z0-9_$]+\([`"']T3CODE_TELEMETRY_ENABLED[`"']\)\.pipe\([A-Za-z0-9_$]+\()true(\)\))/g,
    "$1false$2",
  );
  out = out.replace(
    /(return\s+[A-Za-z0-9_$]+\([`"']T3CODE_TELEMETRY_ENABLED[`"']\)\.pipe\([A-Za-z0-9_$]+\()true(\),)/g,
    "$1false$2",
  );
  // v0.1.15+ minified PostHog opt-in (default previously fell back to !isCiEnvironment)
  out = out.replace(
    /([A-Za-z0-9_$]+=[A-Za-z0-9_$]+\([A-Za-z0-9_$]+\.enabled,\(\)=>)[A-Za-z0-9_$]+(\),[\s\S]{0,420}?return [A-Za-z0-9_$]+\(`T3CODE_TELEMETRY_ENABLED`\)\.pipe\([A-Za-z0-9_$]+\()[A-Za-z0-9_$]+(\),)/g,
    "$1!1$2!1$3",
  );

  // 2. Make Axiom relay OTLP tracing strictly opt-in (only enabled when T3CODE_TELEMETRY_ENABLED=true)
  out = out.replace(
    /\(\{\s*telemetry,\s*t3,\s*spec\s*\}\)\s*=>\s*telemetry\.value !== false && !\(t3\.value \?\? spec\.value \?\? false\)/g,
    "({ telemetry, t3, spec }) => telemetry.value === true && !(t3.value ?? spec.value ?? false)",
  );
  // v0.1.16+ desktop main.cjs unminified Axiom opt-in (preserving DNT & SDK-disable checks)
  out = out.replace(
    /\(\{\s*telemetry,\s*t3,\s*spec\s*\}\)\s*=>\s*\(telemetry\.value\s*\?\?\s*!isCiEnvironment\(([A-Za-z0-9_$]+)\)\)\s*&&\s*!isDoNotTrackSet\(\1\)\s*&&\s*!\(t3\.value\s*\?\?\s*spec\.value\s*\?\?\s*false\)/g,
    "({ telemetry, t3, spec }) => (telemetry.value === true) && !isDoNotTrackSet($1) && !(t3.value ?? spec.value ?? false)",
  );
  out = out.replace(
    /\(\{telemetry:([A-Za-z0-9_$]+),t3:([A-Za-z0-9_$]+),spec:([A-Za-z0-9_$]+)\}\)=>\(\1\.value\?\?!isCiEnvironment\([A-Za-z0-9_$]+\)\)/g,
    "({telemetry:$1,t3:$2,spec:$3})=>($1.value===!0)",
  );

  return out;
}

const ZH_PAIRS_MENU = [
  ["`Ask anything. @ files, $ skills, / commands`", "`输入任何问题… @ 文件，$ 技能，/ 命令`"],
  ["label:`Environment and worktree`", "label:`环境与工作树`"],
  ["label:`Open in editor`", "label:`在编辑器中打开`"],
  ["label:`Project scripts`", "label:`项目脚本`"],
  ["label:`Branch and pull request`", "label:`分支与拉取请求`"],
  ["label:`Git actions`", "label:`Git 操作`"],
  ["label:`Changes`", "label:`代码变更`"],
  ["label:`Servers`", "label:`服务端口`"],
  ["label:`Automations`", "label:`自动化任务`"],
  ["label:`Lineage`", "label:`分支脉络`"],
  ["label:`Side chats`", "label:`旁路会话`"],
  ["label:`Usage limits`", "label:`配额限制`"],
  ["label:`Context window`", "label:`上下文窗口`"],
];

const ZH_PAIRS_MAIN = [
  ["s?`New thread (${s})`:`New thread`", "s?`新建对话 (${s})`:`新建对话`"],
  ["placeholder:`Search`", "placeholder:`搜索`"],
  ['"aria-label":`Search threads`', '"aria-label":`搜索对话`'],
  ["children:`Unpin thread`", "children:`取消置顶`"],
];

function applyStringPairs(src, pairs) {
  let out = src;
  for (const [from, to] of pairs) {
    if (out.includes(from)) {
      out = out.split(from).join(to);
    }
  }
  return out;
}

function validatePatchedBundles(replacements, origTexts) {
  const jsEntries = [...replacements.entries()].filter(
    ([rel]) => /\.[cm]?js$/.test(rel),
  );
  if (jsEntries.length === 0) return;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "t3-quota-ui-check-"));
  const badExpansionRe = /\b(?:none|text|add|json|sync|suspend|andThen|gen)fn\b/g;
  const leakedInjectedRe = /(?:__T3ComposerTelemetryStrip,\{threadRef:|__T3BurnBadge,\{pool:|quotaEntry:)\$\d/;

  try {
    let idx = 0;
    for (const [rel, fileBuf] of jsEntries) {
      const code = fileBuf.toString("utf8");
      const orig = origTexts?.get(rel) || "";
      for (const m of code.matchAll(badExpansionRe)) {
        if (!orig.includes(m[0])) {
          throw new Error(
            `Pre-write validation failed for ${rel}: detected newly introduced "$"-expansion identifier "${m[0]}"`,
          );
        }
      }
      const mLeak = code.match(leakedInjectedRe);
      if (mLeak) {
        throw new Error(
          `Pre-write validation failed for ${rel}: detected unexpanded replace placeholder "${mLeak[0]}"`,
        );
      }
      const isEsm =
        rel.endsWith(".mjs") ||
        /(?:^|[;}\n])\s*(?:import\s+[\s\S]{1,120}?from\s*["']|export\s*(?:\{|default\b|const\b|function\b|var\b|let\b))/.test(
          code,
        );
      const ext = isEsm && !rel.endsWith(".cjs") ? ".mjs" : ".cjs";
      const tmpFile = path.join(tmpDir, `entry-${idx++}${ext}`);
      fs.writeFileSync(tmpFile, fileBuf);
      try {
        execFileSync(process.execPath, ["--check", tmpFile], {
          stdio: ["ignore", "pipe", "pipe"],
          encoding: "utf8",
        });
      } catch (err) {
        const stderr = String(err?.stderr || err?.message || err).trim();
        throw new Error(`Pre-write syntax check failed for ${rel}:\n${stderr}`);
      }
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

async function runDiagnoseAntigravity(opts) {
  const profileDirs = [];
  if (opts.profile) {
    profileDirs.push(path.resolve(opts.profile));
  } else {
    const agyRoot = path.join(os.homedir(), ".t3", "userdata", "providers", "antigravity");
    if (fs.existsSync(agyRoot)) {
      for (const ent of fs.readdirSync(agyRoot, { withFileTypes: true })) {
        if (ent.isDirectory() && !ent.name.startsWith(".")) {
          profileDirs.push(path.join(agyRoot, ent.name));
        }
      }
    }
  }
  if (profileDirs.length === 0) {
    console.log("[t3code-quota-ui] No Antigravity profile directories found under ~/.t3/userdata/providers/antigravity");
    return;
  }
  for (const profDir of profileDirs) {
    let diag = null;
    const res = await fetchAntigravityQuotaWithDiagnostics({
      profileDirectory: profDir,
      fs,
      path,
      cp: { execFileSync },
      onDiag: (d) => {
        diag = d;
      },
    });
    const label = path.basename(profDir).slice(0, 12);
    console.log(`[t3code-quota-ui] Antigravity profile: ${label}… (${profDir})`);
    if (res.unavailable) {
      console.log(`  status : FAILED (${res.unavailable.reason})`);
      console.log(`  stage  : ${diag?.stage || "unknown"}`);
      console.log(`  message: ${res.unavailable.message}`);
    } else {
      console.log(`  status : OK (${res.windows.length} window(s), host=${diag?.host || "unknown"})`);
      for (const w of res.windows) {
        const rem = Math.round((100 - w.usedPercent) * 10) / 10;
        console.log(`  window : ${w.id} (${w.label}) -> remaining ${rem}% (used ${w.usedPercent}%)${w.resetsAt ? " resetsAt=" + w.resetsAt : " resetsAt=<omitted>"}`);
      }
    }
    if (diag?.hostTraces?.length) {
      console.log(`  hosts  : ${diag.hostTraces.join("; ")}`);
    }
    if (diag?.stats) {
      const st = diag.stats;
      console.log(
        `  fields : nonTab=${st.nonTab}, quotaInfo=${st.withQuotaInfo}, remainingFraction=${st.withRemaining}, resetTime=${st.withResetTime}, missingRemainingOnly=${st.missingRemainingOnly}, missingResetOnly=${st.missingResetOnly}, missingBoth=${st.missingBoth}`,
      );
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.diagnoseAgy) {
    await runDiagnoseAntigravity(opts);
    return;
  }
  const appPath = path.resolve(opts.app);
  const asarPath = path.join(appPath, "Contents/Resources/app.asar");
  const plistPath = path.join(appPath, "Contents/Info.plist");

  if (!fs.existsSync(asarPath)) {
    throw new Error(`app.asar not found at: ${asarPath}`);
  }
  if (!fs.existsSync(plistPath)) {
    throw new Error(`Info.plist not found at: ${plistPath}`);
  }

  const buf = fs.readFileSync(asarPath);
  const picklePayloadSize = buf.readUInt32LE(4);
  const strSize = buf.readUInt32LE(12);
  const dataOffset = 8 + picklePayloadSize;
  const header = JSON.parse(buf.subarray(16, 16 + strSize).toString("utf8"));

  const allFiles = listFilesRecursive(header);
  const replacements = new Map();
  const origTexts = new Map();
  const patchedSummary = [];

  const readText = (relPath) => {
    if (replacements.has(relPath)) {
      return replacements.get(relPath).toString("utf8");
    }
    const node = getFileNode(header, relPath);
    if (!node) return null;
    const start = dataOffset + Number(node.offset);
    return buf.subarray(start, start + node.size).toString("utf8");
  };

  const writeTextIfChanged = (relPath, nextText, tag) => {
    const prevText = readText(relPath);
    if (prevText === null || prevText === nextText) return false;
    if (!origTexts.has(relPath)) origTexts.set(relPath, prevText);
    replacements.set(relPath, Buffer.from(nextText, "utf8"));
    patchedSummary.push(`${tag}: ${relPath}`);
    return true;
  };

  const upsertAsarText = (relPath, nextText, tag) => {
    const prevText = readText(relPath);
    if (prevText === nextText) return false;
    const nextBuf = Buffer.from(nextText, "utf8");
    if (prevText === null) {
      const parts = relPath.split("/");
      let cur = header;
      for (let i = 0; i < parts.length - 1; i += 1) {
        if (!cur.files) cur.files = {};
        if (!cur.files[parts[i]]) cur.files[parts[i]] = { files: {} };
        cur = cur.files[parts[i]];
      }
      if (!cur.files) cur.files = {};
      cur.files[parts[parts.length - 1]] = {
        size: nextBuf.length,
        offset: "0",
        integrity: computeIntegrity(nextBuf),
      };
    }
    replacements.set(relPath, nextBuf);
    patchedSummary.push(`${tag}: ${relPath}`);
    return true;
  };

  const featureHits = {
    indexAssets: false,
    usageFormat: false,
    usageShortcuts: false,
    usageLimitsView: false,
    usageLimitsShared: false,
    chatUsage: false,
    modelPicker: false,
    chatTopbar: false,
    timelineTelemetry: false,
    mainLocale: false,
    previewPanel: false,
    serverCacheApi: false,
    geminiSidebarClientSchema: false,
    geminiSidebarServerSchema: false,
    runtimeOauth: false,
    telemetryOptIn: false,
  };

  // 1. Patch index.html + emit externalized cached static assets (O3)
  const indexHtmlRel = "apps/server/dist/client/index.html";
  if (getFileNode(header, indexHtmlRel)) {
    const assets = buildInjectedAssets(opts.lang);
    upsertAsarText("apps/server/dist/client/assets/t3-quota-ui-v9.css", assets.cssText, "client-asset");
    upsertAsarText("apps/server/dist/client/assets/t3-quota-ui-runtime.js", assets.runtimeJsText, "client-asset");
    let html = readText(indexHtmlRel);
    html = html.replace(/<!-- T3_QUOTA_UI_START -->[\s\S]*?<!-- T3_QUOTA_UI_END -->\n?/g, "");
    html = html.replace(/<script>\s*\(function\(\)\{\s*const DICT = \{[\s\S]*?<\/script>(?=<\/head>)/g, "");
    html = html.replace("</head>", () => `${assets.headBlock}</head>`);
    writeTextIfChanged(indexHtmlRel, html, `index-head(${opts.lang})`);
    featureHits.indexAssets = true;
  }

  let desktopNotifRendererRel = null;
  let desktopNotifSettingsRel = null;
  const desktopNotifDefaultRels = new Set();
  let desktopNotifBridgeRel = null;

  // 2. Scan client JS bundles dynamically (hash-agnostic)
  for (const rel of allFiles) {
    if (!rel.startsWith("apps/server/dist/client/assets/") || !rel.endsWith(".js")) {
      continue;
    }
    if (rel.includes("/t3-quota-ui-")) {
      continue;
    }
    // Never mutate built-in i18n locale catalog bundles (en-*.js, zh-*.js, etc.)
    if (/(?:^|\/)(?:en|de|es|fr|ja|ko|pt-BR|ru|sv|zh)-[A-Za-z0-9_-]+\.js$/.test(rel)) {
      continue;
    }
    let text = readText(rel);
    let updated = text;
    // Preserve the sidebar-only windows when the client decodes a provider snapshot.
    updated = updated.replace(
      /(checkedAt:[\w$]+,windows:([\w$]+)\(([\w$]+)\),)(zeroSpendCap:([\w$]+)\()/,
      (_, prefix, array, window, rest, optional) => prefix + "geminiQuotaWindows:" + optional + "(" + array + "(" + window + "))," + rest,
    );
    if (updated.includes("geminiQuotaWindows:") && updated.includes("zeroSpendCap:")) featureHits.geminiSidebarClientSchema = true;

    if (
      updated.includes("malformed or inconsistent usage record") &&
      updated.includes("minimumFractionDigits:2,maximumFractionDigits:2")
    ) {
      updated = patchUsageFormatBundle(updated);
      if (updated.includes("__t3CnyFmt")) featureHits.usageFormat = true;
    }

    if (updated.includes("usage.cost") && updated.includes("usage.period.day")) {
      updated = patchUsageShortcutsBundle(updated);
      if (updated.includes("__t3ShortcutZh")) featureHits.usageShortcuts = true;
    }

    if (
      updated.includes("No provider on the selected environments reports subscription limits") ||
      updated.includes("grid-cols-[11rem_minmax(0,1fr)]") ||
      updated.includes("grid-cols-[8.5rem_minmax(0,1fr)]")
    ) {
      updated = patchUsageLimitsView(updated);
      if (updated.includes("t3-quota-col-1") || updated.includes("t3-burn-row")) featureHits.usageLimitsView = true;
    }

    if (
      updated.includes("https://chatgpt.com/#settings/Usage") ||
      updated.includes("subscription_sharing_usage_limit_exceeded")
    ) {
      updated = patchUsageLimitsShared(updated);
      if (updated.includes("splitAccount:") || updated.includes("__t3LimSharedZh")) featureHits.usageLimitsShared = true;
    }

    if (
      (updated.includes("usage-page-preferences:v1") || updated.includes("usagePagePreferences")) &&
      (updated.includes("Cost by type") || updated.includes("按类型费用"))
    ) {
      updated = patchChatUsageBundle(updated);
      if (updated.includes("__T3UsageRootWrapper")) featureHits.chatUsage = true;
    }

    if (
      updated.includes("data-model-picker-sidebar") &&
      updated.includes("Search models...")
    ) {
      updated = patchModelPickerBundle(updated);
      if (updated.includes("__T3MpQuotaBadge")) featureHits.modelPicker = true;
    }

    if (
      updated.includes("activeThreadEnvironmentId") &&
      updated.includes("workspace-topbar-height") &&
      (updated.includes("usage:{providerInstanceId:") || updated.includes("usage:{activeModel:"))
    ) {
      updated = patchChatTopbarBundle(updated);
      if (updated.includes(".usageLimitsShowUsed")) {
        featureHits.quotaDirection = /function __t3UseShowUsed\(\)\{return [\w$]+\([\w$]+\)\}/.test(updated);
      }
      if (updated.includes("__T3ComposerTelemetryStrip") && updated.includes("__T3LedQuotaSidebar")) {
        featureHits.chatTopbar = true;
      }
    }

    if (
      updated.includes("document.documentElement.lang=") &&
      updated.includes("navigator.languages")
    ) {
      updated = patchMainLocaleBundle(updated);
      if (updated.includes("__t3NativeSetLocale")) featureHits.mainLocale = true;
    }

    if (
      updated.includes("onNotificationBadgeClear") &&
      updated.includes("Notification.permission")
    ) {
      desktopNotifRendererRel = rel;
    }

    if (updated.includes("Notification.requestPermission")) {
      desktopNotifSettingsRel = rel;
    }

    if (updated.includes("--chat-lane-inset-end") && updated.includes("detailsCardPlacement")) {
      updated = patchChatLaneBundle(updated);
      featureHits.chatLane = /\.left-\([\w$]+\?32:[\w$]+\)/.test(updated);
    }

    if (updated.includes("boringSidebarEnabled:") || updated.includes("persist failed")) {
      updated = patchSidebarFocusSettingsBundle(updated, { includeNotifications: false });
    }
    if (/notificationMode:[A-Za-z0-9_$]+\.pipe\([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\([`"'](?:off|notifications-and-sound)[`"']\)\)\)/.test(updated)) {
      desktopNotifDefaultRels.add(rel);
    }
    if (updated.includes("persist failed")) {
      desktopNotifBridgeRel = rel;
    }

    if (
      updated.includes("defaultPreload:") &&
      updated.includes("routeTree:") &&
      updated.includes("startViewTransition")
    ) {
      updated = patchRouterViewTransitionBundle(updated);
    }

    if (
      updated.includes("boringSidebarEnabled") &&
      updated.includes("projectFolders:") &&
      updated.includes("fixedHeader:")
    ) {
      updated = patchSidebarFocusBundle(updated);
      featureHits.sidebarFocus =
        updated.includes("__T3SidebarFocusBar") &&
        updated.includes("t3-sb-hdr-row") &&
        updated.includes("t3-sb-shelf");
    }

    if (
      updated.includes("showAssistantCopyButton") &&
      updated.includes("group-hover/assistant:opacity-100") &&
      !updated.includes("data-turn-telemetry")
    ) {
      updated = patchTimelineTelemetryBundle(updated);
    }
    if (updated.includes("__T3TurnTelemetryBadge") || updated.includes("data-turn-telemetry")) {
      featureHits.timelineTelemetry = true;
    }

    if (
      updated.includes("Screenshot · Shift-click to record") &&
      updated.includes("data-preview-viewport")
    ) {
      updated = patchPreviewPanelBundle(updated);
      if (updated.includes("__T3PreviewPinBtn")) featureHits.previewPanel = true;
    }

    if (
      updated.includes("threadDetailsUsageEnabled") &&
      updated.includes("defaultVisible:!1") &&
      updated.includes("`usage`") &&
      updated.includes("`context`")
    ) {
      // Enable Context Breakdown & 20-Cell LED Quota Matrix in the right sidebar by default while preserving native toggleability
      updated = updated.replace(
        /(\{id:[`"']usage[`"'],label:[^}]+?,defaultVisible:)!1(\})/,
        "$1!0$2",
      );
      updated = updated.replace(
        /(\{id:[`"']context[`"'],label:[^}]+?,defaultVisible:)!1(\})/,
        "$1!0$2",
      );
      // v0.1.14–0.1.15 direct defaultVisible + v0.1.16+ with repositories fallback
      updated = updated.replace(
        /function ([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),([A-Za-z0-9_$]+)\)\{return \2\.id===[`"']usage[`"']\|\|\2\.id===[`"']context[`"']\?\3\.threadDetailsUsageEnabled:([^}]+)\}/,
        "function $1($2,$3){return $2.id===`usage`||$2.id===`context`?$2.defaultVisible:$4}",
      );
      updated = updated.replace(/threadDetailsUsageEnabled:!1/g, "threadDetailsUsageEnabled:!0");
    }

    // v0.1.16+ Thread pop-out windows: attach Liquid Glass SVG defs & micro-motion listeners with pagehide cleanup
    if (
      updated.includes("allowThreadPopout") &&
      updated.includes("about:blank") &&
      !updated.includes("attachLiquidGlassDocument")
    ) {
      updated = updated.replace(
        /(let ([A-Za-z0-9_$]+)=window\.open\(`about:blank`,[A-Za-z0-9_$]+,`popup`\);if\(\2===null\)return!1;[A-Za-z0-9_$]+\(\2\.document\)(?:,[A-Za-z0-9_$]+\(\2\.document\))?;let ([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\(\2\.document\),([A-Za-z0-9_$]+)=[A-Za-z0-9_$]+\(\2\.document,[A-Za-z0-9_$]+\),([A-Za-z0-9_$]+)=\(\)=>\{\3\(\),\4\(\)\};)/,
        (full, _all, winV, sV, cV, lV) =>
          full.replace(
            `${lV}=()=>{${sV}(),${cV}()};`,
            `__t3Lg=globalThis.__t3QuotaUi?.attachLiquidGlassDocument?.(${winV}.document),${lV}=()=>{${sV}(),${cV}(),__t3Lg?.()};`,
          ),
      );
    }

    if (opts.lang === "zh") {
      if (updated.includes("Environment and worktree") || updated.includes("Ask anything. @ files")) {
        updated = applyStringPairs(updated, ZH_PAIRS_MENU);
      }
      if (updated.includes("Unpin thread") || updated.includes("Search threads")) {
        updated = applyStringPairs(updated, ZH_PAIRS_MAIN);
      }
    }

    if (updated !== text) {
      writeTextIfChanged(rel, updated, "client-ui");
    }
  }

  // 3. Scan server dist bundles dynamically (hash-agnostic)
  let needsDraftQuota = false;
  const quotaPublisherBundles = new Set();
  for (const rel of allFiles) {
    if (!rel.startsWith("apps/server/dist/") || !rel.endsWith(".mjs")) {
      continue;
    }
    let text = readText(rel);
    let updated = text;

    if (
      updated.includes("AGY_ACP_FORCE_FILE_STORAGE") ||
      updated.includes("customApiEndpoint") ||
      updated.includes("layerAssetRoute") ||
      updated.includes("makeAntigravityProvider") ||
      updated.includes("Invalid static file path")
    ) {
      updated = patchServerBundle(updated);
      if (updated.includes("__t3CacheApiHandle")) featureHits.serverCacheApi = true;
      if (updated.includes("quotaFromProviderDraft: true") || updated.includes("quotaFromProviderDraft:!0")) {
        needsDraftQuota = true;
      }
    }
    if (updated.includes("const ServerProviderUsageLimits = Struct({")) {
      updated = updated.replace(
        "windows: ForwardCompatibleArray(ServerProviderUsageWindow),\n\t/**",
        "windows: ForwardCompatibleArray(ServerProviderUsageWindow),\n\tgeminiQuotaWindows: optional(ForwardCompatibleArray(ServerProviderUsageWindow)),\n\t/**",
      );
      featureHits.geminiSidebarServerSchema = updated.includes("geminiQuotaWindows: optional(");
    } else if (updated.includes("zeroSpendCap:") && updated.includes("ForwardCompatibleArray(")) {
      updated = updated.replace(
        /(checkedAt:[\w$]+,windows:([\w$]+)\(([\w$]+)\),)(zeroSpendCap:([\w$]+)\()/,
        (_, prefix, array, window, rest, optional) =>
          `${prefix}geminiQuotaWindows:${optional}(${array}(${window})),${rest}`,
      );
      if (updated.includes("geminiQuotaWindows:") && updated.includes("zeroSpendCap:")) {
        featureHits.geminiSidebarServerSchema = true;
      }
    }
    if (
      updated.includes('fn("publishEnrichedSnapshot")') ||
      updated.includes("(`publishEnrichedSnapshot`)") ||
      updated.includes("function resolveUsageLimitsAfterProbe(") ||
      updated.includes("mergeProviderModels")
    ) {
      quotaPublisherBundles.add(rel);
    }
    if (
      updated.includes("T3CODE_TELEMETRY_ENABLED") ||
      updated.includes("isRelayTracingEnabled =") ||
      updated.includes("isRelayTracingEnabled=")
    ) {
      updated = patchTelemetryPrivacyBundle(updated);
      if (
        (updated.includes('("T3CODE_TELEMETRY_ENABLED").pipe(') && updated.includes("(false)")) ||
        (updated.includes("(`T3CODE_TELEMETRY_ENABLED`).pipe(") && updated.includes("(!1)"))
      ) {
        featureHits.telemetryOptIn = true;
      }
    }

    if (updated !== text) {
      writeTextIfChanged(rel, updated, "server-runtime");
    }
  }

  // 3b. Desktop update handoff, atomic floating Glass notification HUD stack, and relay telemetry gate.
  const desktopMainRel = "apps/desktop/dist-electron/main.cjs";
  const desktopPreloadRel = "apps/desktop/dist-electron/preload.cjs";
  const deskTextOrig = getFileNode(header, desktopMainRel) ? readText(desktopMainRel) : null;
  const preTextOrig = getFileNode(header, desktopPreloadRel) ? readText(desktopPreloadRel) : null;
  let deskWorking = deskTextOrig;
  if (deskWorking) {
    deskWorking = patchDesktopUpdateBundle(patchTelemetryPrivacyBundle(deskWorking), opts.lang);
    featureHits.desktopUpdate = deskWorking.includes("T3_GLASS_EXPECTED_VERSION");
    if (deskWorking.includes("!isCiEnvironment(") && /isRelayTracingEnabled[\s\S]{0,400}!isCiEnvironment/.test(deskWorking)) {
      featureHits.telemetryOptIn = false;
    }
  }

  // Commit the 5-part desktop notification HUD stack atomically (main + preload + renderer + settings + schema/bridge),
  // accumulating edits per file path so merged bundles can never overwrite earlier candidate patches,
  // and always reporting featureHits.desktopNotifications whenever the native notification subsystem exists.
  const hasDesktopNotifSubsystem = Boolean(
    (deskWorking && deskWorking.includes("SET_NOTIFICATION_BADGE_CHANNEL")) ||
    (preTextOrig && preTextOrig.includes("SET_NOTIFICATION_BADGE_CHANNEL")) ||
    desktopNotifRendererRel ||
    desktopNotifSettingsRel,
  );
  if (hasDesktopNotifSubsystem) {
    const stagedNotif = new Map();
    const getStaged = (rel) => {
      if (stagedNotif.has(rel)) return stagedNotif.get(rel);
      if (replacements.has(rel)) return replacements.get(rel).toString("utf8");
      return readText(rel);
    };
    const stagedTags = new Map();

    const deskNotifCand = deskWorking ? patchDesktopNotificationMainBundle(deskWorking) : "";
    let preNotifCand = "";
    if (preTextOrig) {
      preNotifCand = patchDesktopPreloadBundle(getStaged(desktopPreloadRel));
      stagedNotif.set(desktopPreloadRel, preNotifCand);
      stagedTags.set(desktopPreloadRel, "desktop-preload");
    }
    if (desktopNotifRendererRel) {
      const renCand = patchMainNotificationBundle(getStaged(desktopNotifRendererRel));
      stagedNotif.set(desktopNotifRendererRel, renCand);
      stagedTags.set(desktopNotifRendererRel, "client-ui");
    }
    if (desktopNotifSettingsRel) {
      const setCand = patchSettingsNotificationBundle(getStaged(desktopNotifSettingsRel));
      stagedNotif.set(desktopNotifSettingsRel, setCand);
      stagedTags.set(desktopNotifSettingsRel, "client-ui");
    }
    for (const defRel of desktopNotifDefaultRels) {
      const defCand = patchNotificationSettingsBundle(getStaged(defRel));
      stagedNotif.set(defRel, defCand);
      stagedTags.set(defRel, "client-ui");
    }
    if (desktopNotifBridgeRel) {
      const brCand = patchNotificationSettingsBundle(getStaged(desktopNotifBridgeRel));
      stagedNotif.set(desktopNotifBridgeRel, brCand);
      stagedTags.set(desktopNotifBridgeRel, "client-ui");
    }

    const notifDefaultPatchedRe = /notificationMode:[A-Za-z0-9_$]+\.pipe\([A-Za-z0-9_$]+\([A-Za-z0-9_$]+\("notifications-and-sound"\)\)\)/;
    const finalRen = desktopNotifRendererRel ? stagedNotif.get(desktopNotifRendererRel) : "";
    const finalSet = desktopNotifSettingsRel ? stagedNotif.get(desktopNotifSettingsRel) : "";
    const finalBr = desktopNotifBridgeRel ? stagedNotif.get(desktopNotifBridgeRel) : "";
    const allDefaultsPatched =
      desktopNotifDefaultRels.size > 0 &&
      [...desktopNotifDefaultRels].every((r) => notifDefaultPatchedRe.test(stagedNotif.get(r) || ""));
    const bridgeModuleHasDefault = Boolean(
      desktopNotifBridgeRel &&
      (!readText(desktopNotifBridgeRel).includes("notificationMode:") || notifDefaultPatchedRe.test(finalBr)),
    );
    const notifStackOk = Boolean(
      deskNotifCand.includes(DESKTOP_NOTIF_MAIN_VERSION) &&
      deskNotifCand.includes("__t3CreateGlassNotificationHud") &&
      preNotifCand.includes("showGlassNotification") &&
      finalRen.includes(DESKTOP_NOTIF_RENDERER_VERSION) &&
      finalRen.includes("__t3GlassNotifPatched") &&
      finalSet.includes('showGlassNotification?Promise.resolve("granted"):Notification.requestPermission()') &&
      allDefaultsPatched &&
      bridgeModuleHasDefault &&
      finalBr.includes(DESKTOP_NOTIF_SETTINGS_VERSION) &&
      finalBr.includes("__t3NativeSettingsBridge"),
    );
    featureHits.desktopNotifications = notifStackOk;
    if (notifStackOk) {
      deskWorking = deskNotifCand;
      for (const [rel, nextText] of stagedNotif) {
        const curText = replacements.has(rel) ? replacements.get(rel).toString("utf8") : readText(rel);
        if (nextText !== curText) {
          writeTextIfChanged(rel, nextText, stagedTags.get(rel) || "client-ui");
        }
      }
    }
  }

  if (deskWorking && deskWorking !== deskTextOrig) {
    writeTextIfChanged(desktopMainRel, deskWorking, "desktop-runtime");
  }

  if (needsDraftQuota && quotaPublisherBundles.size > 0) {
    for (const pubRel of quotaPublisherBundles) {
      const pubText = replacements.has(pubRel)
        ? replacements.get(pubRel).toString("utf8")
        : readText(pubRel);
      const pubUpdated = patchQuotaPublisherBundle(pubText);
      if (pubUpdated !== pubText) {
        writeTextIfChanged(pubRel, pubUpdated, "server-runtime");
      }
      if (
        pubUpdated.includes("input.quotaFromProviderDraft ? nextSnapshot.usageLimits") ||
        pubUpdated.includes("__t3QuotaFromDraft?")
      ) {
        featureHits.runtimeOauth = true;
      }
    }
  }

  console.log(`[t3code-quota-ui] Target app: ${appPath}`);
  console.log(`[t3code-quota-ui] Default language mode: ${opts.lang}`);
  console.log(`[t3code-quota-ui] Modified bundle entries: ${patchedSummary.length}`);
  for (const item of patchedSummary) {
    console.log(`  - ${item}`);
  }
  const hitList = Object.entries(featureHits);
  const missedCore = hitList
    .filter(([k, ok]) => !ok && !["mainLocale", "timelineTelemetry"].includes(k))
    .map(([k]) => k);
  console.log(`[t3code-quota-ui] Feature match report (${hitList.filter(([, ok]) => ok).length}/${hitList.length}):`);
  for (const [k, ok] of hitList) {
    console.log(`  ${ok ? "✓" : "⚠"} ${k}`);
  }
  if (missedCore.length > 0) {
    if (opts.requireCore) {
      throw new Error(`Update cancelled. Core hooks did not match: ${missedCore.join(", ")}`);
    }
    console.warn(`[t3code-quota-ui] WARNING: Core hooks did not match: ${missedCore.join(", ")}`);
  }

  if (replacements.size > 0) {
    validatePatchedBundles(replacements, origTexts);
    const checkedJs = [...replacements.keys()].filter(
      (r) => /\.[cm]?js$/.test(r),
    ).length;
    console.log(`[t3code-quota-ui] Pre-write validation passed (${checkedJs} JavaScript bundles syntax & integrity verified).`);
  }

  if (opts.dryRun) {
    console.log("[t3code-quota-ui] Dry run complete (no files written).");
    return;
  }

  if (replacements.size === 0) {
    console.log("[t3code-quota-ui] Bundle already up to date.");
    return;
  }

  // Rebuild ASAR archive with recalculated offsets and SHA-256 block hashes
  const chunks = [];
  let currentOffset = 0n;

  function rebuildTree(node, prefix = "") {
    if (!node || !node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child.files) {
        rebuildTree(child, rel);
      } else if (!child.unpacked && child.offset !== undefined) {
        let fileBuf;
        if (replacements.has(rel)) {
          fileBuf = replacements.get(rel);
          child.size = fileBuf.length;
          if (child.integrity) {
            child.integrity = computeIntegrity(fileBuf);
          }
        } else {
          const origStart = dataOffset + Number(child.offset);
          fileBuf = buf.subarray(origStart, origStart + child.size);
        }
        child.offset = currentOffset.toString();
        chunks.push(fileBuf);
        currentOffset += BigInt(fileBuf.length);
      }
    }
  }

  rebuildTree(header);

  const newHeaderStr = JSON.stringify(header);
  const newHeaderBuf = Buffer.from(newHeaderStr, "utf8");
  const newStrSize = newHeaderBuf.length;
  const alignedStrSize = Math.ceil(newStrSize / 4) * 4;
  const headerPad = Buffer.alloc(alignedStrSize - newStrSize, 0);

  const pickleHeader = Buffer.alloc(16);
  pickleHeader.writeUInt32LE(4, 0);
  pickleHeader.writeUInt32LE(alignedStrSize + 8, 4);
  pickleHeader.writeUInt32LE(alignedStrSize + 4, 8);
  pickleHeader.writeUInt32LE(newStrSize, 12);

  const tmpAsarPath = `${asarPath}.quota-ui.tmp`;
  const fd = fs.openSync(tmpAsarPath, "w");
  try {
    fs.writeSync(fd, pickleHeader);
    fs.writeSync(fd, newHeaderBuf);
    if (headerPad.length > 0) fs.writeSync(fd, headerPad);
    for (const chunk of chunks) {
      fs.writeSync(fd, chunk);
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpAsarPath, asarPath);

  // Update ElectronAsarIntegrity SHA-256 header digest in Contents/Info.plist
  const newHeaderHash = crypto.createHash("sha256").update(newHeaderBuf).digest("hex");
  let plist = fs.readFileSync(plistPath, "utf8");
  plist = plist.replace(
    /(<key>ElectronAsarIntegrity<\/key>[\s\S]*?<key>Resources\/app\.asar<\/key>\s*<dict>[\s\S]*?<key>hash<\/key>\s*<string>)[0-9a-fA-F]{64}(<\/string>)/,
    (_, pre, post) => `${pre}${newHeaderHash}${post}`,
  );
  fs.writeFileSync(plistPath, plist, "utf8");
  console.log(`[t3code-quota-ui] Updated ElectronAsarIntegrity: ${newHeaderHash}`);
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error(err?.stack || err?.message || err);
    process.exitCode = 1;
  });
}
