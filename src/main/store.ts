import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { BookMeta, BookProgress, ReaderSettings } from '../shared/types'

/**
 * 本地 JSON 持久化层（主进程独占，渲染进程经 IPC 访问）。
 *
 * 目录：<userData>/
 *   library.json  书库元数据 + 进度
 *   settings.json 阅读设置
 *
 * 全部写入原子化（写 .tmp 后 rename），并用一个串行队列避免并发覆盖。
 */

/** 书库文件的磁盘结构 */
export interface LibraryFile {
  version: 1
  books: BookMeta[]
  /** bookId -> 进度 */
  progress: Record<string, BookProgress>
}

export interface SettingsFile {
  version: 1
  reader: ReaderSettings
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  fontSize: 100,
  lineHeight: 1.8,
  theme: 'light'
}

function getDataDir(): string {
  return app.getPath('userData')
}

function libraryPath(): string {
  return join(getDataDir(), 'library.json')
}

function settingsPath(): string {
  return join(getDataDir(), 'settings.json')
}

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(getDataDir(), { recursive: true })
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(file, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

async function writeJson(file: string, data: unknown): Promise<void> {
  await ensureDataDir()
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  // Windows 上 rename 覆盖已存在目标可能失败，先删除再改名
  try {
    await fs.rename(tmp, file)
  } catch {
    await fs.rm(file, { force: true })
    await fs.rename(tmp, file)
  }
}

/** 一个简单的串行任务队列：任何 mutate* 都排队执行，避免读写竞争 */
let writeChain: Promise<unknown> = Promise.resolve()

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = writeChain.then(task, task)
  // 吞掉链上的错误，避免污染后续任务
  writeChain = next.catch(() => undefined)
  return next
}

// ---------------- 书库 ----------------

/** 每次返回新对象：浅拷贝共享常量会让 books 数组被 mutate 原地污染 */
function emptyLibrary(): LibraryFile {
  return { version: 1, books: [], progress: {} }
}

let libraryCache: LibraryFile | null = null

async function getLibrary(): Promise<LibraryFile> {
  if (!libraryCache) {
    await ensureDataDir()
    const loaded = await readJson<LibraryFile | null>(libraryPath(), null)
    libraryCache = loaded
      ? { ...emptyLibrary(), ...loaded, books: loaded.books ?? [], progress: loaded.progress ?? {} }
      : emptyLibrary()
  }
  return libraryCache
}

/** 修改书库并持久化（排他串行）。修改须在 mutate 内同步完成。 */
export function mutateLibrary<T>(mutate: (lib: LibraryFile) => T): Promise<T> {
  return enqueue(async () => {
    const lib = await getLibrary()
    const result = mutate(lib)
    await writeJson(libraryPath(), lib)
    return result
  })
}

export function listBooks(): Promise<BookMeta[]> {
  return enqueue(async () => {
    const lib = await getLibrary()
    return [...lib.books]
  })
}

/** 一次性取回 书籍列表 + 进度表（避免书架加载时逐本排队查进度） */
export interface LibrarySnapshot {
  books: BookMeta[]
  progress: Record<string, BookProgress>
}

export function getLibrarySnapshot(): Promise<LibrarySnapshot> {
  return enqueue(async () => {
    const lib = await getLibrary()
    return { books: [...lib.books], progress: { ...lib.progress } }
  })
}

export function getProgressOf(bookId: string): Promise<BookProgress | undefined> {
  return enqueue(async () => {
    const lib = await getLibrary()
    return lib.progress[bookId]
  })
}

/** 重置内存缓存（测试用） */
export async function resetStoreCache(): Promise<void> {
  libraryCache = null
  settingsCache = null
  await enqueue(async () => undefined)
}

// ---------------- 设置 ----------------

const EMPTY_SETTINGS: SettingsFile = {
  version: 1,
  reader: { ...DEFAULT_READER_SETTINGS }
}
let settingsCache: SettingsFile | null = null

async function getSettingsFile(): Promise<SettingsFile> {
  if (!settingsCache) {
    await ensureDataDir()
    const loaded = await readJson<SettingsFile>(settingsPath(), EMPTY_SETTINGS)
    settingsCache = { ...EMPTY_SETTINGS, ...loaded, reader: { ...DEFAULT_READER_SETTINGS, ...loaded.reader } }
  }
  return settingsCache
}

export function readSettings(): Promise<ReaderSettings> {
  return enqueue(async () => {
    const file = await getSettingsFile()
    return { ...DEFAULT_READER_SETTINGS, ...file.reader }
  })
}

export function updateSettings(patch: Partial<ReaderSettings>): Promise<ReaderSettings> {
  return enqueue(async () => {
    const file = await getSettingsFile()
    file.reader = { ...DEFAULT_READER_SETTINGS, ...file.reader, ...patch }
    await writeJson(settingsPath(), file)
    return { ...file.reader }
  })
}

// 保证目录存在（供主进程启动时调用）
export async function ensureStoreDirs(): Promise<void> {
  await ensureDataDir()
}

// 供 ipc 层 flush 用（如有必要可在关闭时调用）
export async function flushStore(): Promise<void> {
  await writeChain
}

