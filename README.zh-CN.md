# pi-a2ui-tui — Pi 编程助手的 A2UI 终端扩展

**pi-a2ui-tui** 是一个 Pi 扩展，可以在终端直接渲染 [A2UI v1.0](https://a2ui.org/) 表单、审批卡片和只读状态面板，无需浏览器。

[![MIT license](https://img.shields.io/badge/license-MIT-blue)](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/LICENSE)
[![npm version](https://img.shields.io/npm/v/pi-a2ui-tui)](https://www.npmjs.com/package/pi-a2ui-tui)
[![npm downloads](https://img.shields.io/npm/dm/pi-a2ui-tui)](https://www.npmjs.com/package/pi-a2ui-tui)
[![Pi extension](https://img.shields.io/badge/Pi-extension-7c3aed)](https://pi.dev/docs/latest/packages)
[![Pi package](https://img.shields.io/badge/Pi-package-7c3aed)](https://pi.dev/docs/latest/packages)

[English](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/README.md) · [Pi 扩展市场](https://pi.dev/packages/pi-a2ui-tui) · [Pi 包文档](https://pi.dev/docs/latest/packages) · [报告问题](https://github.com/tychenjiajun/pi-a2ui-tui/issues)

## 安装 Pi A2UI 扩展

目前可以从 GitHub 安装：

```bash
pi install git:github.com/tychenjiajun/pi-a2ui-tui
```

首次发布到 npm 后，可使用 `pi install npm:pi-a2ui-tui`。

需要 Node.js **22.19.0+** 和 Pi **1.11.0+**。如需试用本地检出的源码，在项目根目录执行 `pnpm install` 和 `pi -e ./index.ts`（开发使用 pnpm **12.30.1**）。

![pi-a2ui-tui：Pi 终端原生渲染 A2UI 表单和只读卡片](https://raw.githubusercontent.com/tychenjiajun/pi-a2ui-tui/main/assets/preview.png)

## 演示：从聊天提问到可交互的终端表单

**使用前：**Agent 询问名字和杯型，你需要在聊天里输入答案。**使用后：**用键盘填写咖啡订单表单，选择 **Place order** 发送结果；独立的物流状态卡片可更新，不会抢占表单焦点。

![演示动画：纯文本咖啡订单提问、A2UI 表单和只读物流状态](https://raw.githubusercontent.com/tychenjiajun/pi-a2ui-tui/main/assets/demo.gif)

本扩展沿用协议工具名（`present_a2ui`、`update_a2ui`、`list_a2ui_catalogs`、`call_a2ui_renderer`）。若已有另一个 A2UI 扩展注册了同名工具，本扩展会关闭自己的工具并提示，而不是静默覆盖。

## 可选的用户决策技能

包内附带与渲染方式无关的 [a2ui 技能](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/skills/a2ui/SKILL.md)：当 Agent 需要用户输入、选择、澄清或批准后才能继续时，使用异步的 `ask_user` 式交互，即使用户没有明确要求 UI。普通回答、解释和进度报告仍使用文本。技能先发现活动目录，不假定终端组件或宿主 metadata。

呈现 UI 不等于用户回答：Agent 必须等到实际提交的决策后才能执行依赖该答案的工作，默认选中项也不代表同意。不加载技能也能使用工具 schema、关键工具指引和实时目录。

包安装同时导出扩展与技能。仓库内测试二者时使用以下命令（单独 `-e` 只加载扩展代码）：

```bash
pi -e ./index.ts --skill ./skills/a2ui
```

可以直接提出一个需要用户决策的任务，不必特意要求 UI：

```text
修改之前，先让我选择：只修改模型下载源、增加跨平台引擎回退，还是替换现有引擎。
让我补充可选约束；等我实际提交决策后再修改文件。
```

[提问模式](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/skills/a2ui/references/ask-user-patterns.md) 包含下载偏好、实现范围澄清和发布/审阅/取消审批。[ask-user 示例](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/ask-user.json) 是本扩展终端目录的可运行参考，不是通用 A2UI payload。

嵌套布局可优先使用宿主声明支持的 Express；复杂 JSON 参数优先通过可用的 codemode 构造：解析匹配目录的示例，或组合小型、可复用对象。`messages` 必须是消息对象数组，不能是 JSON 字符串。简单的直接调用仍然支持。[参数构造示例](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/skills/a2ui/references/ask-user-patterns.md#constructing-the-reference-payload) 已纳入真实 codemode 集成测试。

## A2UI Express 与 JSON 输入

终端宿主同时支持 wire JSON 与 [A2UI Express](https://a2ui.org/concepts/inference-formats/)，由官方 `@a2ui/agent` SDK 编译。发现结果的 `inputFormats` 声明可用格式；调用 `list_a2ui_catalogs({ includeExpress: true })` 获取目录生成的 Express 签名与指引。默认“必填项在前”的索引仅用于 JSON 发现，**不是** Express 的位置参数约定；推荐按名称传参。

例如在 codemode 中：

```js
text(
  await tools.present_a2ui({
    title: "确认姓名",
    surfaceId: "name-confirm",
    express: `
$/name = ""
root = VStack([
  Input(value=$/name, label="姓名", checks=[?required],
        submit=Event("confirm", {name: $/name})),
  Text("取消", action=Event("cancel"))
])`,
  }),
);
```

通过 `update_a2ui({ surfaceId: "name-confirm", express: '$/name="Ada"' })` 更新数据；重新赋值 `root` 可更新原布局；`express: 'deleteSurface("name-confirm")'` 删除原 surface。渲染或预填值仍不代表用户提交了答案。

- `messages` 与 `express` 必须且只能传一个；Express 是原始源码字符串，不加 `<a2ui>` 标签或 Markdown 围栏。
- Express 创建时必须提供 `surfaceId`，可选 `catalogId` 选择一个已注册目录。更新自动沿用存活 surface 的目录，不允许切换。
- 每次调用只操作一个 surface；工具提供目标与更新上下文，无需写 `surface(...)`。无 surface 的 RPC 仍使用 `call_a2ui_renderer`。
- 源码与编译结果受限：64 KiB UTF-8、源码/JSON 嵌套深度 32、最多 128 条编译消息；字符串与注释不计入源码嵌套深度。
- 编译错误返回 `INVALID_EXPRESS`、`path: "#/express"`，以及 SDK 提供的 `help`、`line`（从 1 起）和 `column`（从 0 起）。编译失败不应用任何部分结果。
- 持久化始终使用标准 wire 消息；`pi-a2ui-tui/core` 的 `decompileExpress` 可将消息反编译为原始 Express。详见[adapter API](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/docs/EXTENDING.md#express-adapter)。

## A2UI 终端组件目录

默认提供 `urn:pi:a2ui:tui:v1`；`list_a2ui_catalogs` 同时列出用户或插件注册的目录。不传 `includeSchemas` 时目录给出每个组件/函数的一行签名（必填项在前、可选项带 `?`）与说明，也就是 A2UI skill 生成器提供给模型的形式，便于廉价发现；需要完整 JSON Schema 时传 `includeSchemas: true`，返回符合 Catalog 结构的文档：完整 JSON Schema、每个组件的 `x-props` 名称索引、`$schema`，以及从 Core SDK 派生并将目录引用到的标准类型定义并入 `$defs`。组件仍使用协议规定的 `common_types.json#/$defs/...` 引用形式，读取时去掉文档名后到 `$defs` 中查找即可，无需联网。内置目录包含：

| 组件                | pi-tui              | 说明                                                                  |
| ------------------- | ------------------- | --------------------------------------------------------------------- |
| `Text`              | `Text`              | 支持 `variant`、主题色 `color`、粗体/斜体/下划线、`maxLines`、padding |
| `Markdown`          | `Markdown`          | 主题化 Markdown                                                       |
| `Box`               | `Box`               | padding、背景主题色、`border`、单个 `child`                           |
| `VStack` / `HStack` | `VStack` / `HStack` | `children`（id 列表或 `{componentId, path}` 模板）、`gap`、`align`    |
| `Spacer`            | `Spacer`            | 空行                                                                  |
| `Input`             | `Input`             | 双向 `value` 绑定、`label`、`placeholder`、`submit`、`@checks`        |
| `SelectList`        | `SelectList`        | `options`、双向 `value`、`select`                                     |
| `SettingsList`      | `SettingsList`      | 每项 `path`、`change`                                                 |
| `Loader`            | `Loader`            | 动画提示（非 TUI 时为静态文本）                                       |
| `Image`             | `Image`             | 仅 `data:` URI 或本地绝对路径；需 Kitty/iTerm2                        |

内置目录刻意不支持：`Button`、`Card`、`Tabs`、`Modal`、`CheckBox`、`Slider`、`DateTimeInput`、`ChoicePicker`、`Icon`、`Video`、`AudioPlayer`、`Divider`。终端没有这些原语，硬凑就是假 UI。JSON 中的未知组件会显示 `⚠ unsupported component: X`，并出现在工具结果的 `warnings` 中，不会使 surface 崩溃；Express 则会在编译时拒绝所选目录未声明的组件。

这是“A2UI 协议 + Pi 终端目录”的客户端，**不是** A2UI Basic Catalog 的实现。`createSurface.catalogId` 可选择任意已注册目录；未注册目录会被拒绝。

## 自定义目录与组件

- **JSON 定义**：通过 `~/.pi/agent/a2ui/config.json` 或可信项目的 `.pi/a2ui/config.json` 加载目录 schema，并映射到已安装的控件实现。项目配置优先，覆盖已有目录须显式声明。
- **新控件实现**：在普通可信 Pi 扩展中，使用 `pi-a2ui-tui/api` 的 `defineTuiCatalog` 和 `createA2uiExtension`。加载该 provider 时不要再同时加载默认扩展，四个 A2UI 工具只保留一个所有者。
- **其它宿主**：`pi-a2ui-tui/tools` 的 `registerA2uiTools(pi, backend)` 可将同样四个工具连接到任意 `A2uiBackend`，不加载终端控件；`pi-a2ui-tui/core` 提供可选的渲染无关 Node 运行时。浏览器或桌面宿主仍需自己的 adapter 与通信桥接。

详见[扩展指南](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/docs/EXTENDING.md)、[JSON 配置示例](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/custom-catalog-config/config.json)、[可运行 Gauge 插件](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/custom-catalog.ts)和[独立 headless 后端](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/headless-backend.ts)。

## 协议一致性（v1.0）

协议层直接使用官方 [`@a2ui/web_core`](https://www.npmjs.com/package/@a2ui/web_core) Core SDK；Express 编译、签名生成与反编译使用官方 [`@a2ui/agent`](https://www.npmjs.com/package/@a2ui/agent) Agent SDK；本扩展只补充传输、surface 生命周期和终端渲染，不重复实现协议：

- **消息信封**：`createSurface`、`updateComponents`、`updateDataModel`、`deleteSurface`、`callRendererFunction`、`agentFunctionResponse` 全部由 SDK 的 v1.0 schema 校验。渐进渲染会缓冲组件直到 `root` 到达，期间显示 `Waiting for the surface root…`。
- **数据绑定**：JSON Pointer、集合作用域内的相对路径、`@index`、`${…}` 插值（`formatString`）、协议类型转换、输入双向写回（自动创建路径），以及 `updateDataModel` 的 upsert 与 `null` 删除语义。
- **渲染器逻辑**：`@checks` 与 `ValidationResult`/`DynamicBoolean` 强制转换；本地函数 action；`allowedCallers` 与 `requiresUserActivation` 边界。目录未实现的函数会以 `callAgentFunction` 路由给 agent，`agentFunctionResponse` 回填绑定。
- **渲染器→agent 消息**：`action`（解析后的 `userMessage`、`context` 与 ISO 8601 时间戳）、`callAgentFunction`、每个 `callRendererFunction` 对应的 `rendererFunctionResponse`，以及 `error`。
- **能力与同步**：`a2uiRendererCapabilities` 由 `getRendererCapabilities` 基于实时目录生成，`a2uiRendererDataModel` 由 `getRendererDataModel` 生成，能力声明的目录 id 不会与实现漂移；目录文档由 `list_a2ui_catalogs` 提供。
- **元数据**：surface 与组件的 `metadata.extensions`、UAX #31 校验，以及 SDK accessor 模式（`metadata`、`setExtension`、`removeExtension`、`onMetadataChanged`）。未识别的扩展键会被接受并忽略。
- **错误**：带 JSON Pointer 的协议错误码：`VALIDATION_FAILED`、`UNALLOWED_PARENT`/`UNALLOWED_CHILD`、`INTEGRITY_ERROR`、`CATALOG_NOT_FOUND`、`EXPRESSION_ERROR`、`EXECUTION_ERROR`、`INVALID_FUNCTION_CALL`。工具结果采用标准错误字段（`code`、`surfaceId`、`path`、`message`），渲染期求值失败出现在工具结果的 `errors` 和卡片中。
- **无障碍**：`@accessibility.hidden` 会移除子树及其焦点停靠点；`label`/`description` 暴露给宿主；`live: polite|assertive` 会播报文本变化；未声明时从可见内容推断标签。

目录兼容性以注册结果为准：不假定实现 A2UI Basic Catalog。

## 键盘操作与焦点

每个 surface 是一张聊天记录内的交互卡片。卡片底部有低对比度、自动换行的操作提示：未聚焦时说明如何聚焦，聚焦后显示当前控件的按键（包括 Input 的 Enter 是否绑定提交）。提示区不占用正文分页行数。

- 卡片不会自动抢占键盘焦点；`Ctrl+Alt+A`（macOS 为 `Ctrl+Option+A`）展开并聚焦最新的、包含可见控件的卡片；若没有这类卡片，则聚焦最新卡片。全屏模式下点击卡片正文也能聚焦该卡片。
- `Tab` / `Shift+Tab` 在交互行之间移动（`Input`、`SelectList`、`SettingsList`，以及带 `action` 的组件）。
- `Enter` 激活焦点 action 行或触发 Input 显式声明的 `submit`；未声明 `submit` 的 Input 按 Enter 不会提交，也不存在隐式的整张 surface 提交。`Esc` 把键盘还给编辑器且不销毁 surface。
- `Ctrl+Q` 折叠卡片并归还焦点；可用 `Ctrl+Alt+A` 再次展开并聚焦卡片。
- 超过 40 行时用 `PgUp`/`PgDn` 翻页。
- `/a2ui-guidance`（可带 `on` 或 `off`）是控制是否显示该提示区与折叠提示的唯一命令；卡片标题、正文和页码位置始终保留。

编辑直接写入 A2UI 数据模型；`@checks`（`required`、`regex`、`length`、`numeric`、`email`）实时求值，首条失败信息显示在字段下方。`action` 会发起一轮 agent 回合，surface 依旧存活。

## 限制

- Surface 的业务生命周期只由 Agent 管理：创建后通过 `update_a2ui` 复用，任务完成、取消或被替代时主动发送 `deleteSurface`。不设 surface 数量上限，也不自动淘汰。
- 用户只负责交互、焦点和折叠；折叠或退出焦点不删除 surface。每回合的 Pi 内部 `a2ui-context` 消息通过 `liveSurfaces`（`surfaceId`、`title`）列出所有存活 surface，供 Agent 管理。
- 每次调用 1–128 条协议消息，单次 ≤ 64 KiB。
- 正文每页最多 40 行。
- `deleteSurface` 记录业务删除并释放资源；切换、fork、树导航和退出会话只清理运行时资源，所有未删除 surface 可从所选分支的快照重建。
- action 使用 5 token / 500 ms 的令牌桶，避免按键重复触发无限回合。

## 持久化

每个 surface 以紧凑的 `createSurface` 快照持久化（已解析组件 + 当前数据模型），每个回合边界都会包含本地编辑。`sendDataModel: true` 额外把模型同步给 Agent 的回合上下文和出站 action metadata；`liveSurfaces` 清单不受此开关影响。没有 JavaScript 堆可恢复，只有数据。`deleteSurface` 会写入墓碑，恢复后仍保持删除。

## codemode 与手动测试

直接调用 `present_a2ui` 时，卡片显示在工具结果行中；通过 codemode 的 `tools.present_a2ui(args)` 调用时，使用持久化的 UI-only session entry 挂载同一交互卡片，不向 LLM 注入消息，也不额外触发回合。更新、删除、焦点和恢复行为一致。

在本仓库目录执行 `pnpm install`，然后运行 `pi -e ./index.ts`（交互终端；避免重复加载）。以 `-e` 测试时，修改代码后重启 Pi。可以输入：

```text
先调用 list_a2ui_catalogs，再通过 codemode 读取并 JSON.parse
examples/coffee-order.json，把整个对象传给 tools.present_a2ui。
请实际渲染 UI，不要只输出 Markdown 或 JSON。这只是演示，不要真的下单。
收到 name-submitted、size-changed、extras-changed 时确认收到并保持 surface 存活；
收到 confirm 时总结选择并发送 deleteSurface，收到 cancel 时发送 deleteSurface。
```

按 `Ctrl+Option+A`（macOS）聚焦，输入姓名后 Enter，示例的 `Input.submit` 会发出 `name-submitted`。Tab 切换控件，Esc 返回聊天，Ctrl+Q 只折叠、不删除。重新测试时请开新会话，或先删除旧的 `coffee-order` surface。

## 非 TUI 模式

`print`、`json`、`rpc` 模式没有卡片，surface 只渲染为纯文本。目录发现与创建/更新结果返回 `renderer: "text", interactive: false`，回合上下文通过 Pi 专有 `a2uiHost` 提供相同信息。这些模式没有 UI action 输入通道，提问应改用文本并等待明确回答。交互式浏览器/RPC 前端需要独立渲染器与 action 桥接，本包不会自动启动服务。

## 远程与不可信内容

`Image` 只接受 `data:` URI 和不超过 5 MB 的本地绝对路径图片，不抓取远程 URL、也不读取更大的文件（显示为 `[image: alt]`）。`openUrl` 不打开任何东西，只把 URL 作为通知显示。所有文本渲染前都会清除 ANSI、双向及其他控制字符。surface 是纯 JSON，不执行任何脚本。

## 常见问题

### Pi 能不依赖浏览器渲染 A2UI 吗？

可以。扩展通过 `pi-tui` 原生渲染，不启动 Chromium，也不执行 Agent 提供的 JavaScript。输入支持 A2UI v1.0 wire JSON 和 A2UI Express。

### Pi 的 A2UI 卡片可以只展示、没有操作吗？

可以。[物流状态示例](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/examples/shipping-status.json) 通过数据绑定展示和更新物流信息，不需要按钮或操作。卡片保持可见，但不会抢占交互表单的焦点。

### 在 Pi 里怎样用键盘聚焦 A2UI 表单？

按 **Ctrl+Alt+A**（macOS 为 **Ctrl+Option+A**）聚焦最新且包含可见控件的卡片，使用 **Tab** 和 **Shift+Tab** 在控件间移动。按 **Esc** 返回输入框。没有控件时，快捷键会打开最新卡片，供阅读和翻页。

### 能直接运行网页端 Basic Catalog 的示例吗？

不一定。A2UI 定义消息格式，各个渲染器实现自己的组件目录。请使用本扩展的终端目录或可信自定义目录，移植示例时应替换不支持的网页控件。

### Pi A2UI 扩展支持 print、JSON 或 RPC 模式吗？

这些模式返回纯文本渲染结果，不接收用户操作。交互表单和审批需要 Pi TUI 模式，或者额外的渲染器与操作桥接。

## 开发

```bash
pnpm install
pnpm test        # tsx + node:test
pnpm typecheck
pnpm lint
```

更多：[docs/A2UI-TUI-ARCHITECTURE.md](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/docs/A2UI-TUI-ARCHITECTURE.md)、[examples](https://github.com/tychenjiajun/pi-a2ui-tui/tree/main/examples)、[skills/a2ui](https://github.com/tychenjiajun/pi-a2ui-tui/tree/main/skills/a2ui)。

## 许可

MIT。A2UI 协议依赖见 [NOTICE](https://github.com/tychenjiajun/pi-a2ui-tui/blob/main/NOTICE)。
