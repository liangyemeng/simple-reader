/** 主进程「打开文件对话框」返回的书籍文件信息 */
export interface OpenBookFile {
  /** 文件的绝对路径 */
  path: string
  /** 文件名（含扩展名） */
  name: string
  /** 文件大小（字节） */
  size: number
}
