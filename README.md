<div align="center">

<img src="assets/icon.svg" width="68" height="68" alt="T3 Code Quota UI" />

# T3 Code Glass

**面向 macOS 版 [T3 Code (`0.1.13+`)](https://github.com/pingdotgg/t3code) 的四面液态玻璃 UI 与多厂商实时配额增强插件**
一行命令，为 T3 Code 带来模型选择器、左右侧栏与底部聊天框四面同源液态玻璃（Liquid Glass），并同屏查看 Gemini / Codex 等全部已连接模型配额、上下文缓存拆解与 `¥ CNY / $ USD` 双语用量大盘，零依赖 3 秒安装、随时无损还原。

*4-surface Liquid Glass UI & multi-provider live quota enhancement for macOS T3 Code (`0.1.13+`) — refractive model picker, floating glass sidebars & sculpted lens composer, alongside Gemini/Codex live quotas, context breakdown, `¥ CNY / $ USD` & `中 / EN` switching, zero-dependency install, and instant rollback.*

[![Version: v1.4.9](https://img.shields.io/badge/Version-v1.4.9-f43f5e.svg)](https://github.com/Max-Reisinger/t3code-glass)
[![T3 Code: 0.1.13+](https://img.shields.io/badge/T3%20Code-0.1.13%2B-6366f1.svg)](https://github.com/pingdotgg/t3code)
[![Platform: macOS](https://img.shields.io/badge/Platform-macOS%20(Apple%20Silicon%20%26%20Intel)-38bdf8.svg)](#一键安装--quick-install)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero%20(Bundled%20Runtime)-f59e0b.svg)](#一键安装--quick-install)

[**一键安装**](#一键安装--quick-install) · [**v1.4.9 亮点**](#v149-核心特性与更新亮点) · [**界面预览**](#界面预览--visual-preview) · [**功能对比**](#核心亮点对比) · [**English Guide**](#english-documentation) · [**常见问题**](#常见问题--faq)

</div>

---

## 一键安装 / Quick Install

> **零外部依赖 · 3 秒完成**：脚本仅在本地运行，自动识别 `/Applications` 下的 `T3 Code (Beta).app`、`T3 Code.app`、`t3 (Beta).app` 或 `T3 Code (Nightly).app`；未安装 Node.js 时会自动复用 T3 内置 Electron 运行时，修改前自动备份原版至 `~/.t3/quota-ui-backups/`，并附带 `checksums.sha256` 远程校验。

打开 macOS **终端（Terminal）**，粘贴以下一行命令回车：

```bash
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash
```

安装完成后，按 **`Cmd + Q`** 完全退出 T3 Code 再重新打开即可生效。

```bash
# 安装并自动重启 T3 Code
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash -s -- --relaunch

# 首次默认使用英文界面（进入「用量与配额」后仍可随时点 [中 | EN] 免重启切换）
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash -s -- --lang en

# 手动指定 .app 路径
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash -s -- --app "/Applications/T3 Code (Beta).app"

# 开启严格 SHA-256 校验模式
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | T3_QUOTA_UI_REQUIRE_CHECKSUM=1 bash
```

### 一键卸载与无损回滚 / One-Command Rollback

随时执行以下命令即可 **1 秒字节级还原**回修改前的官方原版：

```bash
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/uninstall.sh | bash
```

---

## `v1.4.9` 核心特性与更新亮点

### 1. 全面适配 T3 Code `0.1.13+` & 恢复 Antigravity / Gemini 实时配额
- **原生恢复实时配额轮询**：针对 `0.1.13` 移除内置 Antigravity 配额轮询的问题，补回后台 60 秒实时轮询与 `runtimeLayer` 快照透传（含退出登录竞态保护），自动兼容 Apple Silicon 与 Intel Mac。
- **适配 `0.1.13` 新架构**：完整兼容 React Compiler 记忆化更新（`publishComposerLive` 实时同步）、单组件 Tooltip、原生语言目录同步，且默认展开右侧栏「上下文」与「配额限制」区块（仍保留原生菜单手动开关）。

### 2. 多厂商配额同屏展示（不再随模型切换隐藏）
- **右侧栏 20 格 LED 燃料矩阵**：同时显示所有已连接提供方的配额卡片（如 **Antigravity / Gemini + Claude 模型池** 与 **Codex**），当前会话使用的提供方自动置顶，其余提供方紧随其后；顶部紧邻「上下文缓存拆解 + 会话平均速度（`tok/s`）遥测卡片」。
- **底部极简遥测状态条**：左侧显示上下文分段进度条与用量占比，右侧横向并排显示所有提供方的腕表圆弧剩余额度；**纯静态展示**，移除多余顶栏胶囊与误触弹窗，视野更干净。
- **消息尾部 TTFT / 吞吐徽章**：每条助手回复右下角常驻显示 `TTFT` 与生成速率（`t/s`），鼠标悬浮展示输入/输出 Token、缓存命中率与耗时拆解。

### 3. 全景「用量与配额」大盘增强
- **双列紧凑 `限额 (Limits)` 网格**：纵向高度压缩约 **65%**，多厂商一屏尽览；每个配额窗口附带**实时燃尽速率预测**（安全 / 偏快 / 预计触顶时长）。
- **同厂商多账号左右分栏 & 物理隔离**：双 Antigravity / 双 Codex 实例各自独立分栏展示，Antigravity 实例级凭证文件隔离，彻底避免双号登录互盖。
- **`¥ CNY / $ USD` 一键切换 + 悬浮汇率设置**：点击顶部货币切换按钮即可实时换算全页金额与折线图 Y 轴刻度，点击汇率徽章即可弹窗自定义汇率（默认 `7.25`）。
- **`中 / EN` 免重启双语切换**：与 T3 Code 原生语言设置双向同步。

### 4. 效率与隐私增强工具集
- **四面同源液态玻璃 UI（Liquid Glass）**：内置 10 套定向缓存 SVG 折射滤镜与 RAF 节流指针镜面高光追踪，覆盖 **模型选择弹窗（去搜索框 + 圆点居中液态折射滑块 + 底部模型胶囊）**、**右侧状态栏（24px 水滴微色散玻璃）**、**底部聊天输入框（26px 厚倒角立体玻璃舱 + 液态圆钮）** 与 **左侧菜单栏（纯白底 × 亮白水晶 3D 悬浮岛）**，自动兼容浅/深色与 `prefers-reduced-transparency` 无障碍降级。
- **模型选择器内嵌配额徽章**：在模型列表行与提供方侧栏图标上直接标注颜色分级的剩余额度百分比，方便多号负载均衡。
- **内置预览「图钉批注」（Preview Pin Annotations）**：在预览面板工具栏点击 **`📌 批注`**，在页面任意位置扎编号图钉并填写修改意见，一键截图并注入对话输入台。
- **macOS 磁盘缓存清理中心**：在「用量与配额」顶部工具栏点击 **`🧹 缓存`**，先预览日志与 Electron 缓存精确体积，勾选确认后再清理，绝不触碰会话数据库与账号凭证。
- **严格隐私保护**：PostHog 与 Axiom 遥测默认关闭（严格 opt-in），仅在显式设置 `T3CODE_TELEMETRY_ENABLED=true` 时启用。

---

## 界面预览 / Visual Preview

### 1. `¥ CNY / $ USD` 实时汇率换算 + `中 / EN` 一键双语大盘

<p align="center">
  <img src="assets/cost-cny-i18n-preview.svg" width="100%" alt="CNY/USD Instant Switcher and Full Chinese Usage Dashboard" />
</p>

### 2. 双列紧凑 `限额 (Limits)` 全景配额面板（多厂商 · 双账号分栏一屏看全）

<p align="center">
  <img src="assets/limits-grid-preview.svg" width="100%" alt="Compact 2-Column Multi-Account Limits Grid" />
</p>

### 3. 右侧栏上下文缓存拆解 + 多厂商 20 格 LED 燃料矩阵 + 底部遥测条

<p align="center">
  <img src="assets/telemetry-sidebar-preview.svg" width="100%" alt="Context Breakdown and 20-Cell LED Quota Fuel Matrix" />
</p>

---

## 核心亮点对比

| 功能模块 | 官方原版 (`0.1.13`) | 本增强版 (`t3code-glass v1.4.9`) |
| :--- | :--- | :--- |
| **多厂商配额同屏** | 仅显示当前会话对应的单个提供方 | **右侧栏 + 底部状态条同时展示所有已连接提供方**（如 Gemini + Codex），当前会话提供方置顶 |
| **Antigravity / Gemini 配额** | `0.1.13` 移除了原生配额轮询 | **恢复 60 秒实时轮询 + 快照透传**，支持多账号独立文件隔离与退出竞态保护 |
| **对话界面简洁度** | 无多厂商底栏或需频繁切页查看 | **极简静态底栏**（上下文 + 全厂商圆弧），无多余顶栏胶囊与误触浮层；完整配额与平均 `tok/s` 遥测卡片常驻右侧栏 |
| **`Limits` 面板布局** | 单列大卡片堆叠，3 个以上厂商需滚动 | **双列紧凑网格（`2-Column Grid`）** + 燃尽速率预测，纵向高度压缩约 **65%** |
| **计价货币与双语** | 仅 `$ USD` 美元 | **顶部 `[¥ CNY \| $ USD]` 一键切换**（支持点击弹窗自定义汇率）+ **`[中 \| EN]` 免重启双语同步** |
| **模型选择与界面材质** | 文本列表单选，无配额提示 | **四面同源液态玻璃 UI**（模型选择器 + 左右侧栏 + 底部聊天框）+ 圆点对齐液态滑块 + 权限单行快切 + **内嵌颜色分级剩余额度徽章** |
| **预览批注与缓存清理** | 无 | 内置预览 **`📌 批注`** 截图联动 + 用量栏 **`🧹 缓存`** 先预览后清理中心 |
| **安装与回滚** | — | **零外部依赖 3 秒补丁** + `checksums.sha256` 校验 + **1 秒无损还原** |

---

## 多账号并排配置指南（以双 Antigravity / 双 Codex 为例）

1. 打开 T3 Code 左下角 **设置（Settings）→ 模型提供方（Providers）**。
2. 新增第二个同类型提供方实例（例如第二个 `Antigravity` 或 `Codex` 实例，自定义名称如 `AG #2`）。
3. 分别登录授权后，即可在右侧栏、底部状态条以及 **用量与配额（Usage）→ 限额（Limits）** 中看到两个账号各自独立刷新、左右并排对比，不会互相覆盖凭证。

---

## 仓库目录结构 / Repository Structure

```text
t3code-glass/
├── install.sh                       # macOS 一键安装脚本（零依赖 3 秒补丁，支持 --relaunch / --lang / --app）
├── uninstall.sh                     # macOS 一键无损还原脚本（基于 ~/.t3/quota-ui-backups 快照回滚）
├── checksums.sha256                 # 远程脚本与静态资源 SHA-256 完整性校验清单
├── scripts/
│   ├── patch-asar.mjs               # 纯 Node 标准库实现的 ASAR 补丁器（适配 T3 Code 0.1.13 / 0.1.14+）
│   ├── apply-source-patches.mjs     # 面向源码编译用户的 TypeScript 源码补丁脚本（--build-full）
│   └── stardust/
│       └── v9-stardust.css          # 液态玻璃 UI / 遥测面板 / 模型选择器 / 左右侧栏与输入框样式表
├── tests/
│   ├── gemini-sidebar.test.mjs      # 配额抓取、侧栏分组、平均 tok/s 遥测与防闪烁稳定性单元测试
│   └── invariants.test.mjs          # 语法、SHA-256、Chromium Backdrop Root、零空载动效与文档同步检查
├── assets/                          # 矢量界面预览图与图标资源
└── LICENSE                          # MIT 开源协议与上游版权声明
```

---

## English Documentation

### Highlights (`v1.4.9` for T3 Code `0.1.13+`)

- **Full T3 Code `0.1.13+` Support & Restored Antigravity / Gemini Quota Polling**: Restores live 60s Antigravity/Gemini quota polling and `runtimeLayer` snapshot passthrough (with sign-out race guards and per-instance file isolation), compatible with both Apple Silicon and Intel Macs.
- **Simultaneous Multi-Provider Quota Display**: Displays all connected providers (e.g., Gemini/Antigravity + Codex) at the same time in both the **right sidebar** (20-cell LED fuel matrix per provider + context breakdown & always-visible session avg `tok/s` telemetry card) and the **bottom composer telemetry strip** (clean, non-intrusive static gauges — no topbar pill clutter or accidental click popovers).
- **Compact 2-Column `Usage -> Limits` Dashboard**: ~65% shorter vertical layout with side-by-side multi-account split bars, real-time burn-rate forecasts, custom Claude API endpoint visibility, instant `¥ CNY / $ USD` toggle with inline FX rate popover, and live `中 / EN` switching synced with native locale settings.
- **4-Surface Liquid Glass UI & Privacy**: Shared optical SVG refraction across the Model Picker, Left & Right Sidebars, and Sculpted Lens Composer (with `prefers-reduced-motion` / `prefers-reduced-transparency` fallbacks), Model Picker quota badges, assistant turn TTFT / `tok/s` hover telemetry badges, Preview Pin Annotations (`📌`), macOS Disk Cache Preview & Cleanup Center (`🧹`), and strictly opt-in analytics (`T3CODE_TELEMETRY_ENABLED=false` by default).

### Quick Start (macOS)

```bash
# Install with Chinese (zh-CN) default UI (switchable live to EN anytime in Usage toolbar):
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash

# Install with English (EN) default UI:
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash -s -- --lang en

# Install and automatically restart T3 Code:
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/install.sh | bash -s -- --relaunch

# Restore original unpatched T3 Code anytime:
curl -fsSL https://raw.githubusercontent.com/Max-Reisinger/t3code-glass/main/uninstall.sh | bash
```

---

## 常见问题 / FAQ

<details>
<summary><b>Q1：如何自定义人民币参考汇率（默认 7.25）？</b></summary>

在「用量与配额」顶部工具栏切换到 `¥ CNY` 后，直接点击旁边的汇率徽章（如 `1$ = ¥7.25`）即可打开悬浮输入框修改并即时生效，随时可一键恢复默认值。
</details>

<details>
<summary><b>Q2：安装补丁后聊天记录、项目配置或账号信息会丢失吗？</b></summary>

**完全不会。** T3 Code 的会话数据库、工作树与账号数据均存放在 `~/.t3/userdata` 中，本补丁仅修改 `/Applications` 下应用包内的前端与服务端展示逻辑，不触碰任何用户业务数据。
</details>

<details>
<summary><b>Q3：T3 Code 官方客户端自动更新后需要重新安装吗？</b></summary>

是的。官方更新替换 `app.asar` 后，只需重新执行一次一键安装命令（3 秒完成），脚本会自动检测新版本号、刷新备份快照并重新应用补丁。
</details>

<details>
<summary><b>Q4：补丁脚本会上传我的 Token 或配额数据吗？</b></summary>

**绝不上传。** 仓库全部代码均为纯明文 Shell 与 Node 标准库脚本（零第三方 npm 依赖、零混淆二进制、零外部遥测上报），所有配额请求均在本地客户端与你已授权的模型官方接口之间直接通信，欢迎随时审阅 [`scripts/patch-asar.mjs`](scripts/patch-asar.mjs)。
</details>

---

## 上游项目致谢与开源协议 / Credits & License

本项目基于 **MIT License** 开源发布，谨向以下优秀的上游开源项目与作者致谢：

- **[Leobai03/t3code-quota-ui](https://github.com/Leobai03/t3code-quota-ui)** — 本项目最初的上游配额增强补丁仓（MIT License）。
- **[pingdotgg/t3code](https://github.com/pingdotgg/t3code)** — 官方开源客户端与多代理编排底座（[MIT License](https://github.com/pingdotgg/t3code/blob/main/LICENSE)）。
- **[nanami-0713/t3code](https://github.com/nanami-0713/t3code)** (`feat/restrained-telemetry-ui`) — 克制派底部遥测状态条、Context 分段卡片与 20 格配额燃料矩阵设计灵感与开源实现（MIT License）。
- **[T3 Stardust (`zds-xiaoxin/xiaoxin-t3code`)](https://github.com/zds-xiaoxin/xiaoxin-t3code)** — V18 流体星舰推理强度滑块、Composer V9 样式、模型选择器内嵌剩余额度与额度燃尽预测设计灵感来源（MIT License）。

---

## 免责声明 / Disclaimer

本项目为社区维护的开源界面增强补丁，与 T3 Tools Inc.、Anthropic、OpenAI、Google、xAI 或 Cursor 官方无隶属关系。请在遵守各模型服务商条款及上游开源协议的前提下自行使用；修改本地应用包前脚本会自动创建备份，如有任何异常可随时通过 `uninstall.sh` 一键还原。
