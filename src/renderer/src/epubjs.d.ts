/**
 * epub.js 无官方类型，这里声明本项目用到的 API 子集（保持宽松）。
 *
 * 注意：本文件是 **ambient module 声明**，会遮蔽 npm 包自带的 types/，
 * 所以凡是用到的 API 都得在这里补上，否则 typecheck 直接报「属性不存在」。
 * 声明均按 0.3.93 的**实际实现**写（官方 .d.ts 有若干处与实现不符，
 * 例如 annotations.remove 的参数顺序、highlight 的返回值，见下）。
 */
declare module 'epubjs' {
  export interface NavItem {
    id: string
    href: string
    label: string
    subitems?: NavItem[]
    parent?: string | NavItem
  }

  export interface Navigation {
    toc: NavItem[]
    [key: string]: unknown
  }

  export interface EpubLocations {
    generate(charsPerPage: number): Promise<unknown>
    percentageFromCfi(cfi: string): number
  cfiFromPercentage(percentage: number): string
    length?: number
  }

  /** 一章的内容容器（epub.js 的 Contents，随 section 渲染而建/销） */
  export interface EpubContents {
    /** 该章 body 元素 */
    content: Element
    document: Document
    window: Window
    sectionIndex: number
    /** CFI Range → DOM Range；**解析不到时返回 undefined，必须判空** */
    range(cfiRange: string, ignoreClass?: string): Range | undefined
    cfiFromRange(range: Range, ignoreClass?: string): string
    width(): number
    height(): number
  }

  /** 一次全文检索命中（section.search() 的返回项） */
  export interface EpubSearchResult {
    cfi: string
    excerpt: string
  }

  export interface EpubSection {
    index: number
    href: string
    cfiBase: string
    /** 已加载时是该章的 XML 文档（由 load 填充、unload 清空） */
    document?: Document
    load(request?: unknown): Promise<unknown>
    unload(): void
    /** Range → 本书 CFI */
    cfiFromRange(range: Range): string
    /** 只在单个文本节点内匹配，会漏掉跨 <em>/<strong> 的命中 */
    find(query: string): EpubSearchResult[]
    /** 拼接最多 maxSeqEle 个连续文本节点后再匹配，**全文搜索应当用这个** */
    search(query: string, maxSeqEle?: number): EpubSearchResult[]
  }

  export interface EpubSpine {
    length: number
    get(target: number | string): EpubSection | null
    first(): EpubSection | null
    last(): EpubSection | null
    each(callback: (section: EpubSection, index: number) => void): void
  }

  export interface EpubBook {
    ready: Promise<void>
    loaded: {
      navigation: Promise<Navigation>
      metadata: Promise<Record<string, unknown>>
      cover: Promise<string | null>
    }
    locations: EpubLocations
    spine: EpubSpine
    /**
     * 按路径加载资源（内部走 archive/JSZip）。
     * Section.load() 需要把它当 request 传进去，否则会退化成对 url 发 XHR。
     */
    load(path: string): Promise<unknown>
    renderTo(element: Element, options?: Record<string, unknown>): EpubRendition
    destroy(): void
  }

  export interface EpubTheme {
    register(name: string, style: Record<string, Record<string, string | number>>): void
    select(name: string): void
    fontSize(size: string | number): void
  }

  export interface EpubLocationInfo {
    start: { cfi: string; href?: string; percentage?: number; [key: string]: unknown }
    end?: { cfi: string; [key: string]: unknown }
    [key: string]: unknown
  }

  /**
   * 标注 API。入口只有 rendition.annotations（Rendition 上没有 highlight/remove 方法）。
   *
   * styles **不是 CSS 而是 SVG 呈现属性**，最终会落到 marks-pane 的 <rect> 上；
   * epub.js 的默认值是 { fill:'yellow', 'fill-opacity':'0.3', 'mix-blend-mode':'multiply' }。
   */
  export interface EpubAnnotationStyles {
    fill?: string
    'fill-opacity'?: string | number
    'mix-blend-mode'?: string
    [key: string]: string | number | undefined
  }

  /** highlight/underline 的返回值（官方 .d.ts 声明为 void，实际返回该对象） */
  export interface EpubAnnotationHandle {
    type: string
    cfiRange: string
    data?: Record<string, unknown>
    mark?: { element?: Element }
  }

  export interface EpubAnnotations {
    /** 返回值按实际实现声明为 handle，官方 .d.ts 写成 void */
    add(
      type: string,
      cfiRange: string,
      data?: Record<string, unknown>,
      cb?: () => void,
      className?: string,
      styles?: EpubAnnotationStyles
    ): EpubAnnotationHandle
    highlight(
      cfiRange: string,
      data?: Record<string, unknown>,
      cb?: () => void,
      className?: string,
      styles?: EpubAnnotationStyles
    ): EpubAnnotationHandle
    underline(
      cfiRange: string,
      data?: Record<string, unknown>,
      cb?: () => void,
      className?: string,
      styles?: EpubAnnotationStyles
    ): EpubAnnotationHandle
    mark(
      cfiRange: string,
      data?: Record<string, unknown>,
      cb?: () => void
    ): EpubAnnotationHandle
    /**
     * 删除标注。**参数顺序是 (cfiRange, type)**，且 type 不匹配时**静默失败**，
     * 所以 type 必须从记录里取，不能硬编码。
     */
    remove(cfiRange: string, type: string): void
  }

  /** 一个已渲染的章节视图（rendition.views() 的返回项） */
  export interface EpubView {
    index: number
    contents?: EpubContents
    /** 重排后需要 render() 才能让标注矩形跟上新位置 */
    pane?: { render(): void }
  }

  export interface EpubRendition {
    book: EpubBook
    themes: EpubTheme
    annotations: EpubAnnotations
    display(target?: string): Promise<unknown>
    next(): Promise<unknown>
    prev(): Promise<unknown>
    destroy(): void
    /** 当前可见的 Contents 列表（用于取正文文字） */
    getContents(): EpubContents[]
    /** 当前已渲染的视图列表 */
    views(): EpubView[]
    /** CFI → DOM Range；**只对当前可见的 section 有效**，不可见时返回 undefined */
    getRange(cfi: string, ignoreClass?: string): Range | undefined
    /** 文本选中（contents.js 有 250ms 防抖后才触发） */
    on(type: 'selected', cb: (cfiRange: string, contents: EpubContents) => void): void
    /** 点击已有标注；data 即当初 highlight() 传入的对象 */
    on(
      type: 'markClicked',
      cb: (cfiRange: string, data: Record<string, unknown>, contents: EpubContents) => void
    ): void
    /** iframe 内的 DOM 事件（click/mouseup/... 见 epub.js 的 DOM_EVENTS） */
    on(type: 'click' | 'mouseup' | 'mousedown', cb: (e: MouseEvent, contents: EpubContents) => void): void
    on(type: 'relocated', cb: (location: EpubLocationInfo) => void): void
    on(type: string, cb: (...args: never[]) => void): void
    off(type: string, cb?: (location: EpubLocationInfo) => void): void
  }

  /**
   * CFI 工具类（运行时由 epubjs 具名导出）。
   * 用于取 spinePos（判断标注属于第几章）与 compare（按书中顺序排序）。
   */
  export class EpubCFI {
    constructor(input?: string | Range | Node, base?: string, ignoreClass?: string)
    static isCfiString(str: unknown): boolean
    spinePos: number
    compare(a: string | EpubCFI, b: string | EpubCFI): number
    toRange(doc?: Document, ignoreClass?: string): Range | undefined
  }

  export default function ePub(
    input: ArrayBuffer | ArrayBufferView | string,
    options?: Record<string, unknown>
  ): EpubBook
}
