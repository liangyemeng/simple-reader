/**
 * IPC channel 常量。
 * 主进程与 preload 共用同一份定义，避免手写字符串串号。
 */
export const IPC = {
  /** 弹对话框导入一本书：选文件→复制→解析元数据→返回 ImportResult|null */
  importBook: 'book:import',
  /** 按已校验的本地路径导入一本 EPUB（拖拽入口） */
  importBookPath: 'book:import:path',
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
  /** 读取某本书的全部书签与划线 */
  listNotes: 'book:notes:list',
  /** 新增书签（返回带 id 的记录） */
  addBookmark: 'book:notes:bookmark:add',
  /** 删除书签 */
  removeBookmark: 'book:notes:bookmark:remove',
  /** 新增划线/高亮（返回带 id 的记录） */
  addAnnotation: 'book:notes:annotation:add',
  /** 修改划线的颜色或笔记 */
  updateAnnotation: 'book:notes:annotation:update',
  /** 删除划线 */
  removeAnnotation: 'book:notes:annotation:remove',
  /** 修改书名/作者 */
  renameBook: 'library:rename',
  /** 标记已读/未读；传 null 则清除标记，回到按进度自动判定 */
  setBookFinished: 'library:setFinished',
  /** 渲染进程→主进程：阅读器开/关（进入阅读页 true，返回书架 false） */
  setReaderActive: 'reader:setActive',
  /** 主进程→渲染进程：把方向键/翻页键转发为翻页指令，载荷 'next' | 'prev' */
  pageEvent: 'reader:page'
} as const
