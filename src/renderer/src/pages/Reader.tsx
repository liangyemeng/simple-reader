import { useCallback, useEffect, useRef, useState } from 'react'
import ePubDefault from 'epubjs'
import type {
  EpubBook,
  EpubContents,
  EpubLocationInfo,
  EpubRendition,
  NavItem
} from 'epubjs'
import type {
  AnnotationColor,
  BookAnnotation,
  BookBookmark,
  BookListItem,
  ReaderSettings
} from '../../../shared/types'
import {
  MAX_SEARCH_HITS,
  searchBook,
  type SearchHandle,
  type SearchHit
} from '../lib/bookSearch'
import { findTocItem, findTocLabel } from '../lib/toc'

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

// ---------------- 划线颜色 ----------------

const COLOR_LIST: readonly AnnotationColor[] = ['yellow', 'green', 'blue', 'pink', 'purple']

const COLOR_LABEL: Record<AnnotationColor, string> = {
  yellow: '黄色',
  green: '绿色',
  blue: '蓝色',
  pink: '粉色',
  purple: '紫色'
}

/**
 * 色值直接作为 SVG 呈现属性传给 epub.js（不是 CSS）。
 * mix-blend-mode 从默认的 multiply 改成 normal：正文在 iframe 里，
 * multiply 与正文不在同一混合栈，深色主题下会发糊。
 */
const HL_COLORS: Record<AnnotationColor, string> = {
  yellow: '#ffd54a',
  green: '#8fd18a',
  blue: '#8ab9f0',
  pink: '#f0a0c0',
  purple: '#c3a6ef'
}

const HL_CLASS = 'sr-hl'

/** 搜索命中的临时标记（不落盘，仅用于「跳到这儿了」的视觉提示） */
const FLASH_CLASS = 'sr-hit'

/** 与主进程 validate.cleanCfi 同源的形态校验（渲染进程侧的第二道拦截） */
function isSafeCfi(cfi: unknown): cfi is string {
  return typeof cfi === 'string' && cfi.length <= 4096 && /^epubcfi\(.+\)$/.test(cfi)
}

/** 按书中位置排序（没有百分比时退回创建时间，保证顺序稳定） */
function byPosition(
  a: { percentage?: number; createdAt: number },
  b: { percentage?: number; createdAt: number }
): number {
  const pa = a.percentage
  const pb = b.percentage
  if (pa != null && pb != null && pa !== pb) return pa - pb
  return a.createdAt - b.createdAt
}

function fmtTime(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

function fmtReadingTime(seconds: number): string {
  const minutes = Math.floor(Math.max(0, seconds) / 60)
  if (minutes < 60) return `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`
}

/** 高亮 mark 在父文档里，取它在屏幕上的位置 */
function markRect(annotationId: string): DOMRect | null {
  const g = document.querySelector(`.reader-host g[data-id="${annotationId}"]`)
  return g ? g.getBoundingClientRect() : null
}

/** 取 iframe 相对父文档视口的位置 */
function frameRectOf(contents: EpubContents): { left: number; top: number } {
  const fe = contents.document.defaultView?.frameElement
  if (!fe) return { left: 0, top: 0 }
  const r = fe.getBoundingClientRect()
  return { left: r.left, top: r.top }
}

/** 选区对应的文字（CFI 反查失败时退回实时 selection） */
function selectionText(cfiRange: string, contents: EpubContents): string {
  let range = contents.range(cfiRange)
  if (!range) {
    const sel = contents.window.getSelection()
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0)
      if (!r.collapsed) range = r
    }
  }
  return (range?.toString() ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 阅读器：用 epub.js 分页渲染 EPUB。
 * 支持：翻页(键盘/点按)/目录/字号/行距/日·羊皮纸·夜间主题/进度自动续读，
 *       以及书签与划线笔记（选中文字→划线/写笔记，侧栏统一管理）。
 */
export default function Reader({ book, onBack }: ReaderProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const renditionRef = useRef<EpubRendition | null>(null)
  const bookRef = useRef<EpubBook | null>(null)
  const tocRef = useRef<NavItem[] | null>(null)

  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS)
  const settingsRef = useRef<ReaderSettings>(DEFAULT_SETTINGS)
  const [toc, setToc] = useState<NavItem[] | null>(null)
  const [currentTocHref, setCurrentTocHref] = useState<string | null>(null)
  const tocElementsRef = useRef(new Map<string, HTMLButtonElement>())
  const [chapter, setChapter] = useState<string | null>(null)
  const [percent, setPercent] = useState<number | null>(book.progress?.percentage ?? null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showToc, setShowToc] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [notesTab, setNotesTab] = useState<'annotations' | 'bookmarks'>('annotations')

  // ---- 书签 / 划线 ----
  const [annotations, setAnnotations] = useState<BookAnnotation[]>([])
  const [bookmarks, setBookmarks] = useState<BookBookmark[]>([])
  const annotationsRef = useRef<BookAnnotation[]>([])
  const bookmarksRef = useRef<BookBookmark[]>([])
  /** 选中文字后弹出的操作条 */
  const [selMenu, setSelMenu] = useState<{
    cfi: string
    text: string
    x: number
    y: number
    flip: boolean
  } | null>(null)
  /** 被点开的划线（浮层：改色/笔记/删除） */
  const [activeId, setActiveId] = useState<string | null>(null)
  const [activePos, setActivePos] = useState<{ x: number; y: number } | null>(null)
  /** 笔记编辑弹层；id 为 null 表示不绑定某条划线（当前不会出现该情形） */
  const [noteDraft, setNoteDraft] = useState<{ id: string; text: string } | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  // ---- 书内全文搜索 ----
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchProgress, setSearchProgress] = useState<{ done: number; total: number } | null>(null)
  /** null 表示「还没搜过」，[] 表示搜过但没结果 */
  const [searchHits, setSearchHits] = useState<SearchHit[] | null>(null)
  const searchHandleRef = useRef<SearchHandle | null>(null)
  /** 当前闪显的命中位置（搜索跳转用的临时高亮，不落盘） */
  const flashCfiRef = useRef<string | null>(null)

  // 进度保存用（避免闭包过期）
  const cfiRef = useRef<string | undefined>(undefined)
  const pctRef = useRef<number | null>(book.progress?.percentage ?? null)
  const readingSecondsRef = useRef(book.progress?.readingSeconds ?? 0)
  const chapterRef = useRef<string | null>(null)
  const saveTimerRef = useRef<number | null>(null)
  const disposedRef = useRef(false)

  /**
   * 供「只注册一次」的 epub.js 事件回调读取最新 UI 状态。
   * rendition.on 的回调闭包不会随渲染更新，所以用 ref 兜住。
   */
  const uiRef = useRef({
    loading: true,
    menu: false,
    active: false,
    draft: false,
    panel: false
  })
  useEffect(() => {
    uiRef.current = {
      loading,
      menu: selMenu !== null,
      active: activeId !== null,
      draft: noteDraft !== null,
      panel: showToc || showSettings || showNotes || showSearch
    }
  })

  const showToast = useCallback((msg: string): void => {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2200)
  }, [])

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

  const jumpToPercent = useCallback((value: number): void => {
    const eb = bookRef.current
    const r = renditionRef.current
    if (!eb || !r || !eb.locations?.length) return
    const percentage = Math.max(0, Math.min(100, value)) / 100
    try {
      const cfi = eb.locations.cfiFromPercentage(percentage)
      if (!cfi) return
      pctRef.current = Math.round(percentage * 100)
      setPercent(pctRef.current)
      void r.display(cfi).catch((err: unknown) => console.warn('[reader] 进度跳转失败', err))
    } catch (err) {
      console.warn('[reader] 进度跳转失败', err)
    }
  }, [])

  const flushSave = useCallback((): void => {
    if (saveTimerRef.current != null) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    const cfi = cfiRef.current
    if (!cfi) return
    // 百分比要等 locations 生成后才有值。此时若写 0，会把「读到一半」记成「没读过」，
    // 书架角标就会错误地显示「未读」—— 所以未知时沿用上次存下的值（不降级）。
    const percentage = pctRef.current ?? book.progress?.percentage ?? 0
    void window.api
      .saveProgress(book.id, {
        cfi,
        percentage,
        updatedAt: Date.now(),
        readingSeconds: readingSecondsRef.current
      })
      .catch(() => undefined)
  }, [book.id, book.progress?.percentage])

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
        setCurrentTocHref(href)
        const label = tocRef.current ? findTocLabel(tocRef.current, href) : null
        if (label) {
          chapterRef.current = label
          setChapter(label)
        }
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

  // ---- 划线：绘制 / 删除 ----

  /**
   * 在 rendition 上画出（或重画）一条划线。
   *
   * 只需画一次：epub.js 的 Annotations 在构造时就注册了 render/unloaded 钩子，
   * 之后任何章节被渲染都会自动挂上标记，翻页离开只 detach DOM、翻回来自动重挂。
   * 单条 CFI 解析失败会在 epub.js 内部抛异常，故逐条 try/catch —— 不能让一条坏数据毁掉整页。
   */
  const paintAnnotation = useCallback((rec: BookAnnotation): void => {
    const r = renditionRef.current
    if (!r || !isSafeCfi(rec.cfi)) return
    try {
      r.annotations.highlight(
        rec.cfi,
        { id: rec.id, color: rec.color },
        undefined,
        HL_CLASS,
        {
          fill: HL_COLORS[rec.color],
          'fill-opacity': '0.32',
          'mix-blend-mode': 'normal'
        }
      )
    } catch (e) {
      console.warn('[reader] 划线重绘失败，已跳过', rec.cfi, e)
    }
  }, [])

  /**
   * 重算标注层坐标。
   *
   * 标注的矩形是在创建那一刻算的，而此时分页排版往往还没稳定（iframe 内部是多栏横排，
   * 当前显示的是第几栏取决于布局），结果新划线会被画到别的栏里去 —— 实测刚创建时
   * 屏幕上一条都看不见，重算之后才全部归位。所以每次改动标注后都补一次重算。
   */
  const refreshAnnotationLayer = useCallback((): void => {
    const r = renditionRef.current
    if (!r) return
    window.requestAnimationFrame(() => {
      r.views().forEach((v) => {
        try {
          v.pane?.render()
        } catch {
          /* 忽略 */
        }
      })
    })
  }, [])

  const removePainted = useCallback((rec: BookAnnotation): void => {
    const r = renditionRef.current
    if (!r) return
    try {
      // 注意：参数顺序是 (cfiRange, type)，且 type 不匹配时静默失败 —— 必须用记录里的 type
      r.annotations.remove(rec.cfi, rec.type)
    } catch (e) {
      console.warn('[reader] 划线移除失败', rec.cfi, e)
    }
  }, [])

  const setAnnotationList = useCallback((next: BookAnnotation[]): void => {
    annotationsRef.current = next
    setAnnotations(next)
  }, [])

  /** 选中文字 → 建一条划线；withNote 为真时顺手打开笔记编辑 */
  const createAnnotation = useCallback(
    async (color: AnnotationColor, withNote: boolean): Promise<void> => {
      const menu = selMenu
      if (!menu) return
      setSelMenu(null)

      const rec = await window.api.addAnnotation(book.id, {
        type: 'highlight',
        cfi: menu.cfi,
        text: menu.text,
        color,
        percentage: pctRef.current ?? undefined
      })
      if (!rec) {
        showToast('这条划线没能保存（位置信息无效）')
        return
      }
      setAnnotationList([...annotationsRef.current, rec])
      paintAnnotation(rec)
      refreshAnnotationLayer()
      if (withNote) setNoteDraft({ id: rec.id, text: '' })
      else showToast('已划线')
    },
    [book.id, selMenu, setAnnotationList, paintAnnotation, refreshAnnotationLayer, showToast]
  )

  const deleteAnnotation = useCallback(
    async (rec: BookAnnotation): Promise<void> => {
      removePainted(rec)
      setAnnotationList(annotationsRef.current.filter((a) => a.id !== rec.id))
      setActiveId(null)
      setActivePos(null)
      await window.api.removeAnnotation(book.id, rec.id)
      showToast('已删除划线')
    },
    [book.id, removePainted, setAnnotationList, showToast]
  )

  const changeColor = useCallback(
    async (rec: BookAnnotation, color: AnnotationColor): Promise<void> => {
      if (color === rec.color) return
      const updated = await window.api.updateAnnotation(book.id, rec.id, { color })
      if (!updated) return
      // Annotation.update() 只改内存不刷 DOM，必须移除后重画
      removePainted(rec)
      setAnnotationList(annotationsRef.current.map((a) => (a.id === rec.id ? updated : a)))
      paintAnnotation(updated)
      refreshAnnotationLayer()
      setActiveId(null)
      setActivePos(null)
    },
    [book.id, removePainted, setAnnotationList, paintAnnotation, refreshAnnotationLayer]
  )

  const saveNote = useCallback(
    async (id: string, text: string): Promise<void> => {
      const updated = await window.api.updateAnnotation(book.id, id, { note: text })
      setNoteDraft(null)
      if (!updated) {
        showToast('笔记保存失败')
        return
      }
      // 只改笔记文字，位置与 CFI 没变，无需重画
      setAnnotationList(annotationsRef.current.map((a) => (a.id === id ? updated : a)))
      setActiveId(null)
      setActivePos(null)
      showToast(text.trim() ? '笔记已保存' : '笔记已清空')
    },
    [book.id, setAnnotationList, showToast]
  )

  /** 当前阅读位置往后的一小段原文，用于书签条目辨认 */
  const excerptAtCfi = useCallback((cfi: string): string | undefined => {
    const r = renditionRef.current
    if (!r) return undefined
    try {
      const range = r.getRange(cfi)
      if (!range) return undefined
      const node = range.startContainer
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      const from = range.startOffset ?? 0
      const sliced = text.slice(from, from + 60).trim()
      if (sliced.length >= 8) return sliced
      const fallback = (node.parentElement?.textContent ?? text).replace(/\s+/g, ' ').trim()
      return fallback.slice(0, 60) || undefined
    } catch {
      return undefined
    }
  }, [])

  const addBookmark = useCallback(async (): Promise<void> => {
    const cfi = cfiRef.current
    if (!isSafeCfi(cfi)) {
      showToast('正文还没定位好，稍后再试')
      return
    }
    const rec = await window.api.addBookmark(book.id, {
      cfi,
      chapter: chapterRef.current ?? undefined,
      excerpt: excerptAtCfi(cfi),
      percentage: pctRef.current ?? undefined
    })
    if (!rec) {
      showToast('书签没能保存')
      return
    }
    bookmarksRef.current = [...bookmarksRef.current, rec]
    setBookmarks(bookmarksRef.current)
    showToast('已添加书签')
  }, [book.id, excerptAtCfi, showToast])

  const removeBookmark = useCallback(
    async (rec: BookBookmark): Promise<void> => {
      bookmarksRef.current = bookmarksRef.current.filter((b) => b.id !== rec.id)
      setBookmarks(bookmarksRef.current)
      await window.api.removeBookmark(book.id, rec.id)
      showToast('已删除书签')
    },
    [book.id, showToast]
  )

  const jumpTo = useCallback((cfi: string): void => {
    const r = renditionRef.current
    if (!r || !isSafeCfi(cfi)) return
    setShowToc(false)
    setShowSettings(false)
    setShowNotes(false)
    setActiveId(null)
    setSelMenu(null)
    void r.display(cfi).catch((err: unknown) => console.warn('[reader] 跳转失败', err))
  }, [])

  // ---- 书内搜索 ----

  /** 递增即可让在途搜索的回调失效，避免旧结果覆盖新结果 */
  const searchGenRef = useRef(0)

  const stopSearch = useCallback((): void => {
    searchGenRef.current += 1
    searchHandleRef.current?.cancel()
    searchHandleRef.current = null
    setSearching(false)
  }, [])

  /** 清掉上一次搜索留下的临时高亮 */
  const clearFlash = useCallback((): void => {
    const cfi = flashCfiRef.current
    flashCfiRef.current = null
    const r = renditionRef.current
    if (!cfi || !r) return
    // 万一用户自己在这段文字上也划了线，别把用户的划线删掉
    if (annotationsRef.current.some((a) => a.cfi === cfi)) return
    try {
      r.annotations.remove(cfi, 'highlight')
    } catch {
      /* 忽略 */
    }
  }, [])

  const runSearch = useCallback(async (): Promise<void> => {
    const query = searchQuery.trim()
    const eb = bookRef.current
    if (!eb || !query) return

    stopSearch()
    clearFlash()
    const gen = searchGenRef.current
    setSearchHits(null)
    setSearchProgress(null)
    setSearching(true)

    const handle = searchBook(eb, query, tocRef.current ?? [], {
      onProgress: (p) => {
        if (searchGenRef.current === gen) setSearchProgress(p)
      },
      onHits: (hits) => {
        if (searchGenRef.current === gen) setSearchHits([...hits])
      }
    })
    searchHandleRef.current = handle

    try {
      const hits = await handle.done
      if (searchGenRef.current === gen) setSearchHits(hits)
    } catch (e) {
      if (searchGenRef.current === gen) {
        setSearchHits([])
        console.warn('[reader] 搜索出错', e)
      }
    } finally {
      if (searchGenRef.current === gen) {
        setSearching(false)
        searchHandleRef.current = null
      }
    }
  }, [searchQuery, stopSearch, clearFlash])

  /** 跳到某条命中，并临时标记出来，让用户看清匹配在哪 */
  const openHit = useCallback(
    async (hit: SearchHit): Promise<void> => {
      const r = renditionRef.current
      if (!r || !isSafeCfi(hit.cfi)) return
      setShowSearch(false)
      setSelMenu(null)
      setActiveId(null)
      clearFlash()
      try {
        await r.display(hit.cfi)
      } catch (e) {
        console.warn('[reader] 跳转到命中位置失败', e)
        return
      }
      // 该位置已经有用户的划线了，就不用再闪显
      if (annotationsRef.current.some((a) => a.cfi === hit.cfi)) return
      try {
        r.annotations.highlight(
          hit.cfi,
          { flash: true },
          undefined,
          FLASH_CLASS,
          { fill: '#5b7c5e', 'fill-opacity': '0.35', 'mix-blend-mode': 'normal' }
        )
        flashCfiRef.current = hit.cfi
        refreshAnnotationLayer()
      } catch (e) {
        console.warn('[reader] 命中位置闪显失败', e)
      }
    },
    [clearFlash, refreshAnnotationLayer]
  )

  // ---- 打开书籍（一次） ----
  useEffect(() => {
    disposedRef.current = false

    async function boot(): Promise<void> {
      try {
        const saved = await window.api.getSettings()
        const s = { ...DEFAULT_SETTINGS, ...saved }
        settingsRef.current = s
        setSettings(s)

        // 书签与划线要在正文渲染前拿到：epub.js 的标注钩子会在首屏渲染时自动挂载
        const notes = await window.api.listNotes(book.id)
        annotationsRef.current = notes.annotations
        bookmarksRef.current = notes.bookmarks
        setAnnotations(notes.annotations)
        setBookmarks(notes.bookmarks)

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
        // epub.js 渲染失败时只发这个事件、不会 reject（见其 rendition.js 的 _display），
        // 不接住就会变成「永远停在加载中」且没有任何线索，所以这里至少留一条日志
        rendition.on('displayError', (err: unknown) => {
          console.warn('[reader] epub.js 渲染出错', err)
        })

        // 选中文字 → 弹出划线/笔记操作条
        rendition.on('selected', (cfiRange: string, contents: EpubContents) => {
          if (!isSafeCfi(cfiRange)) return
          const text = selectionText(cfiRange, contents)
          if (!text) return
          let x = window.innerWidth / 2
          let y = window.innerHeight / 2
          let flip = false
          try {
            const range = contents.range(cfiRange)
            if (range) {
              const rect = range.getBoundingClientRect()
              const frame = frameRectOf(contents)
              x = frame.left + rect.left + rect.width / 2
              const below = frame.top + rect.bottom + 8
              flip = below > window.innerHeight - 72
              y = flip ? frame.top + rect.top - 8 : below
            }
          } catch {
            /* 量不到位置就退化成窗口中心 */
          }
          setActiveId(null)
          setActivePos(null)
          setSelMenu({ cfi: cfiRange, text: text.slice(0, 300), x, y, flip })
        })

        // 点击已有划线 → 打开改色/笔记/删除浮层
        rendition.on(
          'markClicked',
          (_cfiRange: string, data: Record<string, unknown>) => {
            const id = data['id']
            if (typeof id !== 'string') return
            setSelMenu(null)
            setActiveId(id)
          }
        )

        // 点击正文两侧翻页。
        // 正文在 iframe 内、点击不冒泡到外层，所以必须走 epub.js 转发的事件；
        // 这样整页都能选词，也省掉了原先覆盖在两侧的透明热区。
        rendition.on('click', (e: MouseEvent, contents: EpubContents) => {
          const ui = uiRef.current
          if (ui.loading) return
          // 弹层打开时，这一下点击只用于关闭弹层
          if (ui.menu || ui.active || ui.draft) {
            setSelMenu(null)
            setActiveId(null)
            setActivePos(null)
            return
          }
          if (ui.panel) return
          // 刚拖拽选完词（或有选中文本）时不翻页
          const sel = contents.window.getSelection()
          if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return
          // 书内链接交给 epub.js 自己处理
          const target = e.target as Element | null
          if (target && typeof target.closest === 'function' && target.closest('a')) return
          const width = contents.width()
          if (!width) return
          const ratio = e.clientX / width
          const r = renditionRef.current
          if (!r) return
          if (ratio < 0.3) void r.prev().catch(() => undefined)
          else if (ratio > 0.7) void r.next().catch(() => undefined)
        })

        const nav = await eb.loaded.navigation
        tocRef.current = nav.toc ?? []
        setToc(tocRef.current)

        // 已存的划线要在 display 之前挂上，首屏即可见
        annotationsRef.current.forEach(paintAnnotation)

        // 续读：有保存位置则跳转
        const startCfi = book.progress?.cfi
        try {
          await (startCfi ? rendition.display(startCfi) : rendition.display())
        } catch {
          await rendition.display()
        }
        // 标记是随首屏渲染一起挂上去的，那时排版还没稳定，这里补一次重算把位置校正过来
        refreshAnnotationLayer()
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
      // 停掉在途搜索，避免卸载后回调还在改 state
      stopSearch()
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

  // 点开的划线：量出它在屏幕上的位置（markClicked 不带可用坐标）
  useEffect(() => {
    if (!activeId) {
      setActivePos(null)
      return
    }
    const rect = markRect(activeId)
    if (!rect) {
      setActivePos(null)
      return
    }
    setActivePos({ x: rect.left + rect.width / 2, y: rect.bottom })
  }, [activeId])

  // 目录打开或翻页后，把当前章节滚动到面板可视区域中。
  useEffect(() => {
    if (!showToc || !currentTocHref) return
    const item = tocRef.current ? findTocItem(tocRef.current, currentTocHref) : null
    if (!item?.href) return
    const button = tocElementsRef.current.get(item.href)
    // 目录打开时直接显示当前项，避免平滑滚动造成视觉干扰。
    button?.scrollIntoView({ block: 'center', behavior: 'auto' })
  }, [showToc, currentTocHref, toc])

  // ---- 键盘翻页 ----
  // epub.js 正文在 <iframe> 里，焦点进入 iframe 后外层 keydown 收不到方向键，
  // 所以统一由主进程 before-input-event 拦截并转发到这里（见 main/ipc.ts）。
  useEffect(() => {
    window.api.setReaderActive(true)
    return () => window.api.setReaderActive(false)
  }, [])

  useEffect(() => {
    if (loading || error) return
    const timer = window.setInterval(() => {
      readingSecondsRef.current += 60
      scheduleSave()
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [loading, error, scheduleSave])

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
      // 面板打开时不翻页（搜索面板里还要用方向键移动光标）
      if (showToc || showSettings || showNotes || showSearch) return
      if (noteDraft) return
      if (isInteractive(document.activeElement)) return
      const r = renditionRef.current
      if (!r) return
      void (action === 'next' ? r.next() : r.prev()).catch(() => undefined)
    })
    return offPage
  }, [showToc, showSettings, showNotes, showSearch, noteDraft])

  // ---- 设置变更 ----
  function changeSettings(patch: Partial<ReaderSettings>): void {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      settingsRef.current = next
      const r = renditionRef.current
      if (r) {
        applyViewSettings(r, next)
        // 换字号/行距会重排，标注矩形要跟着更新
        refreshAnnotationLayer()
      }
      void window.api.saveSettings(patch).catch(() => undefined)
      return next
    })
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
          ref={(element) => {
            if (item.href && element) tocElementsRef.current.set(item.href, element)
          }}
          className={`${item.href ? 'toc-link' : 'toc-group'} ${
            item.href && currentTocHref && findTocItem([item], currentTocHref) === item
              ? 'active'
              : ''
          }`}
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

  const sortedAnnotations = [...annotations].sort(byPosition)
  const sortedBookmarks = [...bookmarks].sort(byPosition)
  const activeAnnotation = activeId ? annotations.find((a) => a.id === activeId) ?? null : null

  return (
    <div className={`reader reader-theme-${settings.theme}`}>
      <header className="reader-topbar">
        <button className="icon-btn" onClick={onBack} title="返回书架">
          ←
        </button>
        <div className="reader-title">
          <span className="reader-title-main">{chapter ?? book.title}</span>
          <span className="reader-reading-time" title="本书累计阅读时长">
            已读 {fmtReadingTime(readingSecondsRef.current)}
          </span>
          {percent != null && (
            <>
              <input
                className="reader-progress-range"
                type="range"
                min={0}
                max={100}
                step={1}
                value={percent}
                onChange={(e) => jumpToPercent(Number(e.target.value))}
                aria-label="阅读进度"
                title="拖动跳转阅读进度"
              />
              <span className="reader-progress-text">{percent}%</span>
            </>
          )}
        </div>
        <div className="reader-top-actions">
          <button className="icon-btn" onClick={() => void addBookmark()} title="在当前位置加书签">
            🔖
          </button>
          <button
            className={`icon-btn ${showSearch ? 'active' : ''}`}
            onClick={() => {
              const next = !showSearch
              setShowSearch(next)
              setShowToc(false)
              setShowSettings(false)
              setShowNotes(false)
              if (!next) stopSearch()
            }}
            title="书内搜索"
          >
            🔍
          </button>
          <button
            className={`icon-btn ${showNotes ? 'active' : ''}`}
            onClick={() => {
              setShowNotes((v) => !v)
              setShowToc(false)
              setShowSettings(false)
              setShowSearch(false)
              stopSearch()
            }}
            title="书签与笔记"
          >
            ✎
            {annotations.length + bookmarks.length > 0 && (
              <span className="icon-badge">{annotations.length + bookmarks.length}</span>
            )}
          </button>
          <button
            className={`icon-btn ${showToc ? 'active' : ''}`}
            onClick={() => {
              setShowToc((v) => !v)
              setShowSettings(false)
              setShowNotes(false)
              setShowSearch(false)
              stopSearch()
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
              setShowNotes(false)
              setShowSearch(false)
              stopSearch()
            }}
            title="阅读设置"
          >
            Aa
          </button>
        </div>
      </header>

      <div className="reader-stage">
        <div ref={containerRef} className="reader-host" />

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
            ← 方向键 / 点击两侧翻页 · 选中文字可划线写笔记 →
          </div>
        )}

        {/* 选中文字的浮动操作条（fixed 定位，不被 .reader-stage 的 overflow 裁掉） */}
        {selMenu && (
          <div
            className={`selection-menu ${selMenu.flip ? 'flip' : ''}`}
            style={{ left: selMenu.x, top: selMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="hl-swatches">
              {COLOR_LIST.map((c) => (
                <button
                  key={c}
                  className={`hl-swatch ${c}`}
                  title={`${COLOR_LABEL[c]}高亮`}
                  aria-label={`${COLOR_LABEL[c]}高亮`}
                  onClick={() => void createAnnotation(c, false)}
                />
              ))}
            </div>
            <button className="hl-menu-btn" onClick={() => void createAnnotation('yellow', true)}>
              ✎ 笔记
            </button>
          </div>
        )}

        {/* 点击已有划线：改色 / 写笔记 / 删除 */}
        {activeAnnotation && activePos && (
          <div
            className="selection-menu ann-menu"
            style={{ left: activePos.x, top: activePos.y + 8 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="hl-swatches">
              {COLOR_LIST.map((c) => (
                <button
                  key={c}
                  className={`hl-swatch ${c} ${c === activeAnnotation.color ? 'on' : ''}`}
                  title={`改成${COLOR_LABEL[c]}`}
                  aria-label={`改成${COLOR_LABEL[c]}`}
                  onClick={() => void changeColor(activeAnnotation, c)}
                />
              ))}
            </div>
            <button
              className="hl-menu-btn"
              onClick={() =>
                setNoteDraft({ id: activeAnnotation.id, text: activeAnnotation.note ?? '' })
              }
            >
              ✎ 笔记
            </button>
            <button
              className="hl-menu-btn danger"
              onClick={() => void deleteAnnotation(activeAnnotation)}
            >
              🗑 删除
            </button>
          </div>
        )}
      </div>

      {toast && <div className="toast">{toast}</div>}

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

      {showNotes && (
        <div className="reader-backdrop" onClick={() => setShowNotes(false)}>
          <aside className="reader-panel notes-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2>书签与笔记</h2>
              <button className="icon-btn" onClick={() => setShowNotes(false)}>
                ✕
              </button>
            </div>

            <div className="notes-seg">
              <button
                className={`notes-seg-btn ${notesTab === 'annotations' ? 'on' : ''}`}
                onClick={() => setNotesTab('annotations')}
              >
                划线 {annotations.length}
              </button>
              <button
                className={`notes-seg-btn ${notesTab === 'bookmarks' ? 'on' : ''}`}
                onClick={() => setNotesTab('bookmarks')}
              >
                书签 {bookmarks.length}
              </button>
            </div>

            {notesTab === 'annotations' ? (
              <ul className="notes-list">
                {sortedAnnotations.length === 0 ? (
                  <li className="note-empty">（还没有划线。选中正文文字即可划线）</li>
                ) : (
                  sortedAnnotations.map((a) => (
                    <li key={a.id} className="note-item">
                      <button className="note-main" onClick={() => jumpTo(a.cfi)} title="跳到该处">
                        <span className={`note-color-dot ${a.color}`} aria-hidden />
                        <span className="note-text">{a.text}</span>
                        {a.note && <span className="note-note">✎ {a.note}</span>}
                        <span className="note-meta">
                          {a.percentage != null ? `${Math.round(a.percentage)}% · ` : ''}
                          {fmtTime(a.createdAt)}
                        </span>
                      </button>
                      <div className="note-actions">
                        <button
                          className="icon-btn"
                          title="编辑笔记"
                          onClick={() => setNoteDraft({ id: a.id, text: a.note ?? '' })}
                        >
                          ✎
                        </button>
                        <button
                          className="icon-btn"
                          title="删除划线"
                          onClick={() => void deleteAnnotation(a)}
                        >
                          🗑
                        </button>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            ) : (
              <ul className="notes-list">
                {sortedBookmarks.length === 0 ? (
                  <li className="note-empty">（还没有书签。点上方 🔖 收藏当前页）</li>
                ) : (
                  sortedBookmarks.map((b) => (
                    <li key={b.id} className="note-item">
                      <button className="note-main" onClick={() => jumpTo(b.cfi)} title="跳到该处">
                        <span className="note-color-dot bookmark" aria-hidden />
                        <span className="note-text">{b.chapter || '未命名位置'}</span>
                        {b.excerpt && <span className="note-note">{b.excerpt}</span>}
                        <span className="note-meta">
                          {b.percentage != null ? `${Math.round(b.percentage)}% · ` : ''}
                          {fmtTime(b.createdAt)}
                        </span>
                      </button>
                      <div className="note-actions">
                        <button
                          className="icon-btn"
                          title="删除书签"
                          onClick={() => void removeBookmark(b)}
                        >
                          🗑
                        </button>
                      </div>
                    </li>
                  ))
                )}
              </ul>
            )}
          </aside>
        </div>
      )}

      {showSearch && (
        <div
          className="reader-backdrop"
          onClick={() => {
            setShowSearch(false)
            stopSearch()
          }}
        >
          <aside className="reader-panel search-panel" onClick={(e) => e.stopPropagation()}>
            <div className="panel-header">
              <h2>书内搜索</h2>
              <button
                className="icon-btn"
                onClick={() => {
                  setShowSearch(false)
                  stopSearch()
                }}
              >
                ✕
              </button>
            </div>

            <div className="search-bar">
              <input
                className="search-input"
                type="search"
                placeholder="搜索正文内容…"
                value={searchQuery}
                autoFocus
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void runSearch()
                }}
              />
              {searching ? (
                <button className="btn" onClick={stopSearch}>
                  停止
                </button>
              ) : (
                <button
                  className="btn primary"
                  disabled={!searchQuery.trim()}
                  onClick={() => void runSearch()}
                >
                  搜索
                </button>
              )}
            </div>

            {(searching || searchHits !== null) && (
              <p className="search-status">
                {searching && searchProgress
                  ? `正在检索 ${searchProgress.done}/${searchProgress.total} 章`
                  : ''}
                {searchHits !== null && searchHits.length > 0 ? ` 共 ${searchHits.length} 处` : ''}
                {searchHits !== null && searchHits.length >= MAX_SEARCH_HITS ? '（已达上限，仅显示前 300 处）' : ''}
                {!searching && searchHits?.length === 0 ? '没有找到匹配的内容' : ''}
              </p>
            )}

            <ul className="search-list">
              {searchHits?.map((hit) => (
                <li key={hit.cfi} className="search-item">
                  <button className="search-hit" onClick={() => void openHit(hit)} title="跳到该处">
                    {hit.chapter && <span className="search-hit-chapter">{hit.chapter}</span>}
                    <span className="search-hit-text">{hit.excerpt}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      )}

      {noteDraft && (
        <div className="modal-backdrop" onClick={() => setNoteDraft(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>笔记</h2>
            <textarea
              className="note-input"
              autoFocus
              placeholder="写点什么…（留空保存即清除笔记）"
              value={noteDraft.text}
              onChange={(e) => setNoteDraft({ id: noteDraft.id, text: e.target.value })}
            />
            <div className="modal-actions">
              <button className="btn" onClick={() => setNoteDraft(null)}>
                取消
              </button>
              <button className="btn primary" onClick={() => void saveNote(noteDraft.id, noteDraft.text)}>
                保存
              </button>
            </div>
          </div>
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
