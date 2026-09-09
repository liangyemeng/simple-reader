/**
 * IPC channel 常量。
 * 主进程与 preload 共用同一份定义，避免手写字符串串号。
 */
export const IPC = {
  /** 弹出原生文件对话框，选择一本 EPUB（handle → OpenBookFile | null） */
  openBookDialog: 'dialog:open-book'
} as const
