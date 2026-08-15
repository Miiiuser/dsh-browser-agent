# dsh-browser-agent Cordis 插件

给 DeepSeek Harness 会话注册一组 `browser_*` 模型工具，让 agent 原生拥有浏览器自动化 + 视觉识别能力。

## 文件

- `host.js` —— 插件 Host 源码（纯 JavaScript 函数体，无 import/require）。

## 安装（在 DSH 会话里）

1. 加载技能：`cordis-plugin-development`。
2. 修改 `host.js` 顶部的 `CLI_PATH` 为 `cli.mjs` 的绝对路径（正斜杠）。
3. 用 `cordis_define` 新建插件，`kind: "new"`、`idPrefix` 随意（3–6 个小写字母），把 `host.js` 从 `const CLI_PATH` 到 `return {...}` 的函数体填进 `code.host`。
4. 用返回的 `pluginId` / `packageId` 调 `cordis_run`（`mode: "run"`）。
5. 确认 `Tool.listTools` 里出现 `browser_status` 等 10 个工具。

## 前置条件

- 桥必须先启动：`node cli.mjs start`（或 `scripts/start.ps1`）。
- 沙箱里启动桥若报 `spawn EPERM`，用提权（`sandbox_permissions: "danger-full-access"`）启动，或用 attach 模式（自己 `--remote-debugging-port` 起浏览器 + `BA_CDP_URL`）。
- 机器上要有 `node`（PATH 内）。
- 视觉（`browser_see` / `browser_vision`）需要 `GLM_API_KEY`，或在进程环境里注入：
  ```powershell
  $env:GLM_API_KEY = [Environment]::GetEnvironmentVariable('GLM_API_KEY','User')
  ```

## 工具清单

| 工具 | 参数 | 说明 |
|---|---|---|
| `browser_status` | — | 桥是否运行、当前 URL/标题 |
| `browser_open` | `url` | 打开 URL |
| `browser_snapshot` | — | 元素清单（ref） |
| `browser_text` | — | 页面文本 |
| `browser_screenshot` | `path` | 截图存 PNG |
| `browser_click` | `ref` | 点击 |
| `browser_type` | `ref`, `text` | 输入 |
| `browser_eval` | `js` | 页面执行 JS |
| `browser_see` | `prompt` | 截图 + 视觉描述 |
| `browser_vision` | `image`, `prompt` | 描述本地图片 |

## 原理

插件工具通过 `shell` 服务执行 `node cli.mjs <op> ...`，后者把请求经本地 HTTP 发到常驻桥（`bridge.mjs`），视觉走 `vlm.mjs`（Node TLS，绕开 PowerShell 的 Schannel 问题）。

## 注意

- 动态插件是**会话级、进程内**的：换会话 / 重启进程后需重新定义并运行。要"对所有会话常驻"，需把它做成 host 组合插件（`editing-cordis-compositions`）。
- 工具的副作用（注册）都挂在 `ctx.effect` 上，插件 stop/update/undefine 时自动移除。
