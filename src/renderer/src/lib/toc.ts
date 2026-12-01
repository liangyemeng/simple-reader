import type { NavItem } from 'epubjs'

function tocFile(href: string): string {
  const withoutHash = href.split('#')[0]
  return (withoutHash.split('/').pop() ?? withoutHash).toLowerCase()
}

/** 判断两个 EPUB href 是否指向同一份章节文件，忽略路径和锚点差异。 */
export function tocHrefMatches(itemHref: string, currentHref: string): boolean {
  return tocFile(itemHref) === tocFile(currentHref)
}

/** 找到当前章节对应的目录项，供高亮和自动定位使用。 */
export function findTocItem(items: NavItem[], href: string): NavItem | null {
  for (const item of items) {
    if (item.href && tocHrefMatches(item.href, href)) return item
    if (item.subitems) {
      const nested = findTocItem(item.subitems, href)
      if (nested) return nested
    }
  }
  return null
}

/**
 * 从目录里反查某个 href 所属的章节标题。
 *
 * epub.js 的 relocated 事件给的是 section 的 href（如 `chapter2.xhtml`），
 * 而目录项里的 href 可能带路径或锚点（如 `OEBPS/chapter2.xhtml#s1`），
 * 所以用「按文件名后缀匹配」这种宽松比较。
 */
export function findTocLabel(items: NavItem[], href: string): string | null {
  const file = tocFile(href)
  for (const item of items) {
    if (item.href) {
      if (tocFile(item.href) === file) return item.label
    }
    if (item.subitems) {
      const sub = findTocLabel(item.subitems, href)
      if (sub) return sub
    }
  }
  return null
}
