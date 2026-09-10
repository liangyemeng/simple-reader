import type {
  AnnotationColor,
  AnnotationInput,
  AnnotationPatch,
  BookmarkInput,
  BookMetaPatch
} from '../shared/types'

/**
 * IPC 入参校验与清洗（纯函数，不依赖 electron）。
 *
 * 约定：渲染进程送来的一切都不可信 —— 这里既做安全（防路径穿越/注入），
 * 也做业务合法性（CFI 形态、颜色白名单）。id/时间戳一律由主进程生成，不从入参取。
 */

const BOOK_ID_RE = /^[0-9a-f-]{36}$/

/** bookId / noteId 统一按 uuid 形态校验（防路径穿越） */
export function isValidBookId(id: unknown): id is string {
  return typeof id === 'string' && BOOK_ID_RE.test(id)
}

/** noteId 与 bookId 同为 uuid 形态 */
export const isValidNoteId = isValidBookId

const CFI_RE = /^epubcfi\(.+\)$/
const CFI_MAX_LEN = 4096

/**
 * CFI 合法性：必须是 epubcfi(...) 形态且长度合理。
 * 非法 CFI 会在 epub.js 内部抛异常（见 Reader 的 isSafeCfi 注释），必须在入口拦住。
 */
export function cleanCfi(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (s.length === 0 || s.length > CFI_MAX_LEN) return null
  return CFI_RE.test(s) ? s : null
}

/** 压掉连续空白并截断；空串返回 undefined */
export function cleanShortText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.replace(/\s+/g, ' ').trim()
  if (s.length === 0) return undefined
  return s.length > max ? s.slice(0, max) : s
}

/** 0-100 的有限数；非法返回 undefined */
export function cleanPercent(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  return Math.min(100, Math.max(0, v))
}

export const ANNOTATION_COLORS: readonly AnnotationColor[] = [
  'yellow',
  'green',
  'blue',
  'pink',
  'purple'
]

export function isAnnotationColor(v: unknown): v is AnnotationColor {
  return typeof v === 'string' && (ANNOTATION_COLORS as readonly string[]).includes(v)
}

/** 颜色非法时回落到 yellow（比拒绝整条请求更友好） */
export function cleanColor(v: unknown): AnnotationColor {
  return isAnnotationColor(v) ? v : 'yellow'
}

/** 校验并归一化「新建书签」入参；cfi 非法则返回 null */
export function cleanBookmarkInput(v: unknown): BookmarkInput | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const cfi = cleanCfi(o['cfi'])
  if (!cfi) return null
  return {
    cfi,
    chapter: cleanShortText(o['chapter'], 120),
    excerpt: cleanShortText(o['excerpt'], 120),
    percentage: cleanPercent(o['percentage'])
  }
}

/** 校验并归一化「新建划线」入参；cfi 或原文非法则返回 null */
export function cleanAnnotationInput(v: unknown): AnnotationInput | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const cfi = cleanCfi(o['cfi'])
  if (!cfi) return null
  // 原文是必需项：事后无法反查，缺了这条划线就没有意义
  const text = cleanShortText(o['text'], 300)
  if (!text) return null
  const type = o['type'] === 'underline' ? 'underline' : 'highlight'
  return {
    type,
    cfi,
    text,
    color: cleanColor(o['color']),
    note: cleanShortText(o['note'], 2000),
    percentage: cleanPercent(o['percentage'])
  }
}

/**
 * 校验「修改划线」入参。
 * note 允许显式传空串表示清空笔记，故这里不能用 cleanShortText 的「空→undefined」语义。
 */
export function cleanAnnotationPatch(v: unknown): AnnotationPatch | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const patch: AnnotationPatch = {}
  if ('color' in o) patch.color = cleanColor(o['color'])
  if ('note' in o) {
    const raw = o['note']
    if (typeof raw === 'string') {
      const s = raw.replace(/\s+/g, ' ').trim()
      patch.note = s.length > 2000 ? s.slice(0, 2000) : s
    }
  }
  return Object.keys(patch).length > 0 ? patch : null
}

/** 校验「改名」入参；书名不允许清空（作者允许清空 → 界面显示「佚名」） */
export function cleanBookMetaPatch(v: unknown): BookMetaPatch | null {
  if (typeof v !== 'object' || v === null) return null
  const o = v as Record<string, unknown>
  const patch: BookMetaPatch = {}
  if ('title' in o) {
    const title = cleanShortText(o['title'], 200)
    if (title) patch.title = title
  }
  if ('author' in o) {
    patch.author = cleanShortText(o['author'], 120) ?? ''
  }
  return Object.keys(patch).length > 0 ? patch : null
}
