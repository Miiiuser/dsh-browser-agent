// plugins/cordis/host.js — dsh-browser-agent 的 Cordis Host 插件源码。
//
// 用法：把 `const CLI_PATH` 到 `return {...}` 之间的函数体，作为 cordis_define 的
// code.host 填入。
//
// 注意：
//   1. 把 CLI_PATH 改成你机器上 cli.mjs 的绝对路径（正斜杠）。
//   2. 桥必须先启动：node cli.mjs start（沙箱里若报 spawn EPERM，用提权启动
//      或 attach 模式 BA_CDP_URL）。
//   3. 视觉（browser_see / browser_vision）需要 GLM_API_KEY：优先读环境变量，
//      否则读项目根目录的 .glm-key 文件（见主 README）。
//   4. 两个关键点（踩过坑）：
//      - shell 调用必须传 sandboxPolicy（用 ctx.get("sandboxPolicy").resolve 按
//        会话解析），否则 workspace-write 后端可能报"temp root 必须在 workspace 外"。
//      - shell 结果的 stdout/stderr 是 CollectedOutput 对象，要读 .text 字段。

const CLI_PATH = 'C:/Users/33771/Desktop/dsh-browser-agent/cli.mjs'

function quoteArg(s) {
  const t = String(s)
  return '"' + t.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
}

function readOut(out) {
  if (out === undefined || out === null) return ''
  if (typeof out === 'string') return out
  let t = out.text || ''
  if (out.truncated) t += '\n[truncated' + (out.spillPath ? ', full: ' + out.spillPath : '') + ']'
  return t
}

return {
  inject: ['shell', 'tools'],
  apply(ctx) {
    const sandboxPolicy = ctx.get('sandboxPolicy')

    async function runCli(op, args, exec) {
      const parts = ['node', quoteArg(CLI_PATH), op]
      for (const a of args) parts.push(quoteArg(a))
      const command = parts.join(' ')
      const policy = sandboxPolicy ? sandboxPolicy.resolve(exec && exec.agent ? { session: exec.agent.session } : {}) : undefined
      const spec = ctx.shell.resolve({
        command: command,
        timeoutMs: 60000,
        ...(policy ? { sandboxPolicy: policy } : {}),
        ...(exec && exec.signal ? { signal: exec.signal } : {})
      })
      const result = await ctx.shell.run(spec)
      if (result.aborted) throw new Error('browser CLI call aborted')
      const code = result.exitCode
      if (code !== 0) {
        const err = readOut(result.stderr).trim()
        throw new Error('browser CLI exited ' + code + (err ? ': ' + err : ''))
      }
      const text = readOut(result.stdout).trim()
      if (!text) return null
      try { return JSON.parse(text) } catch (e) { return text }
    }

    function tool(name, description, parameters, execute) {
      return harness.defineTool({
        name: name,
        description: description,
        parameters: parameters,
        output: {
          schema: { type: 'json' },
          render: function (_a, v) { return [{ type: 'text', text: JSON.stringify(v, null, 2) }] }
        },
        execute: execute
      })
    }

    const defs = [
      tool('browser_status', '检查受控浏览器桥是否运行，返回当前页面 URL 与标题。', {}, function (a, exec) { return runCli('ping', [], exec) }),
      tool('browser_open', '在受控浏览器中打开一个 URL。', { url: { type: 'string', required: true, description: '要打开的 URL' } }, function (a, exec) { return runCli('open', [a.url], exec) }),
      tool('browser_snapshot', '列出当前页面的可交互元素（ref 编号、标签、类型、id、placeholder、文本），供 browser_click / browser_type 使用。', {}, function (a, exec) { return runCli('snapshot', [], exec) }),
      tool('browser_text', '返回当前页面的可见文本。', {}, function (a, exec) { return runCli('text', [], exec) }),
      tool('browser_screenshot', '把当前页面截图保存为 PNG 文件。', { path: { type: 'string', required: true, description: '保存 PNG 的绝对路径' } }, function (a, exec) { return runCli('screenshot', [a.path], exec) }),
      tool('browser_click', '按 ref 编号（来自 browser_snapshot）或可见文本点击一个元素。', { ref: { type: 'string', required: true, description: '元素 ref 编号或可见文本' } }, function (a, exec) { return runCli('click', [a.ref], exec) }),
      tool('browser_type', '点击一个元素并输入文本。', { ref: { type: 'string', required: true, description: '元素 ref 编号或可见文本' }, text: { type: 'string', required: true, description: '要输入的文本' } }, function (a, exec) { return runCli('type', [a.ref, a.text], exec) }),
      tool('browser_eval', '在页面中执行一段 JavaScript 并返回其结果（JSON）。', { js: { type: 'string', required: true, description: 'JavaScript 表达式' } }, function (a, exec) { return runCli('eval', [a.js], exec) }),
      tool('browser_see', '对当前页面截图并用视觉模型（默认 GLM）描述。当你需要真正"看"页面布局、图片、验证码或视觉状态时使用。', { prompt: { type: 'string', required: true, description: '要观察/描述的内容' } }, function (a, exec) { return runCli('see', [a.prompt], exec) }),
      tool('browser_vision', '用视觉模型描述一张本地图片。', { image: { type: 'string', required: true, description: '图片文件路径' }, prompt: { type: 'string', required: true, description: '要描述的内容' } }, function (a, exec) { return runCli('vision', [a.image, a.prompt], exec) })
    ]

    for (const d of defs) {
      ctx.effect(function () { return harness.registerTool(ctx, d) })
    }
  }
}
