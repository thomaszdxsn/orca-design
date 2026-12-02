# Design Editor

Orca Design（公开仓库目标：`thomaszdxsn/orca-design`）是一款画布优先、本地协作的高保真可点击设计稿自定义编辑器插件（`0.12.0`）。打开 `.odesign` 默认呈现画布与紧凑顶部工具栏（画板切换、「预览 / 点选」模式区分、「应用候选」、「更多工具」），支持 v2 稿内 design tokens 可组合设计稿并兼容旧版 v1 线框稿。

本插件仅用于设计评审与局部迭代，不生成真实业务后端，不内置模型服务，不执行设计稿或模型输出中的脚本，不联网，不加载外部字体或外链图片。

- `execution`: `sandboxed-ui`
- `pluginApi`: `1`
- `customEditors[0].frame`: `isolated`
- `capabilities`: `[]`（权限零增量，仅调用公开 `orca.document` 与 `orca.files.saveAs`）
- 许可证：本仓原创源码与自制资产采用 [MIT License](LICENSE)（`Copyright (c) 2026 thomaszdxsn`）；第三方工具与外部依赖单独适用各自许可（见文末说明）。

> **验收状态提示**：当前快照为本地发布候选，清单最低版本已对齐至本机实测的 Orca CLI `1.4.287`（`engines.orca: ">=1.4.287"`，不承诺更旧版本）；真实 Orca `1.4.287` 桌面端安装/加载/原生对话框/`Cmd+S` 仍待单独隔离桌面验收。

---

## 环境要求与支持范围

| 场景 | 所需环境 | 说明与已验证状态 |
| --- | --- | --- |
| 独立浏览器预览、Workspace CLI、离线导出、浏览器打包 | **Bun**（本机实测 `1.3.14`） | **零 npm 第三方依赖**，无需执行 `npm install`，干净导出即可直接运行。 |
| 插件清单校验、静态检查、类型生成、单元测试 | **Orca CLI**（本机实测 **`1.4.287`**）+ Node.js | `orca plugin types / validate / test / check / inspect` 已在 Orca `1.4.287` 实测通过；`tsconfig.json` 依赖 `orca plugin types .` 生成的 `.orca/types/tsconfig.json`，单元测试导入由 Orca CLI 注入的 `orca/testing`（不可脱离 Orca 用 `bun test` 直接运行）。 |
| Orca 桌面端插件运行与最低版本边界 | Orca **`1.4.287`** 或更新版 | 已在 Orca `1.4.287` 桌面用合成稿验证安装审批、筛选画板、试改取消、`Cmd+S` 落盘与重开。清单下限为 `1.4.287`；不承诺更早版本。 |
| 隔离浏览器回归脚本（`scripts/check-*-browser.ts`，可选） | **Bun** + 外部 **Playwright**（Apache-2.0）+ **Chromium / Chrome** | 仓库不内置 `package.json` 或浏览器二进制；须按下方说明外部安装并通过环境变量传入路径。 |

---

## 快速开始

### 1. 独立浏览器预览（不启动 Orca，仅需 Bun）

仓库内置了基于 `preview/isolated-host.ts` 的本地模拟宿主，用于在不启动 Orca 桌面的情况下打开真实 `editor/main.ts`（运行在 `sandbox="allow-scripts"` 不透明 iframe 内）：

```sh
# 使用仓库内默认合成任务列表样例（examples/todomvc-harbor.odesign）
bun scripts/preview.ts

# 指定本地 .odesign 文件（启动时一次性只读快照，不写回也不监控源文件）
bun scripts/preview.ts --design examples/todomvc-harbor.odesign
```

- 默认监听 `http://127.0.0.1:4173/`（可用 `PORT=<port>` 改端口，`Ctrl+C` 退出）。
- 顶栏提供命名视口切换（`窄分栏 520` / `中分栏 680` / `桌面 1440`）以及模拟 `Save`、重开、重置、外部更新（触发 `onDidChange` 与 `baseVersion` 冲突校验）。
- 仅当编辑器的 `files.saveAs` 产出符合 `.odesign-request.json` 合同且 `baseSha256` 等于当前模拟已保存字节的修改单时，父页才会显示「修改单待下载」（明确提示仅在点击后下载、未发送给 Bot，需手动分别下载修改单与对应 `.odesign` 副本）。
- **边界声明**：本命令仅模拟宿主接口，**不是**真实 Orca 桌面、原生系统文件对话框、真实 `Cmd+S` 落盘、插件审批或自动回传的验收。`preview/index.html` 仅为旧版静态导航样例，不是编辑器入口。

### 2. Workspace CLI（校验、生成、局部候选与打开指引，仅需 Bun）

`scripts/odesign.ts` 提供确定性的 schema 校验、版本指纹绑定与独占落盘（`wx`，绝不覆盖已有文件，绝不直接改写已保存原稿）：

```sh
# 查看实时字段合同、15 种语义组件与高保真生成自检清单（可选附带只读本地设计规范）
bun scripts/odesign.ts contract
bun scripts/odesign.ts contract --design-guide <path-to-guide.txt>

# 校验设计稿、候选文件或修改单
bun scripts/odesign.ts validate examples/todomvc-harbor.odesign --json
bun scripts/odesign.ts validate templates/todomvc-example.odesign --json
bun scripts/odesign.ts validate <file.odesign-request.json> --against <source.odesign> --json
bun scripts/odesign.ts validate <file.odesign-candidate.json> --against <source.odesign> --json

# 独占创建新设计稿（支持可重复 --png <key>=<local.png> 注入经流式校验的静态 PNG）
bun scripts/odesign.ts create <new.odesign> --input <doc.json>

# 基于已保存原稿生成独立局部候选（绝不修改原稿；可附加 --request 绑定修改单）
bun scripts/odesign.ts candidate <source.odesign> <out.odesign-candidate.json> --input <patch.json>

# 只读核验同工作区 real path 并打印可复制的 Orca 打开命令（默认不切换界面）
bun scripts/odesign.ts open <source.odesign>
bun scripts/odesign.ts open <out.odesign-candidate.json> --against <source.odesign>
```

关于 `open` 与 `local.design-editor` 的说明：

- `scripts/odesign.ts open` 默认**只打印** `orca plugin open local.design-editor --editor <realPath> --environment local`，不切换当前界面；仅在显式追加 `--exec` 时才会调用本机 `orca`（或 `ORCA_BIN`）。
- 其中 `local.design-editor` + `--environment local` 对应**本地开发加载**的插件键名；若在真实 Orca 桌面通过其他目录或安装方式加载，需以 Orca 实际注册的插件键名为准。
- 公开 `orca plugin open` / `orca file open` **不会**自动放置聊天分栏，也**不**自动应用或保存候选；同屏操作仍需在 Orca 界面手动拆分窗格。`open --exec` 需真实桌面授权，未在本候选的本地命令行检查中实机调起桌面界面。

### 3. 离线导出（评审 HTML + 编码交接 JSON，仅需 Bun）

```sh
# 输出到尚不存在的新目录（同时生成 review.html 与 handoff.json）
bun scripts/export-design.ts examples/todomvc-harbor.odesign /tmp/odesign-review-out

# 可选附加外部配色、按钮映射、交接说明与项目设计规范（均独立校验并记录独立 SHA-256）
bun scripts/export-design.ts <saved.odesign> <new-dir> \
  --design-system examples/project-colors.odesign-system.json \
  --component-mapping examples/project-buttons.odesign-components.json \
  --handoff-notes <notes.odesign-handoff.json> \
  --design-guide <guide.txt>
```

- 目标目录必须尚不存在，父目录必须已存在；任何校验失败或摘要矛盾均以非零状态退出且不创建目标目录。
- `review.html` 使用原生 `#screenId` 锚点与 CSS `:target` / `:has()` 导航，无 `<script>`，无外部请求（仅含嵌入 PNG 时在 CSP 中放行 `img-src data:`），可直接离线打开。
- `handoff.json` 保留原始 `.odesign` 字节的 `source.sha256`、v2 稿内 `designTokens`，并严格省略原始 PNG base64（仅在 `embeddedImages` 中给出 `bytesIncluded: false`、尺寸、`alt`、`pngBytes` 与 `pngSha256`），不记录本机路径。

---

## 插件本地开发、校验与最小安装说明

### 1. 校验、检查与单元测试（需 Orca CLI `1.4.287`）

在仓库根目录（或干净导出的候选目录）运行以下只读/本地开发命令（均不安装、不批准、不修改 Orca 宿主状态）：

```sh
orca plugin types .
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
orca plugin inspect . --json
```

- **打包验证（仅需 Bun）**：`editor/main.ts` 可直接由 Bun 打包为单文件浏览器产物（无外部 npm 依赖）：
  ```sh
  bun -e 'const r = await Bun.build({ entrypoints: ["./editor/main.ts"], target: "browser" }); if (!r.success) process.exit(1); console.log("ok", r.outputs[0].size)'
  ```
- **TypeScript 静态检查现状**：运行 `orca plugin types .` 后执行 `tsc --noEmit`，全部 26 个生产 `editor/*.ts` 文件为 **0 错误**；但部分既有 `editor/*.test.ts` 与 `scripts/synthetic-png.ts` 会报告类型错误（原因：`.orca/types/tsconfig.json` 不含 `@types/node` 声明、`orca/testing` 类型声明缺少 `assert.doesNotMatch` 及部分旧测试缺少 v1/v2 联合收窄）。日常插件校验请以 `orca plugin check . --json` 与 `orca plugin test . --json` 为准。

### 2. 最小插件运行包与真机安装说明（需用户显式批准，未在本次审计实机执行）

运行本插件最少仅需以下 28 个文件（`orca-plugin.json`、`editor/` 下 26 个非测试 `.ts` 文件与 `templates/todomvc-example.odesign`），不含 `scripts/`、`examples/`、`preview/` 或测试文件。

若要在真实 Orca 桌面端试用本插件，需由用户显式执行本地加载与权限批准（`capabilities: []`，无额外能力申请；以下桌面加载/批准命令属于真机验收动作，**未在本次本地候选审计中执行**）：

```sh
# 仅作参考（需真机桌面授权，未在本审计中运行）：
# orca plugin dev load <plugin-dir>
# orca plugin enable local.design-editor --approve
```

### 3. 可选：隔离浏览器回归检查（需外部 Playwright 与 Chromium）

仓库 `scripts/check-*-browser.ts` 提供无头 Chromium 隔离回归脚本，均在 `127.0.0.1` 的 `sandbox="allow-scripts"` 模拟宿主内运行，不连接真实 Orca 桌面。

由于仓库不提供 `package.json`，运行前请在一个独立的本地目录准备 Playwright（Apache-2.0）与 Chromium（或复用本机已安装的 Chrome/Chromium）：

```sh
# 示例：在临时目录准备可重复的 Playwright 依赖（未随本仓内置）
mkdir -p /tmp/odesign-pw && npm --prefix /tmp/odesign-pw install --no-save playwright

# 运行单项隔离浏览器检查（通过环境变量显式指定模块与浏览器路径）
PLAYWRIGHT_MODULE=/tmp/odesign-pw/node_modules/playwright \
CHROMIUM_EXECUTABLE="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
bun scripts/check-invalid-open-browser.ts
```

（Linux/Windows 请将 `CHROMIUM_EXECUTABLE` 改为本机 Chromium 可执行文件路径，或执行 `npx --prefix /tmp/odesign-pw playwright install chromium` 后省略 `CHROMIUM_EXECUTABLE`。）

---

## 核心功能与安全边界

### 编辑器交互与数据模型

- **画布优先与就地属性编辑**：打开 `.odesign` 默认展示画布与紧凑顶栏；切至「点选」后可点击卡片空白处选卡、点击子节点选子节点，并支持键盘选区、画板切换焦点保持与祖先路径切层。支持就地实时预览并版本化确认修改：标题/按钮文案（v1/v2）、v2 正文（文案/字号/色调）、v2 卡片（密度/内边距/间距/表面层级/边框）、v2 徽标（色调/外观/状态圆点）。预览与取消零写入；确认写入经带 `baseVersion` 的 `applyEdit` 写入缓冲，由 Orca `Cmd+S` 落盘。
- **非冲突内联草稿安全恢复**：遇到外部文档更新时保护已有未提交草稿，仅对无冲突目标提供显式恢复入口，不静默覆盖外部更新。
- **本地修改单（`.odesign-request.json`）与锚定意见弹窗**：在选区面板或画布锚定反馈弹窗中输入修改意图，经 `orca.files.saveAs` 另存绑定精确已保存字节 `baseSha256` 的最小本地修改单（不含本机路径、无关画板或对话记录）。脏缓冲会被明确拦截，界面明确提示「尚未发送」，**不存在任何未公开自动回传到 Bot 会话的通道**。
- **局部候选对比与同选区 A/B 候选评审**：顶部「应用候选」支持单案前后对比/高亮/取消零写/确认应用；选中真实节点后可在检查器进入同稿、同版、同选区的 A/B 候选评审（1440px 并排、520/680px 原位切换），验证清单与人工决定分离，确认仅单次提交所选单案，不合并两份补丁。
- **结构化高保真数据（v2 + v1 兼容）与 15 种有限语义组件**：
  - 容器：`stack`、`grid`、`card`
  - 展示与导航：`heading`、`text`、`button`、`nav-item`、`badge`、`metric`、`progress`、`field`（仅外观展示）、`divider`、`avatar`（仅首字，无外链）、`kv`、`image`（本地静态 PNG 截图）
  - 严格拒绝任意 HTML、CSS、`style` 字段、外链字体/图片、第三方脚本与重复 JSON 键。
- **本地静态 PNG 嵌入**：`editor/png.ts` 为纯 TypeScript 零依赖静态 PNG 校验器（浏览器与 CLI 共用），仅接受非隔行（`interlace=0`）、≤8-bit 静态 PNG，校验签名、CRC-32、`IHDR`/`PLTE`/`IEND`，拒绝 APNG（`acTL`/`fcTL`/`fdAT`）、`zTXt`/`iTXt`、超限辅助 chunk、URL/路径/SVG/JPEG/WebP，并经平台原生 `DecompressionStream('deflate')` 流式验证 `IDAT`（与可选 `iCCP`）压缩流、Adler-32、扫描行长度、行 filter 字节（0..4）与索引色盘边界。上限：单图 ≤ 1 MiB、单文档 ≤ 16 张 / 3 MiB 图片 / 5 MiB 总大小、单候选 ≤ 2 MiB 图片 / 3 MiB 总大小。
- **新建文件模板（Tasks example）**：`orca-plugin.json` 的 `contributes.newFiles` 使用兼容贡献 ID `two-screen-prototype`，菜单标题为 **Tasks example**，指向 `templates/todomvc-example.odesign`（文档 ID `todomvc-example`，结构与交互沿用仓库合成样例 `examples/todomvc-harbor.odesign`）。该样例为受经典 TodoMVC 任务列表交互范式启发而原创合成的 `.odesign` v2 交互原型，点击 All / Active / Completed 仅作画板跳转演示（新增/勾选/清除为静态展示），**并非官方 TodoMVC 项目制品，亦不包含 TasteJS/TodoMVC 的 HTML、CSS 或脚本源码**。旧版 v1 两屏线框 `templates/two-screen.odesign` 保留用于向后兼容与单测。
- **按需工具（「更多工具」）**：包含插件内离线导出（含外部 4 色 `*.odesign-system.json`、项目按钮映射 `*.odesign-components.json`、交接说明 `*.odesign-handoff.json` 与可选设计规范摘要 `provenance`）、已保存版本对比（按稳定 ID 识别增删与变更，不读缓冲）、绑定字节摘要的评审反馈（`*.odesign-feedback.json`）以及收拢在「高级」中的备用手工流。
- **可选跨插件工作流（Whiteboard，非本仓内置）**：`scripts/odesign.ts contract` 中的 Whiteboard 总览指引面向独立扩展仓库的 `.orcawhiteboard` 与 `node scripts/design-cards.mjs`；该脚本**未随本仓提供**，缺少时按原 CLI 边界报错退出，不以独立 HTML 或伪造快照替代。

---

## 许可证、第三方材料与未验证边界

### 许可证与第三方材料

- **本仓原创内容（MIT）**：本仓库（`thomaszdxsn/orca-design`）内的原创源码与自制资产（包括 `editor/`、`preview/`、`scripts/`、自制模板与合成示例，以及 `editor/render.ts` 中的自制 `20×20` 内联几何 SVG 图标路径）按 [MIT License](LICENSE) 授权，版权归 `Copyright (c) 2026 thomaszdxsn` 所有。
- **第三方材料与外部依赖（单独适用原许可，不重授权）**：
  - **Orca 宿主与 CLI（`orca/frame`、`orca/testing`、`orca` 命令）**：由用户本机 Orca 环境提供，适用 Orca 各自许可与使用条款，不在本仓 MIT 许可覆盖范围内。
  - **Playwright 与 Chromium（可选浏览器测试依赖）**：本仓不分发其代码或二进制；Playwright 适用 Apache-2.0，Chromium 适用其各自上游许可，本仓不对其作重新授权。
  - **系统字体名称与运行时**：`editor/render.ts` 仅在 CSS `font-family` 中引用操作系统既有字体名称，未打包或再分发任何字体文件；Bun / Node.js 运行时分别适用其上游许可。
  - **任务列表示例灵感与非官方声明**：公开新建菜单已采用中性名称 `Tasks example`，为保持兼容保留了贡献 ID `two-screen-prototype`、模板路径 `templates/todomvc-example.odesign`（`documentId: "todomvc-example"`）与样例 `examples/todomvc-harbor.odesign`（`documentId: "todomvc-harbor-list"`，SHA-256 `2e5af1b98ca21b6612416886808b11cb036e49e001364a09822faeb1c288144b`）。二者均为受经典 TodoMVC 筛选交互启发而原创合成的 `.odesign` JSON 数据，**并非官方 TodoMVC 项目制品，亦不包含 TasteJS/TodoMVC 的 HTML、CSS 或脚本源码**；相关第三方名称与商标权利仍归原权利人所有。
  - **可选跨插件引用（Whiteboard）**：文档提及的 `.orcawhiteboard` 与 `scripts/design-cards.mjs` 属于独立仓库，未随本仓分发，适用其各自许可。

### 仍待执行的验证

- 从 Orca 界面的原生模板菜单新建、原生文件选择器与 Design 修改单的 `files.saveAs` 保存对话框未在首版桌面验收中复测；`Tasks example` 已通过 CLI 从模板创建并在实际桌面打开；
- 真实 Orca agent 会话中端到端自然语言生成与消费本地修改单；
- 本仓库全部 28 个可选浏览器回归脚本在外部环境中的全量回归。
