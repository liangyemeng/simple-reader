import type { EpubBook, EpubSection, NavItem } from 'epubjs'
import { findTocLabel } from './toc'

/**
 * 书内全文搜索。
 *
 * **为什么不用 epub.js 自带的 `section.search()`**：实测它在这本书上返回 0 处，
 * 而同一个词 `section.find()` 能返回 30 处。原因是 `search()` 会把文本节点按 5 个一组
 * 滑动，但只在「命中**起始于**该组第一个文本节点」时才记录结果——正文是一个很长的
 * 文本节点时，命中落在节点中部就整条被跳过。所以这里自己走 DOM：
 * 把正文所有文本节点拼成一条字符串并记录每个节点的偏移区间，用 indexOf 找出**全部**
 * 出现位置，再按偏移还原成 Range 交给 `section.cfiFromRange()` 生成 CFI。
 * 这样既不漏跨行内标签（`<em>`/`<strong>`）的命中，也能拿到全部重复出现的位置。
 *
 * 其它要点：
 * - **串行**逐章加载、搜完立刻 `unload()`，整本一次性加载会吃掉大量内存。
 * - 每章之间让出一次事件循环，保证搜索期间界面仍能响应（能点停止、能翻页）。
 * - 结果**流式**回调，用户不必等整本搜完才看到东西。
 */

export interface SearchHit {
  cfi: string
  /** 命中处附近的原文片段 */
  excerpt: string
  /** 所属章节标题（目录里找不到时为空） */
  chapter: string
  /** 在 spine 中的序号 */
  sectionIndex: number
}

export interface SearchProgress {
  done: number
  total: number
}

export interface SearchCallbacks {
  onProgress?: (progress: SearchProgress) => void
  /** 每搜完一章回调一次，hits 是**累积**结果（不是增量） */
  onHits?: (hits: SearchHit[]) => void
}

export interface SearchHandle {
  /** 请求取消；当前这一章会跑完，之后立即停止 */
  cancel(): void
  /** 全部完成（或被取消）后 resolve */
  done: Promise<SearchHit[]>
}

/** 结果条数上限，防止「搜一个常见字」把内存和列表撑爆 */
export const MAX_SEARCH_HITS = 300
const MAX_HITS = MAX_SEARCH_HITS

/** 片段窗口：命中词前后各留一些上下文 */
const EXCERPT_BEFORE = 24
const EXCERPT_AFTER = 44

interface TextNodeSpan {
  node: Text
  /** 该节点首字符在拼接文本中的下标 */
  start: number
  /** 该节点末字符之后的下标 */
  end: number
}

interface TextIndex {
  text: string
  spans: TextNodeSpan[]
}

/**
 * 取正文根节点。
 * 用 body 而不是整个 document，否则 `<head><title>` 里的章节名也会被搜到，
 * 而指向 head 的 CFI 是跳不过去的。
 */
function contentRoot(doc: Document): Node | null {
  const el = doc.documentElement
  if (!el) return null
  const bodies = el.getElementsByTagName('body')
  if (bodies.length > 0) return bodies[0]
  // 有些 EPUB 用大写标签或带命名空间前缀，退一步按 localName 找
  const all = el.getElementsByTagName('*')
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName?.toLowerCase() === 'body') return all[i]
  }
  return el
}

/** 把根节点下所有非空文本节点拼成一条字符串，并记录各节点的偏移区间 */
function buildTextIndex(root: Node): TextIndex {
  // 第 4 个参数（entityReferenceExpansion）已废弃且不在 TS 的 DOM 类型里，传 3 个即可
  const walker = root.ownerDocument!.createTreeWalker(root, NodeFilter.SHOW_TEXT, null)
  const spans: TextNodeSpan[] = []
  let text = ''
  let current = walker.nextNode()
  while (current) {
    const node = current as Text
    const value = node.data ?? ''
    if (value.length > 0) {
      spans.push({ node, start: text.length, end: text.length + value.length })
      text += value
    }
    current = walker.nextNode()
  }
  return { text, spans }
}

/** 偏移 → (文本节点, 节点内偏移)。取包含该位置的节点。 */
function locateStart(spans: TextNodeSpan[], offset: number): { node: Text; offset: number } | null {
  for (const span of spans) {
    if (offset >= span.start && offset < span.end) {
      return { node: span.node, offset: offset - span.start }
    }
  }
  return null
}

/**
 * 结束位置专用：结束偏移可能正好落在节点边界（等于某个 span.end），
 * 此时应归到**该节点末尾**，而不是下一个节点的开头。
 */
function locateEnd(spans: TextNodeSpan[], offset: number): { node: Text; offset: number } | null {
  for (const span of spans) {
    if (offset > span.start && offset <= span.end) {
      return { node: span.node, offset: offset - span.start }
    }
  }
  const last = spans[spans.length - 1]
  return last ? { node: last.node, offset: last.end - last.start } : null
}

/** 以命中词为中心截一小段原文 */
function excerptAround(text: string, at: number, length: number): string {
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const start = Math.max(0, at - EXCERPT_BEFORE)
  const end = Math.min(text.length, at + length + EXCERPT_AFTER)
  const body = clean(text.slice(start, end))
  if (!body) return ''
  return (start > 0 ? '…' : '') + body + (end < text.length ? '…' : '')
}

/** 在一章的文档里找出某关键词的全部出现位置 */
function searchSectionDocument(section: EpubSection, root: Node, query: string): SearchHit[] {
  const doc = root.ownerDocument
  if (!doc) return []
  const { text, spans } = buildTextIndex(root)
  if (!text) return []

  const needle = query.toLowerCase()
  const haystack = text.toLowerCase()
  // toLowerCase 在个别语言下会改变长度（如 'İ'），那样偏移就对不上了，退回区分大小写
  const foldable = haystack.length === text.length
  const compare = foldable ? haystack : text
  const target = foldable ? needle : query

  const hits: SearchHit[] = []
  let from = 0
  while (hits.length < MAX_HITS) {
    const at = compare.indexOf(target, from)
    if (at < 0) break
    const start = locateStart(spans, at)
    const end = locateEnd(spans, at + target.length)
    if (start && end) {
      try {
        const range = doc.createRange()
        range.setStart(start.node, start.offset)
        range.setEnd(end.node, end.offset)
        hits.push({
          cfi: section.cfiFromRange(range),
          excerpt: excerptAround(text, at, target.length),
          chapter: '',
          sectionIndex: section.index
        })
      } catch (e) {
        console.warn('[search] 生成 CFI 失败，已跳过该处', e)
      }
    }
    from = at + 1
  }
  return hits
}

/** 让出事件循环一帧，避免长时间同步遍历把界面卡住 */
function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

export function searchBook(
  book: EpubBook,
  query: string,
  toc: NavItem[],
  callbacks: SearchCallbacks = {}
): SearchHandle {
  let cancelled = false

  const sections: EpubSection[] = []
  book.spine.each((section: EpubSection) => {
    sections.push(section)
  })

  const done = (async (): Promise<SearchHit[]> => {
    const hits: SearchHit[] = []
    const total = sections.length
    // section.load 需要显式传入书的资源加载器，否则会退化成对 url 发 XHR
    const request = book.load.bind(book)

    for (let i = 0; i < total; i++) {
      if (cancelled || hits.length >= MAX_HITS) break
      const section = sections[i]
      callbacks.onProgress?.({ done: i, total })

      try {
        await section.load(request)
        const doc = section.document
        const root = doc ? contentRoot(doc) : null
        if (root) {
          for (const hit of searchSectionDocument(section, root, query)) {
            hits.push({ ...hit, chapter: findTocLabel(toc, section.href) ?? '' })
            if (hits.length >= MAX_HITS) break
          }
        }
        callbacks.onHits?.([...hits])
      } catch (e) {
        // 单章解析失败不该中断整次搜索（坏章节、编码异常等）
        console.warn('[search] 章节检索失败，已跳过', section.href, e)
      } finally {
        // 搜完立刻释放该章的文档，否则整本书的 DOM 都会留在内存里
        try {
          section.unload()
        } catch {
          /* 忽略 */
        }
      }

      await yieldToUi()
    }

    callbacks.onProgress?.({ done: total, total })
    return hits
  })()

  return {
    cancel: () => {
      cancelled = true
    },
    done
  }
}
