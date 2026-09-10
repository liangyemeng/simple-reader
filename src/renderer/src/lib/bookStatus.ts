import type { BookListItem } from '../../../shared/types'

/**
 * 书籍阅读状态。
 *
 * 判定取向：**按进度自动推导为主，手动标记覆盖**。
 * 纯自动推导会漏掉两类真实场景 —— 跳着翻到书末但停在 70%、以及只点开过一页；
 * 纯手动标记又要用户多点一次，且丢掉「读了 3 页即算在读」的统计价值。
 */
export type ReadingStatus = 'unread' | 'reading' | 'finished'

/**
 * 视为「已读完」的进度阈值。
 * 取 99 而不是 100：percentage 来自 locations.percentageFromCfi 的粗粒度估算，
 * 几乎不可能正好落在 100。
 */
export const FINISHED_THRESHOLD = 99

export function readingStatusOf(
  book: Pick<BookListItem, 'finished' | 'progress'>
): ReadingStatus {
  // 手动标记优先于任何进度推断
  if (book.finished === true) return 'finished'

  const percent = book.progress?.percentage
  const hasRead = percent != null && percent > 0

  // 用户明确说过「还没读完」，但确实翻过 → 仍算在读
  if (book.finished === false) return hasRead ? 'reading' : 'unread'

  if (percent == null) return 'unread'
  if (percent >= FINISHED_THRESHOLD) return 'finished'
  return hasRead ? 'reading' : 'unread'
}

/** 状态标签文案 */
export const STATUS_LABEL: Record<ReadingStatus, string> = {
  unread: '未读',
  reading: '在读',
  finished: '已读'
}

/** 卡片角标文案（比 STATUS_LABEL 更强调「接下来做什么」） */
export const STATUS_CHIP: Record<ReadingStatus, string> = {
  unread: '未读',
  reading: '继续',
  finished: '读完'
}

export type ShelfView = 'all' | 'reading' | 'finished' | 'recent'

export const SHELF_VIEW_LABEL: Record<ShelfView, string> = {
  all: '全部',
  reading: '在读',
  finished: '已读',
  recent: '最近阅读'
}

export function matchesView(book: BookListItem, view: ShelfView): boolean {
  switch (view) {
    case 'all':
      return true
    case 'reading':
      return readingStatusOf(book) === 'reading'
    case 'finished':
      return readingStatusOf(book) === 'finished'
    case 'recent':
      return book.lastReadAt != null
    default:
      return true
  }
}

/**
 * 书目搜索的关键字归一化：全角转半角 + 小写 + 去掉所有空白。
 * 这样「时间 之河」也能搜到「时间之河」；中文不受 NFKC 影响。
 */
export function normalizeQuery(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
}

/** 书名或作者命中关键字（空查询视为全部命中） */
export function matchesQuery(book: Pick<BookListItem, 'title' | 'author'>, query: string): boolean {
  const q = normalizeQuery(query)
  if (!q) return true
  if (normalizeQuery(book.title).includes(q)) return true
  // 作者为空时不参与匹配 —— 否则空串会匹配到所有书
  return book.author.length > 0 && normalizeQuery(book.author).includes(q)
}
