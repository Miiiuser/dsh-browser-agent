// plugins/sidebar/host.js — 右侧浏览器侧边栏插件的 Host 源码。
// 作为 cordis_define 的 code.host 填入。
//
// 职责：通过 shell 服务调用 dsh-browser-agent CLI，向 Client 提供：
//   preview_url   → 受控浏览器当前 URL
//   preview_open  → 让受控浏览器打开 URL（用户输入网址时同步导航）
//
// 注意：
//   - CLI_PATH 改成 cli.mjs 的绝对路径
//   - 沙箱策略用 workspace-write + 显式 workspace（danger-full-access 会导致 pwsh CLR 崩溃）
//   - stdoutMaxBytes 要足够大，否则大截图/长输出会被 64KB 默认上限截断

const CLI_PATH = 'C:/Users/33771/Desktop/dsh-browser-agent/cli.mjs'
const WORKSPACE_ROOT = 'C:/Users/33771/Desktop'

function quoteArg(s) {
  const t = String(s)
  return '"' + t.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'
}

function readOut(out) {
  if (out === undefined || out === null) return ''
  if (typeof out === 'string') return out
  let t = out.text || ''
  if (out.truncated) t += '\n[truncated]'
  return t
}

return {
  inject: ['shell'],
  apply(ctx) {
    async function runCli(op, args) {
      const parts = ['node', quoteArg(CLI_PATH), op]
      for (const a of args) parts.push(quoteArg(a))
      const command = parts.join(' ')
      const policy = { mode: 'workspace-write', workspaceRoot: WORKSPACE_ROOT }
      const spec = ctx.shell.resolve({ command: command, timeoutMs: 30000, stdoutMaxBytes: 2000000, sandboxPolicy: policy })
      const result = await ctx.shell.run(spec)
      if (result.aborted) throw new Error('preview aborted')
      if (result.exitCode !== 0) throw new Error('preview CLI exit ' + result.exitCode + ': ' + readOut(result.stderr).trim())
      const text = readOut(result.stdout).trim()
      if (!text) return null
      try { return JSON.parse(text) } catch (e) { return text }
    }

    harness.handle('preview_url', function () { return runCli('url', []) })
    harness.handle('preview_open', function (a) { return runCli('open', [String(a.url)]) })
  }
}
