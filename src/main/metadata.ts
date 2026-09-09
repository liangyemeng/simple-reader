import { promises as fs } from 'node:fs'
import { basename, extname, posix } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import JSZip from 'jszip'

/**
 * 用 jszip 直接解包 EPUB（zip），读取 container.xml → OPF，
 * 提取标题、作者与封面图。不依赖 epub.js（它运行在渲染进程）。
 */

export interface EpubParseResult {
  title: string
  author: string
  /** 封面文件字节（可能为 null） */
  coverBytes: Buffer | null
  /** 封面扩展名（不含点，如 jpg） */
  coverExt: string
}

const OPF_MIME = 'application/oebps-package+xml'

/** XML 属性/标签名规整：去掉命名空间前缀、记录属性 @_ 形式 */
function parseXml(xml: string): Record<string, unknown> {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    parseTagValue: false,
    trimValues: true
  })
  return parser.parse(xml) as Record<string, unknown>
}

function pick(obj: unknown): Record<string, unknown> {
  return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : {}
}

/** 数组归一：返回 T[] */
function asArray<T>(v: T | T[] | undefined | null): T[] {
  if (Array.isArray(v)) return v
  return v == null ? [] : [v]
}

function firstOf<T>(v: T | T[] | undefined | null): T | null {
  if (Array.isArray(v)) return v[0] ?? null
  return v ?? null
}

function textOf(node: unknown): string {
  const first = firstOf(node)
  if (first == null) return ''
  if (typeof first === 'string') return first
  const obj = pick(first)
  return typeof obj['#text'] === 'string' ? obj['#text'] : ''
}

function normalizeZipPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '')
}

const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/avif': 'avif'
}

/**
 * 解析一个 .epub 文件，返回标题 / 作者 / 封面。
 * 解析尽量宽容：任何一步失败都回退到“仅文件名标题”，不影响导入。
 */
export async function parseEpub(filePath: string): Promise<EpubParseResult> {
  const empty = { title: basename(filePath).replace(/\.epub$/i, ''), author: '', coverBytes: null, coverExt: '' }
  let zip: JSZip
  try {
    const buffer = await fs.readFile(filePath)
    zip = await JSZip.loadAsync(buffer)
  } catch {
    return empty
  }

  // 1. container.xml → OPF 路径
  const containerEntry = zip.file('META-INF/container.xml')
  if (!containerEntry) return empty

  let opfPath = ''
  try {
    const container = parseXml(await containerEntry.async('string'))
    const rootfiles = pick(firstOf(pick(firstOf(container['container']))['rootfiles']))
    const rootfile = firstOf(rootfiles['rootfile'])
    const rf = pick(rootfile)
    if (String(rf['@_media-type'] ?? '') === OPF_MIME) {
      opfPath = normalizeZipPath(String(rf['@_full-path'] ?? ''))
    }
  } catch {
    return empty
  }

  const opfEntry = opfPath ? zip.file(opfPath) : null
  if (!opfEntry) return empty

  // 2. 解析 OPF（对标签做了 removeNSPrefix，故 dc:title 取 title / creator）
  let packageNode: Record<string, unknown>
  try {
    const opf = parseXml(await opfEntry.async('string'))
    packageNode = pick(firstOf(opf['package']))
  } catch {
    return empty
  }

  const metadata = pick(firstOf(packageNode['metadata']))
  const title = textOf(firstOf(metadata['title'])) || empty.title
  const author = textOf(firstOf(metadata['creator']))

  // 3. 定位封面：优先 <meta name="cover" content="manifestId">，其次 properties="cover-image"，最后首个图片项
  const manifest = pick(firstOf(packageNode['manifest']))
  const items = asArray(manifest['item']).map(pick)

  const byId = new Map<string, Record<string, unknown>>()
  for (const item of items) {
    const id = String(item['@_id'] ?? '')
    if (id) byId.set(id, item)
  }

  let coverItem: Record<string, unknown> | undefined
  const metas = asArray(metadata['meta'])
  for (const meta of metas) {
    const m = pick(meta)
    if (String(m['@_name'] ?? '') === 'cover') {
      coverItem = byId.get(String(m['@_content'] ?? ''))
      break
    }
  }
  if (!coverItem) {
    coverItem = items.find((it) =>
      String(it['@_properties'] ?? '').split(/\s+/).includes('cover-image')
    )
  }
  if (!coverItem) {
    coverItem = items.find((it) => String(it['@_media-type'] ?? '').startsWith('image/'))
  }

  if (coverItem) {
    const rawHref = String(coverItem['@_href'] ?? '')
    let href = rawHref.split('#')[0]
    try {
      href = decodeURIComponent(href)
    } catch {
      /* 保留原始 */
    }
    const opfDir = posix.dirname(opfPath)
    const target = normalizeZipPath(opfDir === '.' ? href : posix.join(opfDir, href))
    const entry = zip.file(target)
    if (entry) {
      const mime = String(coverItem['@_media-type'] ?? '')
      const ext = MIME_EXT[mime] || extname(href).replace(/^\./, '') || 'jpg'
      try {
        return {
          title,
          author,
          coverBytes: await entry.async('nodebuffer'),
          coverExt: ext
        }
      } catch {
        /* 读取失败视为无封面 */
      }
    }
  }

  return { title, author, coverBytes: null, coverExt: '' }
}
