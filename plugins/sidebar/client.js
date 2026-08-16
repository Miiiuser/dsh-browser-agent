// plugins/sidebar/client.js — 右侧浏览器侧边栏插件的 Client 源码。
// 作为 cordis_define 的 code.client 填入。
//
// 功能：
//   - 顶部「浏览器」按钮呼出/收起右侧 details 列
//   - details 列内是 iframe 原生浏览器（零延迟），加载受控浏览器的当前 URL
//   - URL 输入框：用户可自行输入网址，回车导航（iframe + 受控浏览器一起跳）
//   - 「跟随」按钮切换：跟随 agent 导航 vs 手动模式
//   - 「⟳」重新加载
//
// 已知不足（待优化）：
//   - iframe 是独立会话，登录态与受控浏览器不共享
//   - 跨域站点若禁止 iframe 嵌入（X-Frame-Options）会白屏
//   - 桌面版网站在窄侧栏需横向滚动（建议用移动版网址，如 m.4399.com）

const store = { open: false, subs: [] }
store.subscribe = function (fn) { store.subs.push(fn); return function () { store.subs = store.subs.filter(function (x) { return x !== fn }) } }
store.setOpen = function (v) { if (store.open !== v) { store.open = v; store.notify() } }
store.notify = function () { for (const fn of store.subs) fn() }

function PreviewPanel(props) {
  const [url, setUrl] = React.useState('')
  const [input, setInput] = React.useState('')
  const [editing, setEditing] = React.useState(false)
  const [manual, setManual] = React.useState(false)
  const [frameKey, setFrameKey] = React.useState(0)

  React.useEffect(function () {
    let stopped = false
    async function tick() {
      if (stopped) return
      try {
        const u = await props.host.call('preview_url')
        if (u && typeof u === 'string' && !manual && !editing) {
          setUrl(function (p) { return p === u ? p : u })
          setInput(u)
        }
      } catch (e) {}
    }
    tick()
    const dispose = props.timer.interval(tick, 2000)
    return function () { stopped = true; dispose() }
  }, [manual, editing])

  function go() {
    let t = String(input || '').trim()
    if (!t) return
    if (!/^https?:\/\//i.test(t)) t = 'https://' + t
    setUrl(t)
    setManual(true)
    setEditing(false)
    props.host.call('preview_open', { url: t }).catch(function () {})
  }

  return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', height: '100%', background: '#1e1e2e', color: '#cdd6f4', minWidth: 0 } },
    React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', background: '#181825', borderBottom: '1px solid #333', flexShrink: 0 } },
      React.createElement('span', { style: { fontWeight: 600, fontSize: 13 } }, '浏览器'),
      React.createElement('input', {
        value: input,
        onChange: function (e) { setInput(e.target.value) },
        onFocus: function () { setEditing(true) },
        onBlur: function () { setEditing(false); setInput(url) },
        onKeyDown: function (e) { if (e.key === 'Enter') go() },
        placeholder: '输入网址，回车前往',
        style: { flex: 1, minWidth: 0, background: '#0f0f17', color: '#cdd6f4', border: '1px solid #333', borderRadius: 4, padding: '5px 8px', fontSize: 12, outline: 'none' }
      }),
      React.createElement('button', { onClick: go, title: '前往（同时同步到受控浏览器）', style: { background: '#313244', color: '#cdd6f4', border: 'none', borderRadius: 4, padding: '5px 10px', cursor: 'pointer', fontSize: 12 } }, '前往'),
      React.createElement('button', { onClick: function () { setFrameKey(function (k) { return k + 1 }) }, title: '重新加载', style: { background: 'none', border: 'none', color: '#cdd6f4', cursor: 'pointer', fontSize: 14 } }, '⟳'),
      React.createElement('button', { onClick: function () { setManual(false) }, title: '跟随受控浏览器导航', style: { background: manual ? '#313244' : '#45475a', border: 'none', borderRadius: 4, padding: '5px 8px', cursor: 'pointer', fontSize: 12, color: '#cdd6f4' } }, '跟随')
    ),
    url
      ? React.createElement('iframe', { key: frameKey, src: url, style: { flex: 1, width: '100%', border: 'none', background: '#fff' } })
      : React.createElement('div', { style: { padding: 20, color: '#888', fontSize: 12 } }, '输入网址或让 agent 打开页面')
  )
}

return {
  inject: ['timer', 'layout'],
  apply(ctx) {
    const slots = ctx.get('slots')
    if (slots === undefined) return
    slots.inject('details', function () {
      return slots.register({ name: 'details' }, function () { return React.createElement(PreviewPanel, { host: host, timer: ctx.timer }) })
    })
    slots.inject('conversation.session.header.actions', function () {
      return slots.register({ name: 'conversation.session.header.actions', id: 'browser-preview-toggle', label: '浏览器' }, function () {
        const [open, setOpen] = React.useState(store.open)
        React.useEffect(function () { return store.subscribe(function () { setOpen(store.open) }) }, [])
        return React.createElement('button', {
          onClick: function () { if (store.open) { ctx.layout.closeDetails() } else { ctx.layout.openDetails() }; store.setOpen(!store.open) },
          title: '呼出/收起浏览器'
        }, open ? '收起浏览器' : '浏览器')
      })
    })
  }
}
