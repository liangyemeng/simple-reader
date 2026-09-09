import type { OpenBookFile } from '../shared/types'

declare global {
  interface Window {
    /** 主进程暴露的白名单 API（实现见 preload/index.ts） */
    api: {
      /** 弹原生对话框选择一本 EPUB；取消返回 null */
      openBookDialog: () => Promise<OpenBookFile | null>
    }
  }
}

export {}
