/**
 * epub.js 无官方类型，这里声明 MVP 用到的 API 子集（保持宽松）。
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
    length?: number
  }

  export interface EpubBook {
    ready: Promise<void>
    loaded: {
      navigation: Promise<Navigation>
      metadata: Promise<Record<string, unknown>>
      cover: Promise<string | null>
    }
    locations: EpubLocations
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

  export interface EpubRendition {
    book: EpubBook
    themes: EpubTheme
    display(target?: string): Promise<unknown>
    next(): Promise<unknown>
    prev(): Promise<unknown>
    on(type: string, cb: (location: EpubLocationInfo) => void): void
    off(type: string, cb?: (location: EpubLocationInfo) => void): void
    destroy(): void
  }

  export default function ePub(
    input: ArrayBuffer | ArrayBufferView | string,
    options?: Record<string, unknown>
  ): EpubBook
}
