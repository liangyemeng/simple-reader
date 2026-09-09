/**
 * IPC channel 常量。
 * 主进程与 preload 共用同一份定义，避免手写字符串串号。
 */
export const IPC = {
  /** 弹对话框导入一本书：选文件→复制→解析元数据→返回 ImportResult|null */
  importBook: 'book:import',
  /** 书架列表（含进度），按最近阅读/导入时间倒序 */
  listBooks: 'library:list',
  /** 删除一本书（含文件与进度） */
  deleteBook: 'library:delete',
  /** 读取某本书的 EPUB 字节（ArrayBuffer）供渲染进程交给 epub.js */
  readBook: 'book:read',
  /** 读取某本书封面，返回 dataUrl 或 null */
  getCover: 'book:cover',
  /** 保存阅读进度 */
  saveProgress: 'book:progress:save',
  /** 读取阅读设置 */
  getSettings: 'settings:get',
  /** 保存阅读设置 */
  saveSettings: 'settings:save',
  /** 渲染进程→主进程：阅读器开/关（进入阅读页 true，返回书架 false） */
  setReaderActive: 'reader:setActive',
  /** 主进程→渲染进程：把方向键/翻页键转发为翻页指令，载荷 'next' | 'prev' */
  pageEvent: 'reader:page'
} as const
