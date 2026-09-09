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
}

/** 一本书的阅读进度 */
export interface BookProgress {
  /** epub.js 的 CFI 定位（精确到分页） */
  cfi?: string
  /** 0-100 阅读百分比（粗略） */
  percentage: number
  updatedAt: number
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
