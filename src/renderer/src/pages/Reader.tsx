import { useCallback, useEffect, useRef, useState } from 'react'
import ePubDefault from 'epubjs'
import type { EpubBook, EpubLocationInfo, EpubRendition, NavItem } from 'epubjs'
import type { BookListItem, ReaderSettings } from '../../../shared/types'

interface ReaderProps {
  book: BookListItem
  onBack: () => void
}

type EpubCtor = (
  input: ArrayBuffer | string,
  options?: Record<string, unknown>
) => EpubBook

/** 兼容 CJS/UMD 的 default 导入差异 */
const rawEpub = ePubDefault as unknown
const ePub = (
  typeof rawEpub === 'function' ? rawEpub : (rawEpub as { default?: unknown }).default
) as EpubCtor

const DEFAULT_SETTINGS: ReaderSettings = { fontSize: 100, lineHeight: 1.8, theme: 'light' }

type ThemeName = ReaderSettings['theme']

function themeStyleFor(lineHeight: number): Record<
  ThemeName,
  Record<string, string | number>
> {
  return {
    light: { 'line-height': lineHeight, background: '#ffffff', color: '#24292f' },
    sepia: { 'line-height': lineHeight, background: '#f5ecd7', color: '#4f3a24' },
    dark: { 'line-height': lineHeight, background: '#17171b', color: '#c9c9ce' }
  }
}

function clampPercent(p: number): number {
  return Math.max(0, Math.min(100, Math.round(p)))
}

/**
 * 阅读器：用 epub.js 分页渲染 EPUB。
 * 支持：翻页(键盘/点按)/目录/字号/行距/日·羊皮纸·夜间主题/进度自动续读。
 */
export default function Reader({ book, onBack }: ReaderProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const renditionRef = useRef<EpubRendition | null>(null)
  const bookRef = useRef<EpubBook | null>(null)

  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS)
  const settingsRef = useRef<ReaderSettings>(DEFAULT_SETTINGS)
  const [toc, setToc] = useState<NavItem[] | null>(null)
  const [chapter, setChapter] = useState<string | null>(null)
  const [percent, setPercent] = useState<number | null>(book.progress?.percentage ?? null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showToc, setShowToc] = useState(false)
  const [showSettings, setShowSettings] = useState(false)

  // 进度保存用（避免闭包过期）
  const cfiRef = useRef<string | undefined>(undefined)
  const pctRef = useRef<number | null>(book.progress?.percentage ?? null)
  const saveTimerRef = useRef<number | null>(null)
  const disposedRef = useRef(false)

  /** 把阅读设置应用到 rendition（主题/行高/字号） */
  const applyViewSettings = useCallback((r: EpubRendition, s: ReaderSettings): void => {
    const styles = themeStyleFor(s.lineHeight)
    ;(['light', 'sepia', 'dark'] as const).forEach((name) => {
      r.themes.register(name, { body: styles[name] })
    })
    r.themes.select(s.theme)
    r.themes.fontSize(`${s.fontSize}%`)
  }, [])

  const computePercent = useCallback((): number | null => {
    const eb = bookRef.current
    const cfi = cfiRef.current
    if (!eb || !cfi) return null
    try {
      if (eb.locations && eb.locations.length) {
        const p = eb.locations.percentageFromCfi(cfi)
        if (Number.isFinite(p)) return clampPercent(p * 100)
      }
    } catch {
      /* 忽略 */
    }
    return null
  }, [])

  const flushSave = useCallback((): void => {
    if (saveTimerRef.current != null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const cfi = cfiRef.current
    const p = pctRef.current
    if (!cfi) return
    void window.api
      .saveProgress(book.id, { cfi, percentage: p ?? 0, updatedAt: Date.now() })
      .catch(() => undefined)
  }, [book.id])

  const scheduleSave = useCallback((): void => {
    if (saveTimerRef.current != null) window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(flushSave, 500)
  }, [flushSave])

  const handleRelocated = useCallback(
    (loc: EpubLocationInfo): void => {
      const start = loc.start
      if (!start?.cfi) return
      cfiRef.current = start.cfi

      // 反查当前章节标题
      const href = start.href
      if (href) {
        const findLabel = (items: NavItem[]): string | null => {
          for (const it of items) {
            if (it.href && href.endsWith(it.href.split('/').pop() ?? it.href)) return it.label
            if (it.subitems) {
              const sub = findLabel(it.subitems)
              if (sub) return sub
            }
          }
          return null
        }
        const label = tocRef.current ? findLabel(tocRef.current) : null
        if (label) setChapter(label)
      }

      const p = computePercent()
      if (p != null) {
        pctRef.current = p
        setPercent(p)
      }
      scheduleSave()
    },
    [computePercent, scheduleSave]
  )

  const tocRef = useRef<NavItem[] | null>(null)

  // ---- 打开书籍（一次） ----
  useEffect(() => {
    disposedRef.current = false

    async function boot(): Promise<void> {
      try {
        const saved = await window.api.getSettings()
        const s = { ...DEFAULT_SETTINGS, ...saved }
        settingsRef.current = s
        setSettings(s)

        const buf = await window.api.readBook(book.id)
        if (!buf) throw new Error('无法读取书籍文件')

        const eb = ePub(buf)
        bookRef.current = eb
        await eb.ready

        const container = containerRef.current
        if (!container || disposedRef.current) {
          eb.destroy()
          return
        }

        const rendition = eb.renderTo(container, {
          width: '100%',
          height: '100%',
          flow: 'paginated',
          spread: 'none',
          allowScriptedContent: false
        })
        renditionRef.current = rendition
        applyViewSettings(rendition, s)
        rendition.on('relocated', handleRelocated)

        const nav = await eb.loaded.navigation
        tocRef.current = nav.toc ?? []
        setToc(tocRef.current)

        // 续读：有保存位置则跳转
        const startCfi = book.progress?.cfi
        try {
          await (startCfi ? rendition.display(startCfi) : rendition.display())
        } catch {
          await rendition.display()
        }
        setLoading(false)

        // 异步生成本书分页位置表（用于百分比）
        void eb.locations
          .generate(1400)
          .then(() => {
            const p = computePercent()
            if (p != null) {
              pctRef.current = p
              setPercent(p)
            }
          })
          .catch(() => undefined)
      } catch (e) {
        if (!disposedRef.current) {
          setError(e instanceof Error ? e.message : String(e))
          setLoading(false)
        }
      }
    }

    void boot()

    return () => {
      disposedRef.current = true
      // 退出前把进度写盘
      flushSave()
      if (saveTimerRef.current != null) window.clearTimeout(saveTimerRef.current)
      const rendition = renditionRef.current
      if (rendition) {
        try {
          rendition.off('relocated', handleRelocated)
          rendition.destroy()
        } catch {
          /* 忽略 */
        }
      }
      const eb = bookRef.current
      if (eb) {
        try {
          eb.destroy()
        } catch {
          /* 忽略 */
        }
      }
      renditionRef.current = null
      bookRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- 键盘翻页 ----
  // epub.js 正文在 <iframe> 里，焦点进入 iframe 后外层 keydown 收不到方向键，
  // 所以统一由主进程 before-input-event 拦截并转发到这里（见 main/ipc.ts）。
  useEffect(() => {
    window.api.setReaderActive(true)
    return () => window.api.setReaderActive(false)
  }, [])

  useEffect(() => {
    // 焦点落在可交互控件（输入框/滑块/按钮/链接）时不动书页，保留其原生键盘行为
    function isInteractive(el: Element | null): boolean {
      if (!el || !(el instanceof HTMLElement)) return false
      if (
        el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable
      ) {
        return true
      }
      return el.closest('button, a, input, select, textarea, [contenteditable], [tabindex]') != null
    }

    const offPage = window.api.onPage((action) => {
      if (showToc || showSettings) return
      if (isInteractive(document.activeElement)) return
      const r = renditionRef.current
      if (!r) return
      void (action === 'next' ? r.next() : r.prev()).catch(() => undefined)
    })
    return offPage
  }, [showToc, showSettings])

  // ---- 设置变更 ----
  function changeSettings(patch: Partial<ReaderSettings>): void {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      settingsRef.current = next
      const r = renditionRef.current
      if (r) applyViewSettings(r, next)
      void window.api.saveSettings(patch).catch(() => undefined)
      return next
    })
  }

  // ---- 点按区域翻页 ----
  function handleStageClick(e: React.MouseEvent<HTMLDivElement>): void {
    const sel = window.getSelection()
    if (sel && sel.toString().length > 0) return
    const stage = e.currentTarget
    const rect = stage.getBoundingClientRect()
    const x = e.clientX - rect.left
    const ratio = x / rect.width
    const r = renditionRef.current
    if (!r || loading) return
    if (ratio < 0.3) void r.prev()
    else if (ratio > 0.7) void r.next()
  }

  function navigateTo(href: string): void {
    const r = renditionRef.current
    if (!r) return
    setShowToc(false)
    void r.display(href).catch((err: unknown) => setError(String(err)))
  }

  // 渲染目录（可嵌套）
  function renderToc(items: NavItem[], depth: number): React.JSX.Element[] {
    return items.map((item) => (
      <li key={item.id || item.href} className="toc-item" style={{ paddingLeft: depth * 14 + 4 }}>
        <button
          className={item.href ? 'toc-link' : 'toc-group'}
          onClick={() => item.href && navigateTo(item.href)}
          disabled={!item.href}
          title={item.href ? item.label : undefined}
        >
          <span className="toc-label">{item.label}</span>
        </button>
        {item.subitems && item.subitems.length > 0 && renderToc(item.subitems, depth + 1)}
      </li>
    ))
  }

  return (
    <div className={`reader reader-theme-${settings.theme}`}>
      <header className="reader-topbar">
        <button className="icon-btn" onClick={onBack} title="返回书架">
          ←
        </button>
        <div className="reader-title">
          <span className="reader-title-main">{chapter ?? book.title}</span>
          {percent != null && <span className="reader-progress-text">{percent}%</span>}
        </div>
        <div className="reader-top-actions">
          <button
            className={`icon-btn ${showToc ? 'active' : ''}`}
            onClick={() => {
              setShowToc((v) => !v)
              setShowSettings(false)
            }}
            title="目录"
          >
            ☰
          </button>
          <button
            className={`icon-btn ${showSettings ? 'active' : ''}`}
            onClick={() => {
              setShowSettings((v) => !v)
              setShowToc(false)
            }}
            title="阅读设置"
          >
            Aa
          </button>
        </div>
      </header>

      <div className="reader-stage" onClick={handleStageClick}>
        <div ref={containerRef} className="reader-host" />
        {/* 左右翻页热区：正文在 iframe 里，点击落在其上不会冒泡到外层，用覆盖层接住 */}
        <div className="flip-zone left" aria-hidden="true" />
        <div className="flip-zone right" aria-hidden="true" />

        {loading && (
          <div className="reader-loading">
            <span className="reader-loading-text">正在打开《{book.title}》…</span>
          </div>
        )}

        {error && (
          <div className="reader-error">
            <p>打开失败：{error}</p>
            <button className="btn primary" onClick={onBack}>
              返回书架
            </button>
          </div>
        )}

        {!loading && !error && (
          <div className="reader-hint">
            ← 上一页&nbsp;&nbsp;|&nbsp;&nbsp;方向键 / 点击两侧翻页&nbsp;&nbsp;|&nbsp;&nbsp;下一页 →
          </div>
        )}
      </div>

      {showToc && (
        <div className="reader-backdrop" onClick={() => setShowToc(false)}>
          <aside className="reader-panel toc-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2>目录</h2>
              <button className="icon-btn" onClick={() => setShowToc(false)}>
                ✕
              </button>
            </div>
            <ul className="toc-list">
              {toc && toc.length > 0 ? renderToc(toc, 0) : <li className="toc-empty">（本书暂无目录）</li>}
            </ul>
          </aside>
        </div>
      )}

      {showSettings && (
        <div className="reader-backdrop" onClick={() => setShowSettings(false)}>
          <aside className="reader-panel settings-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2>阅读设置</h2>
              <button className="icon-btn" onClick={() => setShowSettings(false)}>
                ✕
              </button>
            </div>

            <div className="setting-row">
              <label htmlFor="setting-font">
                字号 <span className="setting-value">{settings.fontSize}%</span>
              </label>
              <input
                id="setting-font"
                type="range"
                min={80}
                max={160}
                step={5}
                value={settings.fontSize}
                onChange={(e) => changeSettings({ fontSize: Number(e.target.value) })}
              />
            </div>

            <div className="setting-row">
              <label htmlFor="setting-line">
                行距 <span className="setting-value">{settings.lineHeight.toFixed(1)}</span>
              </label>
              <input
                id="setting-line"
                type="range"
                min={1.4}
                max={2.4}
                step={0.1}
                value={settings.lineHeight}
                onChange={(e) => changeSettings({ lineHeight: Number(e.target.value) })}
              />
            </div>

            <div className="setting-row">
              <span>主题</span>
              <div className="theme-swatches">
                <button
                  className={`swatch light ${settings.theme === 'light' ? 'on' : ''}`}
                  onClick={() => changeSettings({ theme: 'light' })}
                  aria-label="白天主题"
                />
                <button
                  className={`swatch sepia ${settings.theme === 'sepia' ? 'on' : ''}`}
                  onClick={() => changeSettings({ theme: 'sepia' })}
                  aria-label="羊皮纸主题"
                />
                <button
                  className={`swatch dark ${settings.theme === 'dark' ? 'on' : ''}`}
                  onClick={() => changeSettings({ theme: 'dark' })}
                  aria-label="夜间主题"
                />
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
