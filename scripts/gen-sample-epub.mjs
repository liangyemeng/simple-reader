// 生成一本最小的、可阅读的测试 EPUB（中文、带封面、三章）。
// 用法：node scripts/gen-sample-epub.mjs [输出路径]
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import JSZip from 'jszip'

const outPath = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'sample.epub')

// 1x1 红色 PNG
const COVER_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

const zip = new JSZip()
// mimetype 需第一项且不压缩
zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' })

zip.file(
  'META-INF/container.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
)

zip.file(
  'OEBPS/content.opf',
  `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>测试电子书：时间之河</dc:title>
    <dc:creator>测试作者</dc:creator>
    <dc:language>zh-CN</dc:language>
    <dc:identifier id="uid">urn:uuid:11111111-2222-3333-4444-555555555555</dc:identifier>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="cover-img" href="images/cover.png" media-type="image/png"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="chapter3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
</package>`
)

zip.file(
  'OEBPS/toc.ncx',
  `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="urn:uuid:11111111-2222-3333-4444-555555555555"/></head>
  <docTitle><text>时间之河</text></docTitle>
  <navMap>
    <navPoint id="n1" playOrder="1"><navLabel><text>第一章 起点</text></navLabel><content src="chapter1.xhtml"/></navPoint>
    <navPoint id="n2" playOrder="2"><navLabel><text>第二章 湍流</text></navLabel><content src="chapter2.xhtml"/></navPoint>
    <navPoint id="n3" playOrder="3"><navLabel><text>第三章 尽头</text></navLabel><content src="chapter3.xhtml"/></navPoint>
  </navMap>
</ncx>`
)

zip.file('OEBPS/images/cover.png', COVER_PNG)

function chapter(title, paras) {
  const body = [
    `<h1>${title}</h1>`,
    ...paras.map((p) => `<p>${p}</p>`)
  ].join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN">
<head><title>${title}</title></head>
<body>${body}</body>
</html>`
}

const longPara = (txt, n) => new Array(n).fill(txt).join('')

zip.file(
  'OEBPS/chapter1.xhtml',
  chapter(
    '第一章 起点',
    [
      '河水从云层深处流下来的时候，所有人都以为那只是光的幻象。',
      longPara('风从山谷穿过，在古老的岩石上刻下了一道道水痕。' + '站在这条河边的少年并不知道，他所仰望的，正是时间的起点。', 40),
      '<img src="images/cover.png" alt="插图"/>',
      longPara('他俯下身，掬起一捧水。水面映出的不是他的脸，而是一片尚未降临的星空。', 30)
    ]
  )
)

zip.file(
  'OEBPS/chapter2.xhtml',
  chapter('第二章 湍流', [longPara('第二天的水流变得湍急起来。少年逆着方向行走，却发现越往前走，河水越是分岔。', 60)])
)

zip.file(
  'OEBPS/chapter3.xhtml',
  chapter('第三章 尽头', [longPara('最终他在入海口停住了脚步。所有的支流都汇向同一条河——那条河，正是他出发的地方。', 60)])
)

const buf = await zip.generateAsync({
  type: 'nodebuffer',
  mimeType: 'application/epub+zip',
  compression: 'DEFLATE'
})
await (await import('node:fs/promises')).writeFile(outPath, buf)
console.log(`已生成测试书：${outPath}（${(buf.length / 1024).toFixed(1)} KB）`)
