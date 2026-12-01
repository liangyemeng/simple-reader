import { dialog, ipcMain, BrowserWindow } from 'electron'
import { stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { IPC } from '../shared/ipc'
import type {
  BookAnnotation,
  BookBookmark,
  BookListItem,
  BookMeta,
  BookNotes,
  BookProgress,
  ImportResult,
  ReaderSettings
} from '../shared/types'
import {
  deleteBook,
  getCoverDataUrl,
  importBook,
  listLibraryItems,
  readBookBytes,
  renameBook,
  saveBookProgress,
  setBookFinished
} from './library'
import {
  addAnnotation,
  addBookmark,
  readNotes,
  removeAnnotation,
  removeBookmark,
  updateAnnotation
} from './notes'
import { readSettings, updateSettings } from './store'
import {
  cleanAnnotationInput,
  cleanAnnotationPatch,
  cleanBookmarkInput,
  cleanBookMetaPatch,
  isValidBookId,
  isValidNoteId
} from './validate'

/**
 * 弹原生文件对话框选择一本 EPUB，取消返回 null。
 */
async function pickBookFile(win: BrowserWindow): Promise<string | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '导入电子书',
    buttonLabel: '导入',
    properties: ['openFile'],
    filters: [{ name: 'EPUB 电子书', extensions: ['epub'] }]
  })
  if (canceled || filePaths.length === 0) return null
  return filePaths[0]
}

/** Buffer → 干净的 ArrayBuffer（结构化克隆传给渲染进程） */
function toArrayBuffer(buf: Buffer): ArrayBuffer {
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
}

// 阅读器是否在前台：进入阅读页时由渲染进程置 true（用于翻页键拦截）
let readerActive = false

// 空格键在 Electron before-input-event 里可能是 ' ' 或 'Spacebar'
const NEXT_KEYS = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Spacebar'])
const PREV_KEYS = new Set(['ArrowLeft', 'ArrowUp', 'PageUp'])

/**
 * 阅读器翻页键拦截。
 * epub.js 的正文渲染在 <iframe> 里，焦点一旦进入 iframe，
 * 渲染进程 window/document 上的 keydown 就收不到方向键了。
 * 因此改在主进程 before-input-event（浏览器输入管线、与 iframe 焦点无关）拦截，
 * 再转发给渲染进程调用 rendition.next()/prev()。
 */
export function installPagingKeyIntercept(win: BrowserWindow): void {
  win.webContents.on('before-input-event', (_event, input) => {
    if (!readerActive) return
    if (input.type !== 'keyDown') return
    // 带修饰键（Shift/选择文本、Ctrl/Alt 快捷键等）不当作翻页
    if (input.control || input.meta || input.alt || input.shift) return

    let action: 'next' | 'prev' | null = null
    if (NEXT_KEYS.has(input.key)) action = 'next'
    else if (PREV_KEYS.has(input.key)) action = 'prev'
    if (!action) return

    win.webContents.send(IPC.pageEvent, action)
  })
}

export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  // 渲染进程汇报阅读器开关状态（决定是否拦截方向键）
  ipcMain.on(IPC.setReaderActive, (_event, open: unknown) => {
    readerActive = open === true
  })

  ipcMain.handle(IPC.importBook, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender) ?? getWindow()
    if (!win) return null
    const filePath = await pickBookFile(win)
    if (!filePath) return null

    await stat(filePath)
    const sourceName = basename(filePath)

    const book = await importBook(filePath)
    return { book, sourceName } satisfies ImportResult
  })

  ipcMain.handle(IPC.importBookPath, async (_event, rawPath: unknown): Promise<ImportResult | null> => {
    if (typeof rawPath !== 'string' || !rawPath.trim() || extname(rawPath).toLowerCase() !== '.epub') {
      return null
    }
    const filePath = rawPath.trim()
    const info = await stat(filePath)
    if (!info.isFile()) return null
    const book = await importBook(filePath)
    return { book, sourceName: basename(filePath) }
  })

  ipcMain.handle(IPC.listBooks, async (): Promise<BookListItem[]> => {
    return listLibraryItems()
  })

  ipcMain.handle(IPC.deleteBook, async (_event, bookId: string): Promise<void> => {
    if (!isValidBookId(bookId)) return
    await deleteBook(bookId)
  })

  ipcMain.handle(IPC.readBook, async (_event, bookId: string): Promise<ArrayBuffer | null> => {
    if (!isValidBookId(bookId)) return null
    const buf = await readBookBytes(bookId)
    return toArrayBuffer(buf)
  })

  ipcMain.handle(IPC.getCover, async (_event, bookId: string): Promise<string | null> => {
    if (!isValidBookId(bookId)) return null
    return getCoverDataUrl(bookId)
  })

  ipcMain.handle(
    IPC.saveProgress,
    async (_event, bookId: string, progress: BookProgress): Promise<void> => {
      if (!isValidBookId(bookId)) return
      const p: BookProgress = {
        cfi: typeof progress?.cfi === 'string' ? progress.cfi : undefined,
        percentage: Number.isFinite(progress?.percentage) ? progress.percentage : 0,
        updatedAt: Number.isFinite(progress?.updatedAt) ? progress.updatedAt : Date.now(),
        readingSeconds: Number.isFinite(progress?.readingSeconds)
          ? Math.max(0, Math.floor(progress.readingSeconds!))
          : 0
      }
      await saveBookProgress(bookId, p)
    }
  )

  ipcMain.handle(IPC.getSettings, async (): Promise<ReaderSettings> => {
    return readSettings()
  })

  ipcMain.handle(IPC.saveSettings, async (_event, patch: Partial<ReaderSettings>) => {
    const safe: Partial<ReaderSettings> = {}
    if (typeof patch?.fontSize === 'number' && Number.isFinite(patch.fontSize)) {
      safe.fontSize = Math.min(160, Math.max(70, patch.fontSize))
    }
    if (typeof patch?.lineHeight === 'number' && Number.isFinite(patch.lineHeight)) {
      safe.lineHeight = Math.min(2.4, Math.max(1.3, patch.lineHeight))
    }
    if (patch?.theme === 'light' || patch?.theme === 'sepia' || patch?.theme === 'dark') {
      safe.theme = patch.theme
    }
    return updateSettings(safe)
  })

  // ---------------- 书签 / 划线笔记 ----------------

  ipcMain.handle(IPC.listNotes, async (_event, bookId: string): Promise<BookNotes> => {
    if (!isValidBookId(bookId)) return { version: 1, bookmarks: [], annotations: [] }
    return readNotes(bookId)
  })

  ipcMain.handle(
    IPC.addBookmark,
    async (_event, bookId: string, input: unknown): Promise<BookBookmark | null> => {
      if (!isValidBookId(bookId)) return null
      const clean = cleanBookmarkInput(input)
      if (!clean) return null
      return addBookmark(bookId, clean)
    }
  )

  ipcMain.handle(
    IPC.removeBookmark,
    async (_event, bookId: string, bookmarkId: string): Promise<void> => {
      if (!isValidBookId(bookId) || !isValidNoteId(bookmarkId)) return
      await removeBookmark(bookId, bookmarkId)
    }
  )

  ipcMain.handle(
    IPC.addAnnotation,
    async (_event, bookId: string, input: unknown): Promise<BookAnnotation | null> => {
      if (!isValidBookId(bookId)) return null
      const clean = cleanAnnotationInput(input)
      if (!clean) return null
      return addAnnotation(bookId, clean)
    }
  )

  ipcMain.handle(
    IPC.updateAnnotation,
    async (
      _event,
      bookId: string,
      annotationId: string,
      patch: unknown
    ): Promise<BookAnnotation | null> => {
      if (!isValidBookId(bookId) || !isValidNoteId(annotationId)) return null
      const clean = cleanAnnotationPatch(patch)
      if (!clean) return null
      return updateAnnotation(bookId, annotationId, clean)
    }
  )

  ipcMain.handle(
    IPC.removeAnnotation,
    async (_event, bookId: string, annotationId: string): Promise<void> => {
      if (!isValidBookId(bookId) || !isValidNoteId(annotationId)) return
      await removeAnnotation(bookId, annotationId)
    }
  )

  // ---------------- 书架：改名 / 标记已读 ----------------

  ipcMain.handle(
    IPC.renameBook,
    async (_event, bookId: string, patch: unknown): Promise<BookMeta | null> => {
      if (!isValidBookId(bookId)) return null
      const clean = cleanBookMetaPatch(patch)
      if (!clean) return null
      return renameBook(bookId, clean)
    }
  )

  ipcMain.handle(
    IPC.setBookFinished,
    async (_event, bookId: string, finished: unknown): Promise<void> => {
      if (!isValidBookId(bookId)) return
      if (finished === true || finished === false || finished === null) {
        await setBookFinished(bookId, finished)
      }
    }
  )
}
