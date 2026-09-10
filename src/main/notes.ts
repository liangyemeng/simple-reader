import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type {
  AnnotationInput,
  AnnotationPatch,
  BookAnnotation,
  BookBookmark,
  BookmarkInput,
  BookNotes
} from '../shared/types'
import { getBookDir } from './library'
import { cleanShortText, isAnnotationColor } from './validate'

/**
 * 书签 / 划线的持久化层。
 *
 * 落盘：<userData>/library/<bookId>/notes.json
 * 放在书自己的目录里（而不是塞进 library.json），好处是写入量与读取粒度都只到单本书，
 * 且删书时 library.deleteBook 的 fs.rm 会连笔记一起清掉，不可能留下孤儿数据。
 *
 * 本模块用**独立于 store.ts 的串行队列**：笔记与设置/进度写在互不重叠的文件上，
 * 没必要互相排队。
 */

function notesPath(bookId: string): string {
  return join(getBookDir(bookId), 'notes.json')
}

/**
 * 注意：必须每次返回新对象。若写成共享常量再浅拷贝，
 * bookmarks/annotations 两个数组仍是同一个引用，addBookmark 的 push
 * 会污染模块级常量，让别的「还没有 notes.json」的书读到幽灵数据。
 */
function emptyNotes(): BookNotes {
  return { version: 1, bookmarks: [], annotations: [] }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}

/** 一条书签结构是否可用 */
function isBookmark(v: unknown): v is BookBookmark {
  if (!isRecord(v)) return false
  return (
    typeof v['id'] === 'string' &&
    typeof v['cfi'] === 'string' &&
    typeof v['createdAt'] === 'number'
  )
}

/** 一条划线结构是否可用 */
function isAnnotation(v: unknown): v is BookAnnotation {
  if (!isRecord(v)) return false
  return (
    typeof v['id'] === 'string' &&
    typeof v['cfi'] === 'string' &&
    typeof v['text'] === 'string' &&
    (v['type'] === 'highlight' || v['type'] === 'underline') &&
    isAnnotationColor(v['color']) &&
    typeof v['createdAt'] === 'number' &&
    typeof v['updatedAt'] === 'number'
  )
}

/**
 * 归一化磁盘上读到的数据：补齐缺失字段、丢弃结构非法的条目。
 * 文件损坏 / 不存在 / 不是 JSON 一律回空结构 —— 笔记丢失不该让书打不开。
 */
function normalizeNotes(raw: unknown): BookNotes {
  if (!isRecord(raw)) return emptyNotes()
  const bookmarks = Array.isArray(raw['bookmarks']) ? raw['bookmarks'].filter(isBookmark) : []
  const annotations = Array.isArray(raw['annotations']) ? raw['annotations'].filter(isAnnotation) : []
  return { version: 1, bookmarks, annotations }
}

/** 原子写：先写 .tmp 再 rename（Windows 上覆盖已存在目标可能失败，先删再改名） */
async function writeNotesFile(bookId: string, notes: BookNotes): Promise<void> {
  const file = notesPath(bookId)
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(notes, null, 2), 'utf8')
  try {
    await fs.rename(tmp, file)
  } catch {
    await fs.rm(file, { force: true })
    await fs.rename(tmp, file)
  }
}

/** 只读：不缓存（笔记量小，避免缓存失效带来的 bug） */
export async function readNotes(bookId: string): Promise<BookNotes> {
  try {
    const raw = await fs.readFile(notesPath(bookId), 'utf8')
    return normalizeNotes(JSON.parse(raw))
  } catch {
    return emptyNotes()
  }
}

/** 本模块专属的串行队列 */
let notesChain: Promise<unknown> = Promise.resolve()

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = notesChain.then(task, task)
  // 吞掉链上的错误，避免一次失败污染后续任务
  notesChain = next.catch(() => undefined)
  return next
}

/**
 * 读-改-写一辆车。mutate 必须是同步的。
 * 书在写笔记的过程中被删掉时，写文件会抛错，由队列吞掉（与 store.ts 的处理一致）。
 */
export async function mutateNotes<T>(
  bookId: string,
  mutate: (notes: BookNotes) => T
): Promise<T> {
  return enqueue(async () => {
    const notes = await readNotes(bookId)
    const result = mutate(notes)
    await writeNotesFile(bookId, notes)
    return result
  })
}

/** 新增书签 */
export async function addBookmark(
  bookId: string,
  input: BookmarkInput
): Promise<BookBookmark> {
  const bookmark: BookBookmark = {
    id: randomUUID(),
    cfi: input.cfi,
    chapter: input.chapter,
    excerpt: input.excerpt,
    percentage: input.percentage,
    createdAt: Date.now()
  }
  await mutateNotes(bookId, (n) => {
    n.bookmarks.push(bookmark)
  })
  return bookmark
}

export async function removeBookmark(bookId: string, bookmarkId: string): Promise<void> {
  await mutateNotes(bookId, (n) => {
    n.bookmarks = n.bookmarks.filter((b) => b.id !== bookmarkId)
  })
}

/** 新增划线/高亮 */
export async function addAnnotation(
  bookId: string,
  input: AnnotationInput
): Promise<BookAnnotation> {
  const now = Date.now()
  const annotation: BookAnnotation = {
    id: randomUUID(),
    type: input.type,
    cfi: input.cfi,
    text: input.text,
    color: input.color,
    note: input.note,
    percentage: input.percentage,
    createdAt: now,
    updatedAt: now
  }
  await mutateNotes(bookId, (n) => {
    n.annotations.push(annotation)
  })
  return annotation
}

/** 修改划线的颜色/笔记；找不到返回 null */
export async function updateAnnotation(
  bookId: string,
  annotationId: string,
  patch: AnnotationPatch
): Promise<BookAnnotation | null> {
  return mutateNotes(bookId, (n) => {
    const target = n.annotations.find((a) => a.id === annotationId)
    if (!target) return null
    if (patch.color !== undefined) target.color = patch.color
    if (patch.note !== undefined) {
      // 空串视为清空笔记，不保留空字符串字段
      const note = cleanShortText(patch.note, 2000)
      if (note) target.note = note
      else delete target.note
    }
    target.updatedAt = Date.now()
    return { ...target }
  })
}

export async function removeAnnotation(bookId: string, annotationId: string): Promise<void> {
  await mutateNotes(bookId, (n) => {
    n.annotations = n.annotations.filter((a) => a.id !== annotationId)
  })
}
