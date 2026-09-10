import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { BookListItem, BookMeta, BookMetaPatch, BookProgress } from '../shared/types'
import { parseEpub } from './metadata'
import { getLibrarySnapshot, mutateLibrary } from './store'

/**
 * 书库领域层：书籍文件的存储编排（复制/删除/读取）与元数据落库。
 * 目录约定：<userData>/library/<bookId>/
 *   book.epub     书籍副本
 *   cover.<ext>   封面图（可选）
 */

function libraryRootDir(): string {
  return join(app.getPath('userData'), 'library')
}

export function getBookDir(bookId: string): string {
  return join(libraryRootDir(), bookId)
}

/** 一本书的封面文件名（如 cover.jpg）；无则 null */
async function findCoverFile(bookDir: string): Promise<string | null> {
  try {
    const names = await fs.readdir(bookDir)
    return names.find((n) => /^cover\.[a-z0-9]+$/i.test(n)) ?? null
  } catch {
    return null
  }
}

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif'
}

function extToMime(ext: string): string {
  return EXT_MIME[ext.toLowerCase()] ?? 'application/octet-stream'
}

/**
 * 导入一本书：复制到书库 → 解析元数据/封面 → 写回 library.json。
 */
export async function importBook(sourcePath: string): Promise<BookMeta> {
  const id = randomUUID()
  const bookDir = getBookDir(id)
  await fs.mkdir(bookDir, { recursive: true })

  const target = join(bookDir, 'book.epub')
  await fs.copyFile(sourcePath, target)

  const { title, author, coverBytes, coverExt } = await parseEpub(target)

  if (coverBytes && coverBytes.byteLength > 0) {
    const safeExt = /^[a-z0-9]{1,6}$/i.test(coverExt) ? coverExt.toLowerCase() : 'jpg'
    try {
      await fs.writeFile(join(bookDir, `cover.${safeExt}`), coverBytes)
    } catch {
      /* 封面写入失败不阻塞导入 */
    }
  }

  const meta: BookMeta = { id, title, author, createdAt: Date.now() }
  await mutateLibrary((lib) => {
    lib.books.push(meta)
  })
  return meta
}

/** 书架列表项：元数据 + 进度 + 是否有封面；按 最近阅读/导入 倒序 */
export async function listLibraryItems(): Promise<BookListItem[]> {
  const { books, progress } = await getLibrarySnapshot()
  const items = await Promise.all(
    books.map(async (book) => ({
      ...book,
      hasCover: (await findCoverFile(getBookDir(book.id))) != null,
      progress: progress[book.id]
    }))
  )
  return items.sort((a, b) => (b.lastReadAt ?? b.createdAt) - (a.lastReadAt ?? a.createdAt))
}

/** 删除一本书（目录 + 元数据 + 进度） */
export async function deleteBook(bookId: string): Promise<void> {
  await fs.rm(getBookDir(bookId), { recursive: true, force: true })
  await mutateLibrary((lib) => {
    lib.books = lib.books.filter((b) => b.id !== bookId)
    delete lib.progress[bookId]
  })
}

/** 修改书名/作者（只动 library.json，不碰 EPUB 文件本身） */
export async function renameBook(
  bookId: string,
  patch: BookMetaPatch
): Promise<BookMeta | null> {
  return mutateLibrary((lib) => {
    const book = lib.books.find((b) => b.id === bookId)
    if (!book) return null
    if (patch.title !== undefined) book.title = patch.title
    if (patch.author !== undefined) book.author = patch.author
    return { ...book }
  })
}

/**
 * 手动标记已读/未读。
 * finished=true  → 置 finished 并记 finishedAt
 * finished=false → 置 finished=false（表示「用户说还没读完」，优先于进度判定）
 * finished=null  → 清除字段，回到按进度自动判定
 */
export async function setBookFinished(
  bookId: string,
  finished: boolean | null
): Promise<void> {
  await mutateLibrary((lib) => {
    const book = lib.books.find((b) => b.id === bookId)
    if (!book) return
    if (finished === null) {
      delete book.finished
      delete book.finishedAt
      return
    }
    book.finished = finished
    if (finished) book.finishedAt = Date.now()
    else delete book.finishedAt
  })
}

/** 读取书籍副本的字节（供渲染进程交给 epub.js） */
export async function readBookBytes(bookId: string): Promise<Buffer> {
  return fs.readFile(join(getBookDir(bookId), 'book.epub'))
}

/** 封面 → dataUrl；无封面返回 null */
export async function getCoverDataUrl(bookId: string): Promise<string | null> {
  const bookDir = getBookDir(bookId)
  const coverName = await findCoverFile(bookDir)
  if (!coverName) return null
  try {
    const bytes = await fs.readFile(join(bookDir, coverName))
    const ext = coverName.replace(/^cover\./, '')
    return `data:${extToMime(ext)};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

/** 保存一本书的阅读进度（同时刷新 lastReadAt） */
export async function saveBookProgress(bookId: string, progress: BookProgress): Promise<void> {
  await mutateLibrary((lib) => {
    lib.progress[bookId] = progress
    const book = lib.books.find((b) => b.id === bookId)
    if (book) book.lastReadAt = progress.updatedAt
  })
}

/** 确保书库目录存在（启动时调用） */
export async function ensureLibraryDirs(): Promise<void> {
  await fs.mkdir(libraryRootDir(), { recursive: true })
}
