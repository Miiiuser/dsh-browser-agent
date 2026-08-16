# dsh-browser-agent 侧边栏插件

给 DSH 界面加一个**右侧呼出的浏览器侧边栏**：iframe 原生浏览器（零延迟）+ 可见镜像窗口 + 自动化联动。

## 文件

- `host.js` —— Host 源码（preview_url / preview_open 两个 handler）
- `client.js` —— Client 源码（details 列 iframe 侧栏 + URL 输入框 + 触发按钮）

## 安装（DSH 会话内，动态插件方式）

1. 加载 `cordis-plugin-development` 技能
2. 把 `host.js` 函数体填进 `cordis_define` 的 `code.host`，`client.js` 填进 `code.client`
3. `cordis_run` 激活（Client 需审批一次）
4. 先启动桥：`node cli.mjs start`（沙箱内若报 `spawn EPERM`，用提权启动，或用 attach 模式 `BA_CDP_URL`）

## 功能

- 顶部「浏览器」按钮 → 呼出/收起右侧 details 列（真实占用布局，不覆盖聊天窗口）
- 侧栏内是 **iframe 原生浏览器**，加载受控浏览器的当前 URL，浏览/点击**零延迟**
- **URL 输入框**：自行输入网址回车导航（iframe + 受控浏览器一起跳，agent 可接着操作）
- **跟随 / 手动** 切换：跟随 agent 导航，或锁定手动浏览
- **⟳** 重新加载

## 与受控浏览器的关系

```
DSH 界面（右侧侧栏 iframe） ──零延迟显示──▶ 目标网站（独立会话）
        ▲ URL 同步（跟随模式）                    ▲
        │                                        │
受控浏览器（bridge.mjs，可见窗口）◀──agent 自动化操作（browser_* 工具）
```

- 侧栏 iframe 是"你自己的浏览器内嵌窗口"，**登录态用的是你浏览器的 cookie**
- 受控浏览器（bridge）是独立 profile，agent 的 `browser_*` 工具操作它
- 两者通过 URL 同步（agent 导航 → 侧栏跟随；用户输入网址 → 受控浏览器同步跳）

## 已知不足（待优化）

1. **UI 优化**：按钮/输入框样式、侧栏宽度自适应、iframe 内页面缩放等还比较朴素
2. **登录态不共享**：iframe 与受控浏览器是两个会话，登录需分别做
3. **跨域限制**：部分网站禁止 iframe 嵌入（`X-Frame-Options`）会白屏；4399 等大多数网站没问题
4. **桌面网站窄侧栏显示不全**：桌面版网站固定宽，窄侧栏需横向滚动；建议用移动版网址（如 `m.4399.com`）
5. **多标签页**：点击新开标签时桥会自动跟随最新页（已支持），但侧栏没有标签页管理 UI

## 原理

- 侧栏 iframe 用 `ctx.layout.openDetails()/closeDetails()` 控制右侧列开合（真实布局）
- Host 通过 shell 服务跑 `node cli.mjs url/open`，走 workspace-write 沙箱 + 显式 workspace 路径
- 沙箱要点：`danger-full-access` 会导致 pwsh 崩溃（CLR 0xC0000005），必须用 workspace-write；`stdoutMaxBytes` 要 ≥ 2MB 避免大输出被 64KB 默认上限截断
