/** 一本书的元数据（导入时从 EPUB OPF 解析） */
export interface BookMeta {
  /** 书库内唯一 id（用于目录命名与进度索引） */
  id: string
  title: string
  author: string
  /** 导入时间戳 */
  createdAt: number
  /** 最近一次阅读时间戳 */
  lastReadAt?: number
  /**
   * 用户手动标记的「已读完」。
   * undefined = 未标记，由阅读进度自动判定（见 renderer/lib/bookStatus.ts）
   */
  finished?: boolean
  /** 手动标记为已读完的时间戳（finished 为 true 时才有） */
  finishedAt?: number
}

/** 一本书的阅读进度 */
export interface BookProgress {
  /** epub.js 的 CFI 定位（精确到分页） */
  cfi?: string
  /** 0-100 阅读百分比（粗略） */
  percentage: number
  updatedAt: number
  /** 累计阅读时长（秒） */
  readingSeconds?: number
}

/** 书架列表项 = 元数据 + 进度 + 封面是否存在 */
export interface BookListItem extends BookMeta {
  progress?: BookProgress
  hasCover: boolean
}

/** 导入完成后的结果（导入后书架会刷新，这里仅作反馈提示） */
export interface ImportResult {
  book: BookMeta
  /** 源文件名（导入自哪个文件） */
  sourceName: string
}

/** 阅读设置（字号/行距/主题，全局限时生效，MVP 阶段不细分到书） */
export interface ReaderSettings {
  /** 字号：相对 epub.js 默认 100 的百分比（80-160） */
  fontSize: number
  /** 行高倍数（1.4-2.4） */
  lineHeight: number
  theme: 'light' | 'sepia' | 'dark'
}

// ---------------- 书签 / 划线笔记 ----------------

/** 高亮可选颜色（实际色值见 renderer 的 HL_COLORS） */
export type AnnotationColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple'

/**
 * 一条划线/高亮。
 * 注意 text 必须在创建时就从选区抓取存下来：事后对不可见的 section
 * 无法再用 CFI 反查原文（contents.range 只对已渲染的章节有效）。
 */
export interface BookAnnotation {
  id: string
  type: 'highlight' | 'underline'
  /** epub.js CFI Range */
  cfi: string
  /** 划线原文（截断保存） */
  text: string
  color: AnnotationColor
  /** 用户写的笔记 */
  note?: string
  /** 全书百分比（0-100，可选） */
  percentage?: number
  createdAt: number
  updatedAt: number
}

/** 一条书签（只记位置，不往正文里插节点） */
export interface BookBookmark {
  id: string
  cfi: string
  /** 所在章节标题（取自目录） */
  chapter?: string
  /** 当前页开头的文字片段，便于辨认 */
  excerpt?: string
  percentage?: number
  createdAt: number
}

/** 一本书的全部标注，落盘为 <userData>/library/<bookId>/notes.json */
export interface BookNotes {
  version: 1
  bookmarks: BookBookmark[]
  annotations: BookAnnotation[]
}

/** 新建书签的入参（id/createdAt 由主进程生成） */
export interface BookmarkInput {
  cfi: string
  chapter?: string
  excerpt?: string
  percentage?: number
}

/** 新建划线的入参（id/createdAt/updatedAt 由主进程生成） */
export interface AnnotationInput {
  type: 'highlight' | 'underline'
  cfi: string
  text: string
  color: AnnotationColor
  note?: string
  percentage?: number
}

/** 划线的可修改字段（CFI 与原文不允许改，改了就等于另一条划线） */
export interface AnnotationPatch {
  color?: AnnotationColor
  note?: string
}

/** 书籍元数据的可修改字段 */
export interface BookMetaPatch {
  title?: string
  author?: string
}
