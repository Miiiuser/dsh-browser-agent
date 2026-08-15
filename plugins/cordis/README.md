# dsh-browser-agent Cordis 插件

给 DeepSeek Harness 会话注册一组 `browser_*` 模型工具，让 agent 原生拥有浏览器自动化 + 视觉识别能力。

提供**两种形态**：

| 形态 | 文件 | 生命周期 | 适用 |
|---|---|---|---|
| 正式 npm 包 | `index.js` + `package.json` | 挂载 preset 的会话常驻 | 跨会话 / 团队 |
| 动态插件源码 | `host.js` | 会话级、进程内 | 临时试用、单会话 |

## 方式一：正式包 + agent preset（常驻，推荐）

这是"工具常驻"的落地方式，已实测打通。

### 1. 把插件包放进 DSH 的 profile node_modules

DSH 的 loader 从 `${DSH_HOME}/profiles/<profile>/` 解析 preset 里的包名，向上找到
`${DSH_HOME}/profiles/node_modules/`（pnpm hoisted）。所以把本包**物理复制**进去：

```powershell
$dest = "$env:DSH_HOME\profiles\node_modules\dsh-browser-agent-cordis"
New-Item -ItemType Directory -Path $dest -Force
Copy-Item package.json $dest
Copy-Item index.js $dest
```

> ⚠️ 必须**物理复制**，不能用 junction/软链接——否则 Node 解析到真实路径后，
> peer 依赖（`@deepseek-ai/dsh-tools` 等）会找不到。

### 2. 复制一个 preset 并加插件行

用 `agentPresets` 服务（`editing-cordis-compositions` 技能）复制 standard：

```
agentPresets.copy('standard', 'browser-agent')
```

然后在 `${DSH_HOME}/.agent-presets/browser-agent/agent.cordis.yml` 末尾加：

```yaml
- id: tool-browser-agent
  name: 'dsh-browser-agent-cordis'
  config:
    cliPath: 'C:/Users/<you>/dsh-browser-agent/cli.mjs'
```

### 3. 挂载验证

```
agentPresets.standingKeyFor('browser-agent')   # 返回正常即挂载成功
```

之后用 `browser-agent` preset 开会话，就自带 10 个 `browser_*` 工具。

## 方式二：动态插件（单会话，临时）

1. 加载技能 `cordis-plugin-development`。
2. 把 `host.js` 里 `const CLI_PATH` 到 `return {...}` 的函数体填进 `cordis_define` 的 `code.host`。
3. `cordis_run` 激活。

## 前置条件

- 桥必须先启动：`node cli.mjs start`（沙箱里若报 `spawn EPERM`，用提权或 attach 模式 `BA_CDP_URL`）。
- 机器上要有 `node`（PATH 内）。
- 视觉（`browser_see` / `browser_vision`）需要 `GLM_API_KEY`：优先读环境变量，否则读项目根目录的 `.glm-key` 文件。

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

## 踩坑记录（实现时遇到过）

1. shell 调用必须传 `sandboxPolicy`（用 `ctx.get("sandboxPolicy").resolve({session})` 按会话解析），否则 workspace-write 后端可能报"temp root 必须在 workspace 外"。
2. shell 结果的 `stdout`/`stderr` 是 `CollectedOutput` 对象（`{text, truncated, spillPath}`），要读 `.text`，不能 `String()`。
3. 插件包要**物理复制**进 profile 的 hoisted node_modules，不能 junction（见上）。

## 注意

- 正式插件通过 `ctx.tools.register` 注册工具，作用域绑定，插件卸载时自动清理（无需手动 `ctx.effect`）。
- 动态插件是会话级、进程内的，换会话/重启需重定义；常驻请用方式一。
