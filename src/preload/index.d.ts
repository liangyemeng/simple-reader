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

declare global {
  interface Window {
    /** 主进程暴露的白名单 API（实现见 preload/index.ts） */
    api: {
      /** 弹对话框导入一本 EPUB；取消返回 null */
      importBook: () => Promise<ImportResult | null>
      /** 按本地文件路径导入 EPUB（书架拖拽入口） */
      importBookPath: (filePath: string) => Promise<ImportResult | null>
      /** 书架列表（含进度，已排序） */
      listBooks: () => Promise<BookListItem[]>
      /** 删除一本书 */
      deleteBook: (bookId: string) => Promise<void>
      /** 读取某本书字节（交给 epub.js 打开） */
      readBook: (bookId: string) => Promise<ArrayBuffer | null>
      /** 某本书封面 dataUrl；无返回 null */
      getCover: (bookId: string) => Promise<string | null>
      /** 保存阅读进度 */
      saveProgress: (bookId: string, progress: BookProgress) => Promise<void>
      /** 读取阅读设置 */
      getSettings: () => Promise<ReaderSettings>
      /** 更新阅读设置（部分字段） */
      saveSettings: (patch: Partial<ReaderSettings>) => Promise<ReaderSettings>
      /** 读取某本书的全部书签与划线 */
      listNotes: (bookId: string) => Promise<BookNotes>
      /** 新增书签；cfi 非法返回 null */
      addBookmark: (bookId: string, input: BookmarkInput) => Promise<BookBookmark | null>
      /** 删除书签 */
      removeBookmark: (bookId: string, bookmarkId: string) => Promise<void>
      /** 新增划线/高亮；cfi 或原文非法返回 null */
      addAnnotation: (bookId: string, input: AnnotationInput) => Promise<BookAnnotation | null>
      /** 修改划线的颜色或笔记；找不到返回 null */
      updateAnnotation: (
        bookId: string,
        annotationId: string,
        patch: AnnotationPatch
      ) => Promise<BookAnnotation | null>
      /** 删除划线 */
      removeAnnotation: (bookId: string, annotationId: string) => Promise<void>
      /** 修改书名/作者 */
      renameBook: (bookId: string, patch: BookMetaPatch) => Promise<BookMeta | null>
      /** 标记已读/未读；传 null 清除标记回到按进度自动判定 */
      setBookFinished: (bookId: string, finished: boolean | null) => Promise<void>
      /** 汇报阅读器开/关：开时主进程才把方向键转成翻页指令 */
      setReaderActive: (active: boolean) => void
      /** 订阅主进程转发的翻页指令；返回取消订阅函数 */
      onPage: (callback: (action: 'next' | 'prev') => void) => () => void
    }
  }
}

export {}
