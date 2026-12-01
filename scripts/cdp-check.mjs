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

/** 轮询等待页面满足条件（比固定 sleep 稳，避免机器快慢导致偶发失败） */
async function waitUntil(expr, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (await evaluate(ws, `(() => { try { return !!(${expr}) } catch { return false } })()`)) {
        return true
      }
    } catch {
      /* 页面正在重载，稍后重试 */
    }
    await sleep(250)
  }
  return false
}

const ws = await connect(await getPageWs())
setup(ws)
await call(ws, 'Runtime.enable')

// 先重载一次，保证从「书架」这一确定状态开始（脚本可重复运行）
await call(ws, 'Page.enable')
await call(ws, 'Page.reload', { ignoreCache: false })
await sleep(2500)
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
// 不校验具体书名：脚本自己会改名，要能反复运行
assert(shelf.title.trim().length > 0, `书名=「${shelf.title}」`)

// 把阅读进度清回书首：否则脚本重复运行时可能停在书末，翻页断言会假失败
console.log('[cdp] 重置阅读进度（保证脚本可重复运行）…')
const firstBookId = await evaluate(ws, `window.api.listBooks().then((b) => b[0]?.id ?? null)`)
if (firstBookId) {
  await evaluate(
    ws,
    `window.api.saveProgress(${JSON.stringify(firstBookId)}, { cfi: '', percentage: 0, updatedAt: Date.now() })`
  )
  await call(ws, 'Page.reload', { ignoreCache: false })
  await waitUntil(`!!document.querySelector('.book-card')`, 15000)
  await call(ws, 'Runtime.enable')
  console.log('  ✓ 进度已清零')
}

console.log('[cdp] 点击卡片进入阅读器…')
await evaluate(
  ws,
  `(document.querySelector('.book-card')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`
)
await waitUntil(
  `document.querySelector('.reader') && !document.querySelector('.reader-loading')`,
  20000
)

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

// 笔记面板操作助手（断言一律用「相对条数」，脚本可重复运行）
const clickNotesSeg = async (text) => {
  await evaluate(
    ws,
    `(() => {
       const b = [...document.querySelectorAll('.notes-seg-btn')]
         .find((x) => x.textContent.includes(${JSON.stringify(text)}))
       b?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
       return !!b
     })()`
  )
  await sleep(400)
}
const openNotesPanel = async () => {
  await evaluate(
    ws,
    `(() => {
       const b = [...document.querySelectorAll('.reader-top-actions .icon-btn')]
         .find((x) => x.textContent.includes('✎'))
       b?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
     })()`
  )
  await sleep(500)
}
const closeNotesPanel = async () => {
  await evaluate(
    ws,
    `(() => {
       document.querySelector('.notes-panel .panel-header .icon-btn')
         ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
     })()`
  )
  await sleep(400)
}
const notesPanelInfo = () =>
  evaluate(
    ws,
    `(() => {
       const p = document.querySelector('.notes-panel')
       return {
         open: !!p,
         segs: p ? p.querySelectorAll('.notes-seg-btn').length : 0,
         items: p ? p.querySelectorAll('.note-item').length : 0,
         firstText: p?.querySelector('.note-text')?.textContent ?? ''
       }
     })()`
  )

// 基线必须在「创建划线之前」采集。另外：面板重开后仍停留在上次选的分段
//（notesTab 是 Reader 的 state），所以每次读条数前都要显式切到目标分段。
console.log('[cdp] 记录起始的划线/书签条数…')
await openNotesPanel()
await clickNotesSeg('划线')
const before1 = await notesPanelInfo()
assert(before1.open, '笔记面板已打开')
assert(before1.segs === 2, '有「划线 / 书签」两个分段')
const annoBefore = before1.items
await clickNotesSeg('书签')
const bookmarkBefore = (await notesPanelInfo()).items
await closeNotesPanel()
console.log(`  · 起始：划线 ${annoBefore} 条、书签 ${bookmarkBefore} 条`)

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

// ---------------- 划线 / 书签 ----------------

console.log('[cdp] 划线：程序化在正文内建立选区 → 应弹出操作条…')
const selResult = await evaluate(
  ws,
  `(() => {
     const f = document.querySelector('.reader-host iframe')
     if (!f) return { ok: false, reason: '没有 iframe' }
     const doc = f.contentDocument || f.contentWindow.document
     // 分页排版下 iframe 内部是「多栏横排」（宽度 = 栏数 × 页宽），
     // 只有当前那一栏在屏幕上可见。选到别栏的文字会让操作条（正确地）跑到屏幕外，
     // 所以要挑一个落在可见栏里的段落。
     const host = document.querySelector('.reader-host').getBoundingClientRect()
     const fr = f.getBoundingClientRect()
     const visL = host.left - fr.left
     const visR = visL + host.width
     const ps = [...doc.querySelectorAll('p')]
     const pick = ps.find((p) => {
       const n = p.firstChild
       if (!n || n.nodeType !== 3 || n.length < 12) return false
       const r = p.getBoundingClientRect()
       return r.width > 0 && r.left >= visL - 1 && r.right <= visR + 1
     })
     if (!pick) {
       return { ok: false, reason: '可见栏里没有合适段落', total: ps.length, visL: Math.round(visL), visR: Math.round(visR) }
     }
     const node = pick.firstChild
     const range = doc.createRange()
     range.setStart(node, 0)
     range.setEnd(node, Math.min(12, node.length))
     const sel = f.contentWindow.getSelection()
     sel.removeAllRanges()
     sel.addRange(range)
     // epub.js 监听 iframe 内的 selectionchange（250ms 防抖后才 emit selected）
     doc.dispatchEvent(new Event('selectionchange'))
     const rr = range.getBoundingClientRect()
     return { ok: true, text: range.toString(), visible: rr.left >= visL - 1 && rr.right <= visR + 1 }
   })()`
)
assert(selResult.ok, `已在 iframe 内建立选区 =「${selResult.text ?? selResult.reason}」`)
assert(selResult.visible, '选区落在当前可见栏内（否则操作条本就该在屏幕外）')
await sleep(1000)

const menu = await evaluate(
  ws,
  `(() => {
     const m = document.querySelector('.selection-menu')
     if (!m) return { open: false }
     const r = m.getBoundingClientRect()
     return {
       open: true,
       swatches: m.querySelectorAll('.hl-swatch').length,
       onScreen: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.top <= window.innerHeight,
       debug: {
         menu: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width) },
         win: [window.innerWidth, window.innerHeight],
         inline: m.getAttribute('style')
       }
     }
   })()`
)
assert(menu.open, '选中文字后弹出划线操作条')
assert(menu.swatches === 5, `操作条有 5 个颜色（实际 ${menu.swatches}）`)
if (!menu.onScreen) console.log('  · 定位调试 =', JSON.stringify(menu.debug))
assert(menu.onScreen, '操作条位置在可视区域内（未被 overflow 裁掉）')

console.log('[cdp] 点黄色色块创建高亮…')
const pctBeforeHl = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
const clickedSwatch = await evaluate(
  ws,
  `(() => {
     const b = document.querySelector('.selection-menu .hl-swatch.yellow')
     b?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
     return !!b
   })()`
)
assert(clickedSwatch, '找到黄色色块并点击')
await sleep(800)
const pctAfterHl = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
assert(pctAfterHl === pctBeforeHl, `划线没有挤动阅读位置（${pctBeforeHl} → ${pctAfterHl}）`)

const hl = await evaluate(
  ws,
  `(() => {
     const gs = [...document.querySelectorAll('.reader-host g.sr-hl')]
     const rects = document.querySelectorAll('.reader-host g.sr-hl rect')
     const id = gs[0]?.getAttribute('data-id') ?? ''
     // 同一个标注在 DOM 里会有多份 <g>（epub.js 每次 re-render 都会重挂一次），
     // 只要有一份落在可见区域内，用户就看得见
     const mine = gs.filter((g) => g.getAttribute('data-id') === id)
     const onScreen = mine.filter((g) => {
       const b = g.getBoundingClientRect()
       return b.left >= 0 && b.right <= window.innerWidth && b.top >= 0 && b.bottom <= window.innerHeight
     })
     // SVG 呈现属性（含 fill）设在 <g> 上，由内部的 <rect> 继承
     return {
       marks: gs.length,
       rects: rects.length,
       id,
       copies: mine.length,
       onScreenCopies: onScreen.length,
       fill: gs[0]?.getAttribute('fill') ?? '',
       effectiveFill: rects[0] ? getComputedStyle(rects[0]).fill : '',
       menuClosed: !document.querySelector('.selection-menu')
     }
   })()`
)
assert(hl.marks >= 1, `高亮已画到正文上（${hl.marks} 条）`)
assert(hl.onScreenCopies >= 1, `划线在屏幕上看得见（${hl.copies} 份副本里 ${hl.onScreenCopies} 份在可见区）`)
assert(hl.rects >= 1, '高亮矩形已生成（SVG 覆盖层）')
assert(/^[0-9a-f-]{36}$/.test(hl.id), `高亮带 data-id=${hl.id}`)
assert(hl.fill === '#ffd54a', `高亮用的是所选颜色（fill=${hl.fill}）`)
assert(hl.effectiveFill === 'rgb(255, 213, 74)', `矩形实际着色=${hl.effectiveFill}`)
assert(hl.menuClosed, '创建后操作条自动关闭')

console.log('[cdp] 点击已有高亮 → 应弹出改色/笔记/删除浮层…')
// 必须点「刚创建的那条」：DOM 里可能还有别的页上的划线，它们本就在屏幕外
const clickedMark = await evaluate(
  ws,
  `(() => {
     const g = document.querySelector('.reader-host g[data-id=${JSON.stringify(hl.id)}]')
     g?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
     return !!g
   })()`
)
assert(clickedMark, '按 data-id 找到刚创建的高亮并点击')
await sleep(500)
const popup = await evaluate(
  ws,
  `(() => {
     const m = document.querySelector('.selection-menu.ann-menu')
     if (!m) return { open: false }
     const r = m.getBoundingClientRect()
     return {
       open: true,
       buttons: m.querySelectorAll('.hl-menu-btn').length,
       hasDelete: !!m.querySelector('.hl-menu-btn.danger'),
       swatches: m.querySelectorAll('.hl-swatch').length,
       // 浮层是按划线 mark 的位置摆的，所以真正该断言的是「两者对齐」，
       // 而不是「浮层在屏幕内」—— 分页排版下 mark 本身可能就在别的栏里（屏幕外）
       ...(() => {
         const g = document.querySelector('.reader-host g[data-id=${JSON.stringify(hl.id)}]')
         if (!g) return { alignedToMark: false, markOnScreen: false }
         const gr = g.getBoundingClientRect()
         const cx = (x) => x.left + x.width / 2
         return {
           alignedToMark: Math.abs(cx(r) - cx(gr)) <= 2,
           markOnScreen: gr.left >= 0 && gr.right <= window.innerWidth,
           mark: { l: Math.round(gr.left), r: Math.round(gr.right), b: Math.round(gr.bottom) },
           menu: { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top) }
         }
       })()
     }
   })()`
)
assert(popup.open, '点击高亮弹出浮层（markClicked 生效）')
assert(popup.swatches === 5 && popup.hasDelete, '浮层含 5 色 + 删除按钮')
assert(popup.alignedToMark, `浮层水平对齐到划线（浮层=${JSON.stringify(popup.menu)} 划线=${JSON.stringify(popup.mark)}）`)
assert(popup.markOnScreen, '刚创建的划线落在当前可见栏内')

console.log('[cdp] 加书签…')
await evaluate(
  ws,
  `(() => {
     const b = [...document.querySelectorAll('.reader-top-actions .icon-btn')]
       .find((x) => x.textContent.includes('🔖'))
     b?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
     return !!b
   })()`
)
await sleep(700)

console.log('[cdp] 复核面板里的条数…')
await openNotesPanel()
await clickNotesSeg('划线')
const after1 = await notesPanelInfo()
assert(
  after1.items === annoBefore + 1,
  `划线列表由 ${annoBefore} 增到 ${after1.items} 条`
)
console.log(`  · 列表首条=「${after1.firstText.slice(0, 24)}…」`)

await clickNotesSeg('书签')
const after2 = await notesPanelInfo()
assert(
  after2.items === bookmarkBefore + 1,
  `书签列表由 ${bookmarkBefore} 增到 ${after2.items} 条`
)
await closeNotesPanel()

await sleep(1200) // 等进度节流写盘

// ---------------- 持久化：重载整个渲染进程后重开书 ----------------

/** 当前可见那一栏的正文片段（用于确认重开后回到了同一页） */
const visibleParagraph = () =>
  evaluate(
    ws,
    `(() => {
       const f = document.querySelector('.reader-host iframe')
       if (!f) return ''
       const doc = f.contentDocument || f.contentWindow.document
       const host = document.querySelector('.reader-host').getBoundingClientRect()
       const fr = f.getBoundingClientRect()
       const visL = host.left - fr.left
       const visR = visL + host.width
       const p = [...doc.querySelectorAll('p')].find((el) => {
         const r = el.getBoundingClientRect()
         return r.width > 0 && r.left >= visL - 1 && r.right <= visR + 1
       })
       return p ? p.textContent.trim().slice(0, 24) : ''
     })()`
  )

const paraBeforeReload = await visibleParagraph()
const pctBeforeReload = await evaluate(
  ws,
  `(() => document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '')()`
)
console.log(`  · 重开前：进度=${pctBeforeReload} 可见正文=「${paraBeforeReload}」`)
assert(paraBeforeReload.length > 0, '重开前能读到当前页正文')

console.log('[cdp] 重载页面并重新打开书，验证划线/书签落盘与续读位置…')
await call(ws, 'Page.enable')
await call(ws, 'Page.reload', { ignoreCache: false })
await sleep(1500)
await call(ws, 'Runtime.enable')

const afterReloadShelf = await evaluate(
  ws,
  `(() => ({ hasCard: !!document.querySelector('.book-card') }))()`
)
assert(afterReloadShelf.hasCard, '重载后回到书架')

await evaluate(
  ws,
  `(document.querySelector('.book-card')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`
)
await waitUntil(
  `document.querySelector('.reader') && !document.querySelector('.reader-loading')`,
  20000
)
// 标注随首屏渲染挂载，稍等片刻再断言
await waitUntil(`document.querySelectorAll('.reader-host g.sr-hl').length >= 1`, 8000)

const afterReload = await evaluate(
  ws,
  `(async () => {
     const gs = document.querySelectorAll('.reader-host g.sr-hl')
     const books = await window.api.listBooks()
     const notes = await window.api.listNotes(books[0].id)
     return {
       inReader: !!document.querySelector('.reader'),
       marks: gs.length,
       rects: document.querySelectorAll('.reader-host g.sr-hl rect').length,
       pct: document.querySelector('.reader-progress-text')?.textContent?.trim() ?? '',
       chapter: document.querySelector('.reader-title-main')?.textContent ?? '',
       storedAnnotations: notes.annotations.length,
       storedCfi: notes.annotations[0]?.cfi ?? null
     }
   })()`
)
assert(afterReload.inReader, '已重新进入阅读器')

const paraAfterReload = await visibleParagraph()
console.log(`  · 重开后：进度=${afterReload.pct} 可见正文=「${paraAfterReload}」`)
assert(
  paraAfterReload === paraBeforeReload,
  `重开书后续读到同一页（「${paraAfterReload}」）`
)

assert(afterReload.rects >= 1, '重绘的高亮矩形存在')
if (afterReload.marks < 1) {
  console.log('  · 重绘诊断 =', JSON.stringify(afterReload))
}
assert(
  afterReload.marks >= 1,
  `重开书后划线被自动重绘（${afterReload.marks} 条，证明已落盘）`
)

// ---------------- 书内全文搜索 ----------------

console.log('[cdp] 书内搜索…')
const clickTopAction = (glyph) =>
  evaluate(
    ws,
    `(() => {
       const b = [...document.querySelectorAll('.reader-top-actions .icon-btn')]
         .find((x) => x.textContent.includes(${JSON.stringify(glyph)}))
       b?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
       return !!b
     })()`
  )

assert(await clickTopAction('🔍'), '点开搜索面板')
await sleep(500)
const searchUi = await evaluate(
  ws,
  `(() => {
     const p = document.querySelector('.search-panel')
     return { open: !!p, hasInput: !!p?.querySelector('.search-input'), hasBtn: !!p?.querySelector('.search-bar .btn') }
   })()`
)
assert(searchUi.open, '搜索面板已打开')
assert(searchUi.hasInput && searchUi.hasBtn, '含搜索框与搜索按钮')

/** 受控输入框要走原生 setter */
const setSearchInput = async (value) => {
  await evaluate(
    ws,
    `(() => {
       const el = document.querySelector('.search-input')
       if (!el) return false
       const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
       setter.call(el, ${JSON.stringify(value)})
       el.dispatchEvent(new Event('input', { bubbles: true }))
       return true
     })()`
  )
  await sleep(200)
}
const clickSearchBtn = (label) =>
  evaluate(
    ws,
    `(() => {
       const b = [...document.querySelectorAll('.search-bar .btn')]
         .find((x) => x.textContent.includes(${JSON.stringify(label)}))
       b?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
       return !!b
     })()`
  )

// 关键字取自当前页正文，保证书里一定有命中
const searchKeyword = (paraAfterReload.match(/[一-龥A-Za-z0-9]{2}/) ?? [])[0]
assert(!!searchKeyword, `从当前页取到搜索关键字「${searchKeyword}」`)
await setSearchInput(searchKeyword)
assert(await clickSearchBtn('搜索'), '点击搜索')

let searchResult = null
for (let i = 0; i < 40; i++) {
  await sleep(250)
  searchResult = await evaluate(
    ws,
    `(() => {
       const p = document.querySelector('.search-panel')
       return {
         hits: p ? p.querySelectorAll('.search-item').length : 0,
         status: p?.querySelector('.search-status')?.textContent?.trim() ?? '',
         stillSearching: !!p?.querySelector('.search-bar .btn')?.textContent.includes('停止'),
         firstText: p?.querySelector('.search-hit-text')?.textContent ?? ''
       }
     })()`
  )
  if (searchResult && !searchResult.stillSearching) break
}
assert(
  searchResult.hits >= 1,
  `「${searchKeyword}」命中 ${searchResult.hits} 处（状态：${searchResult.status}）`
)
console.log(`  · 首条结果=「${searchResult.firstText.slice(0, 30)}」`)

// 点最后一条：离当前页最远，最能证明真的跳过去了
console.log('[cdp] 点击搜索结果跳转…')
await evaluate(
  ws,
  `(() => {
     const items = [...document.querySelectorAll('.search-item .search-hit')]
     items[items.length - 1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
     return items.length
   })()`
)
await sleep(1500)
const afterJump = await evaluate(
  ws,
  `(() => ({
     panelClosed: !document.querySelector('.search-panel'),
     flashes: document.querySelectorAll('.reader-host g.sr-hit').length
   }))()`
)
assert(afterJump.panelClosed, '跳转后搜索面板自动关闭')
const paraAfterJump = await visibleParagraph()
assert(
  paraAfterJump.includes(searchKeyword),
  `跳到了含关键字「${searchKeyword}」的正文（「${paraAfterJump.slice(0, 20)}」）`
)
assert(afterJump.flashes >= 1, `命中位置有临时标记（${afterJump.flashes} 个 sr-hit）`)

// 搜不到的词应给出明确提示
console.log('[cdp] 搜索无结果的情况…')
await clickTopAction('🔍')
await sleep(400)
await setSearchInput('绝不可能出现的字符串zzzqqq')
await clickSearchBtn('搜索')
let searchNoHit = null
for (let i = 0; i < 40; i++) {
  await sleep(250)
  searchNoHit = await evaluate(
    ws,
    `(() => {
       const p = document.querySelector('.search-panel')
       return {
         hits: p ? p.querySelectorAll('.search-item').length : -1,
         status: p?.querySelector('.search-status')?.textContent?.trim() ?? '',
         stillSearching: !!p?.querySelector('.search-bar .btn')?.textContent.includes('停止')
       }
     })()`
  )
  if (searchNoHit && !searchNoHit.stillSearching) break
}
assert(searchNoHit.hits === 0, '搜不到的词返回 0 条')
assert(searchNoHit.status.includes('没有找到'), `给出提示「${searchNoHit.status}」`)

// 收起面板，别影响后面的断言
await evaluate(
  ws,
  `(() => {
     document.querySelector('.search-panel .panel-header .icon-btn')
       ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
   })()`
)
await sleep(400)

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

// ---------------- 书架：搜索 / 视图 / 改名 / 标记已读 ----------------

/** 受控 input 必须走原生 setter，否则 React 收不到变更 */
async function setSearch(value) {
  return evaluate(
    ws,
    `(() => {
       const el = document.querySelector('.shelf-search')
       if (!el) return false
       const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
       setter.call(el, ${JSON.stringify(value)})
       el.dispatchEvent(new Event('input', { bubbles: true }))
       return true
     })()`
  )
}

function cardInfo() {
  return evaluate(
    ws,
    `(() => {
       const cards = [...document.querySelectorAll('.book-card')]
       return {
         count: cards.length,
         titles: cards.map((c) => c.querySelector('.book-card-title')?.textContent ?? ''),
         chips: cards.map((c) => c.querySelector('.book-progress-chip')?.textContent ?? ''),
         emptyHeading: document.querySelector('.empty-state h2')?.textContent ?? ''
       }
     })()`
  )
}

function clickText(selector, text) {
  return evaluate(
    ws,
    `(() => {
       const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
         .find((x) => x.textContent.includes(${JSON.stringify(text)}))
       el?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
       return !!el
     })()`
  )
}

console.log('[cdp] 书架搜索…')
const baseline = await cardInfo()
assert(baseline.titles.length > 0, `书架基线 ${baseline.count} 本书`)
// 关键字取当前真实书名的前缀（脚本会改名，不能写死书名）
const keyword = baseline.titles[0].slice(0, 3)
assert(await setSearch(keyword), `找到搜索框并输入「${keyword}」`)
await sleep(300)
const searched = await cardInfo()
assert(
  searched.count >= 1 && searched.count <= baseline.count,
  `搜「${keyword}」命中 ${searched.count} 本（基线 ${baseline.count} 本）`
)
assert(
  searched.titles.every((t) => t.includes(keyword)),
  '命中的书名都含关键字'
)

await setSearch('这本书绝对不存在zzz')
await sleep(300)
const noHit = await cardInfo()
assert(noHit.count === 0, '搜不存在的关键字得 0 本')
assert(noHit.emptyHeading.includes('没有匹配'), `给出「${noHit.emptyHeading}」空状态`)

await setSearch('')
await sleep(300)
const restored = await cardInfo()
assert(restored.count === baseline.count, `清空搜索后恢复 ${restored.count} 本`)

console.log('[cdp] 书架视图切换…')
assert(await clickText('.shelf-tab', '已读'), '切到「已读」视图')
await sleep(300)
const doneView = await cardInfo()
assert(
  doneView.chips.every((c) => c === '读完'),
  `已读视图里全是「读完」(${doneView.count} 本)`
)

assert(await clickText('.shelf-tab', '在读'), '切到「在读」视图')
await sleep(300)
const readingView = await cardInfo()
assert(
  readingView.chips.every((c) => c === '继续'),
  `在读视图里全是「继续」(${readingView.count} 本)`
)

assert(await clickText('.shelf-tab', '全部'), '切回「全部」视图')
await sleep(300)
assert((await cardInfo()).count === baseline.count, '「全部」视图恢复全量')

console.log('[cdp] 书架改名…')
const titleBefore = (await cardInfo()).titles[0]
await evaluate(
  ws,
  `(() => {
     document.querySelector('.book-edit')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
   })()`
)
await sleep(400)
const modalOpen = await evaluate(
  ws,
  `(() => {
     const card = document.querySelector('.modal-card')
     return { open: !!card, fields: card ? card.querySelectorAll('.modal-field input').length : 0 }
   })()`
)
assert(modalOpen.open, '改名弹层已打开')
assert(modalOpen.fields === 2, '弹层含书名与作者两个输入框')

const NEW_TITLE = 'CDP 改名后的书名'
await evaluate(
  ws,
  `(() => {
     const inputs = document.querySelectorAll('.modal-card .modal-field input')
     const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
     setter.call(inputs[0], ${JSON.stringify(NEW_TITLE)})
     inputs[0].dispatchEvent(new Event('input', { bubbles: true }))
   })()`
)
await sleep(200)
await clickText('.modal-actions button', '保存')
await sleep(700)
const renamed = await cardInfo()
assert(renamed.titles[0] === NEW_TITLE, `书名已更新为「${renamed.titles[0]}」（原「${titleBefore}」）`)

console.log('[cdp] 标记已读 / 撤销…')
await evaluate(
  ws,
  `(() => {
     document.querySelector('.book-finish-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
   })()`
)
await sleep(600)
const markedDone = await cardInfo()
assert(markedDone.chips[0] === '读完', `标记后角标=「${markedDone.chips[0]}」`)

await evaluate(
  ws,
  `(() => {
     document.querySelector('.book-finish-btn')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
   })()`
)
await sleep(600)
const unmarked = await cardInfo()
assert(unmarked.chips[0] !== '读完', `撤销后角标=「${unmarked.chips[0]}」（回到按进度判定）`)

console.log('[cdp] 重载验证改名落盘…')
await call(ws, 'Page.reload', { ignoreCache: false })
await sleep(3000)
await call(ws, 'Runtime.enable')
const persisted = await cardInfo()
assert(persisted.titles[0] === NEW_TITLE, `重载后书名仍是「${persisted.titles[0]}」`)

const fatal = consoleLogs.filter((l) => l.startsWith('[exception]') || l.includes('[console.error]'))
if (fatal.length > 0) {
  console.log('[cdp] 页面报错：')
  fatal.slice(0, 10).forEach((l) => console.log('  ' + l))
  process.exitCode = 1
} else {
  console.log('[cdp] UI 冒烟全部通过 ✅')
}
ws.close()
