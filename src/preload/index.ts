import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import { IPC } from '../shared/ipc'
import type {
  AnnotationInput,
  AnnotationPatch,
  BookAnnotation,
  BookBookmark,
  BookListItem,
  BookMeta,
  BookMetaPatch,
  BookNotes,
  BookProgress,
  BookmarkInput,
  ImportResult,
  ReaderSettings
} from '../shared/types'

/**
 * 白名单 API —— 渲染进程唯一能接触主进程能力的入口。
 * 只暴露经过筛选的方法，不透出裸 ipcRenderer / Node API。
 */
const api = {
  /** 弹对话框导入一本 EPUB；取消返回 null */
  importBook: (): Promise<ImportResult | null> => ipcRenderer.invoke(IPC.importBook),

  /** 按本地文件路径导入 EPUB（书架拖拽入口） */
  importBookPath: (filePath: string): Promise<ImportResult | null> =>
    ipcRenderer.invoke(IPC.importBookPath, filePath),

  /** 书架列表（含进度，已排序） */
  listBooks: (): Promise<BookListItem[]> => ipcRenderer.invoke(IPC.listBooks),

  /** 删除一本书 */
  deleteBook: (bookId: string): Promise<void> => ipcRenderer.invoke(IPC.deleteBook, bookId),

  /** 读取某本书字节（交给 epub.js 打开） */
  readBook: (bookId: string): Promise<ArrayBuffer | null> =>
    ipcRenderer.invoke(IPC.readBook, bookId),

  /** 某本书封面 dataUrl；无返回 null */
  getCover: (bookId: string): Promise<string | null> => ipcRenderer.invoke(IPC.getCover, bookId),

  /** 保存阅读进度 */
  saveProgress: (bookId: string, progress: BookProgress): Promise<void> =>
    ipcRenderer.invoke(IPC.saveProgress, bookId, progress),

  /** 读取阅读设置 */
  getSettings: (): Promise<ReaderSettings> => ipcRenderer.invoke(IPC.getSettings),

  /** 更新阅读设置（部分字段） */
  saveSettings: (patch: Partial<ReaderSettings>): Promise<ReaderSettings> =>
    ipcRenderer.invoke(IPC.saveSettings, patch),

  /** 读取某本书的全部书签与划线 */
  listNotes: (bookId: string): Promise<BookNotes> => ipcRenderer.invoke(IPC.listNotes, bookId),

  /** 新增书签；cfi 非法返回 null */
  addBookmark: (bookId: string, input: BookmarkInput): Promise<BookBookmark | null> =>
    ipcRenderer.invoke(IPC.addBookmark, bookId, input),

  /** 删除书签 */
  removeBookmark: (bookId: string, bookmarkId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.removeBookmark, bookId, bookmarkId),

  /** 新增划线/高亮；cfi 或原文非法返回 null */
  addAnnotation: (bookId: string, input: AnnotationInput): Promise<BookAnnotation | null> =>
    ipcRenderer.invoke(IPC.addAnnotation, bookId, input),

  /** 修改划线的颜色或笔记；找不到返回 null */
  updateAnnotation: (
    bookId: string,
    annotationId: string,
    patch: AnnotationPatch
  ): Promise<BookAnnotation | null> =>
    ipcRenderer.invoke(IPC.updateAnnotation, bookId, annotationId, patch),

  /** 删除划线 */
  removeAnnotation: (bookId: string, annotationId: string): Promise<void> =>
    ipcRenderer.invoke(IPC.removeAnnotation, bookId, annotationId),

  /** 修改书名/作者 */
  renameBook: (bookId: string, patch: BookMetaPatch): Promise<BookMeta | null> =>
    ipcRenderer.invoke(IPC.renameBook, bookId, patch),

  /** 标记已读/未读；传 null 清除标记回到按进度自动判定 */
  setBookFinished: (bookId: string, finished: boolean | null): Promise<void> =>
    ipcRenderer.invoke(IPC.setBookFinished, bookId, finished),

  /** 汇报阅读器开/关：开时主进程才把方向键转成翻页指令 */
  setReaderActive: (active: boolean): void => {
    ipcRenderer.send(IPC.setReaderActive, active === true)
  },

  /** 订阅主进程转发的翻页指令；返回取消订阅函数 */
  onPage: (callback: (action: 'next' | 'prev') => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, action: unknown): void => {
      if (action === 'next' || action === 'prev') callback(action)
    }
    ipcRenderer.on(IPC.pageEvent, listener)
    return () => {
      ipcRenderer.removeListener(IPC.pageEvent, listener)
    }
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[preload] 暴露 window.api 失败：', error)
  }
} else {
  // 理论上不会走到（contextIsolation 默认开启），兜底使用
  // @ts-ignore 类型声明见 index.d.ts
  window.api = api
}
