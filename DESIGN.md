# T3 Code Glass · DESIGN.md

> Authoritative UI, motion, and engineering design specification for **T3 Code Glass** (macOS T3 Code `0.1.13+` Liquid Glass & Multi-Provider Quota UI).
> Read this file before modifying `scripts/stardust/v9-stardust.css`, `scripts/patch-asar.mjs`, or any visual mockup.

---

## 1. Aesthetic Direction — *Pure Liquid Minimal*

- **Visual DNA**: Apple macOS Sequoia native precision — luminous frosted porcelain in **Light Mode**, smoked obsidian titanium in **Dark Mode**.
- **Monochrome Chrome, Semantic Signal**: Structural UI (navigation selection, active indicator bars, search capsules, view toggles, pinned shelves, hover pills) MUST remain strictly **achromatic neutral** (graphite/ink in Light, platinum/silver in Dark).
  - **Do NOT tint navigation chrome blue** (no `#0284c7` / `#38bdf8` active rows, borders, or search focus rings).
  - Reserve color exclusively for **semantic telemetry & identity**: quota health (`ok` / `warn` / `danger`), live running indicator dots (`#10b981`), and native project avatars.
- **Prioritize Subtraction**: Avoid extra toolbar rows, redundant filter pills, heavy drop shadows on inner list items, or stacked card borders.

---

## 2. Surface & Material Tokens

| Surface | Light Mode (Frosted Porcelain) | Dark Mode (Smoked Obsidian) |
|---|---|---|
| **Floating Glass Panels** (Left/Right sidebars, Composer, Model Picker) | `rgba(255, 255, 255, 0.96 → 0.90)` + `inset 0 2px 0 #fff` + `0.75px` cool-slate hairline | `rgba(22, 25, 32, 0.92 → 14, 16, 21, 0.94)` + `inset 0 1px 0 rgba(255,255,255,0.15)` |
| **Priority Shelf Card** (`.t3-sb-shelf`) | `rgba(255, 255, 255, 0.92 → 244, 245, 247, 0.76)`, `0.5px` border `rgba(15,23,42,0.085)`, soft `2px 8px` ambient shadow | `rgba(255, 255, 255, 0.056 → 0.028)`, `0.5px` border `rgba(255,255,255,0.085)` |
| **Active Sidebar Selection** (`.t3-inspora-active-pill` in Project Focus) | `rgba(15, 23, 42, 0.068 → 0.042)`, `inset 0 1px 0 rgba(255,255,255,0.85)`, `0.5px` hairline, **zero outer drop shadow** | `rgba(255, 255, 255, 0.115 → 0.065)`, `inset 0 1px 0 rgba(255,255,255,0.16)`, `0.5px` hairline |
| **Active Left Accent Bar** | `2.5px` pill, `rgba(17, 24, 39, 0.78)` | `2.5px` pill, `rgba(255, 255, 255, 0.88)` |
| **Recessed Search Capsule** | `rgba(15, 23, 42, 0.04)`, focus `#fff` + `1px` ring `rgba(15,23,42,0.22)` | `rgba(255, 255, 255, 0.055)`, focus `0.09` + `1px` ring `rgba(255,255,255,0.24)` |

### Radius Hierarchy
- Outer floating islands: `24px`
- Inner cards / priority shelves: `12px–14px`
- Interactive rows & controls: `8px–10px`
- Micro badges / status pills: `999px`

---

## 3. Typography & Retina Desktop Density Scale

Calibrated for macOS Retina Electron windows alongside `14px` chat prose:

| Element | Size | Weight | Row Height / Spacing |
|---|---|---|---|
| Project folder title | `13.5px` | `600` (`-0.012em`) | `32px` height; `2px` collapsed gap, `8px` after expanded children |
| Thread row title | `13.5px` | `470` (active `600`) | `33px` height |
| Search input | `13px` | `450` | `32px` capsule height |
| Section headers (`我的项目` / `独立对话`) | `12px` | `600` | `26px` height |
| Inline utility actions (`全部收起`) | `11.5px` | `520` | `22px` height |
| Timestamps & counts (`刚刚`, `1 天`) | `11.5px` | `400` (`tabular-nums`) | Softened via `color-mix(..., 48%, transparent)` — **never `opacity`** |

- Always apply `font-variant-numeric: tabular-nums` to percentages, token counts, `tok/s`, timers, and timestamps.

---

## 4. Layout & Interaction Architecture

### Left Sidebar (Project Focus Default)
1. **Single-Row Header**: `[Recessed Glass Search Capsule] [Project Filter] [New Thread] [Frameless Ghost View Toggle]` on one forced `flex-direction: row` line. Never stack a second toolbar row or float boxed toggle pills in mid-air.
2. **4-Tier Hierarchy**:
   - **Pinned & Active** (`.t3-sb-shelf`): Deduplicated pinned + working/attention threads with monochrome SVG pin and full-contrast titles.
   - **Projects** (`我的项目 N`): Real non-scratch projects with inline `全部收起 / 全部展开` on the section header. Disclosure chevron (`› / ⌄`) sits on the **left** (`order: -1`), `1px` vertical guide rail aligns under chevron center (`left: 13px`), child threads indent `22px`, and hover `+` aligns flush-right (`right: 4px`).
   - **Thread Groups** (`会话分组 N`): Native `0.1.16+` cross-project groups in a quiet glass container.
   - **Standalone** (`独立对话 N`): Scratch threads extracted out of Projects as clean single-line rows with a `5px` monochrome leading dot (`left: 9px`), never repeated `"无项目"` / machine-name 3-line cards.
3. **Single Active Highlight**: When `[data-t3-glider-ready="true"]` is mounted, `.t3-inspora-active-pill` owns the active background and left bar; static row `::before` bars MUST be suppressed (`content: none !important`) so two bars never stack.

### Main Chat & Telemetry
- **Centered Shared Chat Lane**: Messages and composer share the geometric midpoint between the left and right sidebars (`864px` default max-width), preserving native wide/full-width modes and floating preview avoidance.
- **Quota Semantics**: Follow native `usageLimitsShowUsed` (`Left` vs `Used`). Separate **pace warnings** ("消耗偏快 / Fast pace") from **low-balance danger tones** (`<= 20%` warn, `<= 10%` danger).

---

## 5. Iconography

- **Zero OS Emojis in Chrome**: Never use colored emojis (`📌`, `⚡`, `🔥`, etc.) in sidebar headers, badges, or buttons.
- **Monochrome Linear SVGs**: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth="1.8–2"`, `strokeLinecap="round"`, `strokeLinejoin="round"`.
- **Icon Sourcing**: Prefer searching clean, consistent vector paths via the connected **`iconmcp`** MCP server and inlining the SVG directly into `scripts/patch-asar.mjs` (preserving zero runtime external dependencies).

---

## 6. Motion & Tactile Feedback

- **Timing & Curves (120Hz ProMotion Calibrated)**:
  - Hover / Active Gliders: `150ms` hover mist, `180ms` active capsule, `190ms` segmented pills (`cubic-bezier(0.22, 1, 0.36, 1)`).
  - Origin-Aware Menus & Popovers: `transform-origin: var(--transform-origin, top center)` with `180ms` `scale(0.94) → 1` reveal.
  - Control Center Modal (`160ms` fog + `200ms` spring pop-in) & Sonner-Style Glass Toast (`220ms` bottom rise).
  - Left Sidebar Tactile Loop: `180ms` chevron rotation, `150ms` folder-child reveal (`-4px → 0`), hover `+` pop-in (`scale(0.86) → 1`), and tactile press (`scale(0.92–0.985)`, `85ms`).
- **Expressive Glass Motion (Performance-Tier & State Gated)**:
  - **Platinum Breathing Rim Beam**: Slow conic-gradient perimeter orbit on active-working surfaces (`[data-t3-working="true"]` on Composer & Priority Shelf), automatically disabled in `Ultra` and idle states.
  - **Organic Monochrome Liquid Silk Canvas**: Active only on empty welcome chat views or while AI is generating; automatically stops (`cancelAnimationFrame`) in reading/idle mode, hidden tabs, `Ultra`, or `prefers-reduced-motion: reduce`.
- **Accessibility Contract**:
  - Every `@keyframes` animation and motion transition MUST be neutralized inside `@media (prefers-reduced-motion: reduce)`.

---

## 7. Non-Negotiable Technical Guardrails

Enforced automatically by `tests/invariants.test.mjs`:

1. **Chromium Backdrop Root Invariant**: Never apply `opacity < 1`, `transform`, `scale`, `clip-path`, `isolation: isolate`, `mix-blend-mode`, `will-change`, or `animation-fill-mode: forwards/both` to any of the 4 Liquid Glass hosts (`[data-thread-details-card]`, `[data-slot="popover-popup"]:has(...)`, `[data-slot="composer-host"]`, `[data-slot="sidebar"][data-side="left"] [data-slot="sidebar-inner"]`). Every `::before` SVG refraction layer must keep `background: transparent !important`.
2. **Never Clobber Tailwind Hover Opacity**: Native T3 Code swaps timestamps for hover actions (`稍后处理` / `搞定`) via `group-any-hover/sidebar-row:opacity-0`. Always style dimmed timestamps via `color: color-mix(...)` — never `opacity`.
3. **Zero External Runtime Dependencies**: `.mjs` files may only import `node:*` built-ins or relative local modules.
4. **Verification Before Install / Push**:
   - Regenerate `checksums.sha256` whenever any of the 5 tracked payload files change.
   - Run `node --test tests/*.test.mjs` and confirm all tests and `20/20` patch hooks pass.
   - Never `--relaunch` or force-quit T3 Code from inside an active T3 Code session; verify `codesign --verify --deep --strict` and let the user press `⌘ + Q`.
