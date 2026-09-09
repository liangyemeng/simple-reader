// 通过 Chrome DevTools Protocol 驱动真实应用窗口做 UI 冒烟：
//   1) 断言书架页出现书籍卡片（封面已加载）
//   2) 点击卡片进入阅读器
//   3) 等待 epub.js 分页渲染完成（无错误、有翻页结果、进度显示）
//   4) 触发“下一页”，校验阅读位置变化（证明 epub.js 真正工作）
// 用法：node scripts/cdp-check.mjs [remote-debugging-port=9222]
const PORT = process.argv[2] ?? '9222'
const BASE = `http://127.0.0.1:${PORT}`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getPageWs() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${BASE}/json`)
      const list = await res.json()
      const page = list.find((t) => t.type === 'page' && !t.url.startsWith('devtools'))
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl
    } catch {
      /* app 尚未就绪 */
    }
    await sleep(500)
  }
  throw new Error('未找到可调试的页面（应用未启动？）')
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    ws.onopen = () => resolve(ws)
    ws.onerror = (e) => reject(new Error('WS 连接失败'))
  })
}

let msgId = 0
const pending = new Map()
const consoleLogs = []

function setup(ws) {
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      const type = msg.params.type
      const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')
      consoleLogs.push(`[console.${type}] ${text}`)
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails
      consoleLogs.push(`[exception] ${d?.exception?.description ?? d?.text ?? '?'}`)
    }
  }
}

function call(ws, method, params = {}) {
  return new Promise((resolve) => {
    const id = ++msgId
    pending.set(id, resolve)
    ws.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(ws, expression) {
  const r = await call(ws, 'Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  })
  if (r.result?.exceptionDetails) {
    throw new Error(`页面执行出错：${r.result.exceptionDetails.text} ${r.result.exceptionDetails.exception?.description ?? ''}`)
  }
  return r.result?.result?.value
}

function assert(cond, msg) {
  if (!cond) throw new Error(`断言失败：${msg}`)
  console.log(`  ✓ ${msg}`)
}

const ws = await connect(await getPageWs())
setup(ws)
await call(ws, 'Runtime.enable')

console.log('[cdp] 书架状态检查…')
const shelf = await evaluate(
  ws,
  `(() => {
     const card = document.querySelector('.book-card')
     const img = document.querySelector('.book-cover img')
     const title = document.querySelector('.book-card-title')?.textContent ?? ''
     return { hasCard: !!card, hasCoverImg: !!img, title }
   })()`
)
assert(shelf.hasCard, '书架上有书卡片')
assert(shelf.hasCoverImg, '封面 <img> 已渲染')
assert(shelf.title.includes('时间之河'), `书名=「${shelf.title}」`)

console.log('[cdp] 点击卡片进入阅读器…')
await evaluate(
  ws,
  `(document.querySelector('.book-card')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`
)
await sleep(4500) // 等 epub.js 打开 + 分页

const reader = await evaluate(
  ws,
  `(() => {
     const root = document.querySelector('.reader')
     const err = document.querySelector('.reader-error')
     const loading = document.querySelector('.reader-loading')
     const chapterEl = document.querySelector('.reader-title-main')
     const progEl = document.querySelector('.reader-progress-text')
     const iframes = document.querySelectorAll('.reader-host iframe')
     const pctText = (progEl?.textContent ?? '').trim()
     return {
       hasReader: !!root,
       hasError: !!err,
       stillLoading: !!loading,
       chapter: chapterEl?.textContent ?? '',
       pct: pctText,
       iframeCount: iframes.length
     }
   })()`
)
assert(reader.hasReader, '已进入阅读器')
assert(!reader.stillLoading, '打开完成（无 loading）')
assert(!reader.hasError, '无打开错误')
assert(reader.iframeCount >= 1, `epub.js iframe 已创建(${reader.iframeCount})`)
console.log(`  · 当前章节=「${reader.chapter}」 进度=${reader.pct || '(计算中)'}`)

// epub.js 内部定位（同源 iframe 用 contentDocument 查询正文）
const bodyText = await evaluate(
  ws,
  `(() => {
     const f = document.querySelector('.reader-host iframe')
     try {
       const doc = f.contentDocument || f.contentWindow.document
       const p = doc.querySelector('p')
       return p ? p.textContent.slice(0, 30) : '(无正文)'
     } catch (e) { return 'ERROR:' + e.message }
   })()`
)
console.log(`  · 正文首段=「${String(bodyText).slice(0, 34)}…」`)

console.log('[cdp] 模拟真实翻页：焦点置于 epub iframe 内，按 →（原生输入）…')
const before = await evaluate(
  ws,
  `(() => document.querySelector('.reader-title-main')?.textContent ?? '')()`
)
const pctBefore = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
// 1) 焦点移入 epub 正文 iframe（复现真实使用：外层 keydown 本会失效）
await evaluate(
  ws,
  `(() => { const f = document.querySelector('.reader-host iframe'); if (f) f.contentWindow.focus(); return !!f })()`
)
// 2) 原生键盘事件：经 CDP Input 走浏览器输入管线 → 触发主进程 before-input-event 拦截转发
await call(ws, 'Input.dispatchKeyEvent', {
  type: 'rawKeyDown',
  key: 'ArrowRight',
  code: 'ArrowRight',
  windowsVirtualKeyCode: 39,
  nativeVirtualKeyCode: 39
})
await call(ws, 'Input.dispatchKeyEvent', {
  type: 'keyUp',
  key: 'ArrowRight',
  code: 'ArrowRight',
  windowsVirtualKeyCode: 39,
  nativeVirtualKeyCode: 39
})
await sleep(1500)
const after = await evaluate(
  ws,
  `(() => document.querySelector('.reader-title-main')?.textContent ?? '')()`
)
const pctAfter = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
console.log(`  · 翻页前=「${before}」(${pctBefore}) 翻页后=「${after}」(${pctAfter})`)
assert(pctAfter !== pctBefore || after !== before, '焦点在 iframe 内按 → 仍能翻页（主进程拦截转发）')

console.log('[cdp] 测试点按右侧热区翻页（点击落在 epub 正文上方）…')
const pctD2 = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
const stageRect = await evaluate(
  ws,
  `(() => {
     const s = document.querySelector('.reader-host')
     if (!s) return null
     const r = s.getBoundingClientRect()
     return { left: r.left, top: r.top, width: r.width, height: r.height }
   })()`
)
const clickX = stageRect.left + stageRect.width * 0.85
const clickY = stageRect.top + stageRect.height * 0.5
await call(ws, 'Input.dispatchMouseEvent', {
  type: 'mousePressed',
  x: clickX,
  y: clickY,
  button: 'left',
  clickCount: 1
})
await call(ws, 'Input.dispatchMouseEvent', {
  type: 'mouseReleased',
  x: clickX,
  y: clickY,
  button: 'left',
  clickCount: 1
})
await sleep(1500)
const pctD3 = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
console.log(`  · 点按前=${pctD2} 点按后=${pctD3}`)
assert(pctD3 !== pctD2, '点击右侧热区（正文上方）可翻页')

await sleep(1200) // 等进度节流写盘
console.log('[cdp] 返回书架…')
await evaluate(
  ws,
  `(() => document.querySelector('.reader-topbar .icon-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true })))()`
)
await sleep(800)

const shelf2 = await evaluate(
  ws,
  `(() => {
     const card = document.querySelector('.book-card')
     return { hasCard: !!card, chip: document.querySelector('.book-progress-chip')?.textContent ?? '' }
   })()`
)
assert(shelf2.hasCard, '已返回书架')
console.log(`  · 卡片角标=「${shelf2.chip}」（进度续读标记）`)

const fatal = consoleLogs.filter((l) => l.startsWith('[exception]') || l.includes('[console.error]'))
if (fatal.length > 0) {
  console.log('[cdp] 页面报错：')
  fatal.slice(0, 10).forEach((l) => console.log('  ' + l))
  process.exitCode = 1
} else {
  console.log('[cdp] UI 冒烟全部通过 ✅')
}
ws.close()
