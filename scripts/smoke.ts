/**
 * 主进程无头冒烟测试（不走 UI）：
 *   electron .tmp/smoke.cjs --sample <sample.epub>
 *
 * 覆盖：导入解析(标题/作者/封面) → 书架列表 → 封面 dataUrl → 保存进度 →
 *       读取设置 → 删除书。全部通过则退出码 0。
 */
import { app } from 'electron'
import { ensureLibraryDirs, getCoverDataUrl, importBook, deleteBook, listLibraryItems, saveBookProgress } from '../src/main/library'
import { ensureStoreDirs, readSettings, updateSettings } from '../src/main/store'

if (process.env['SIMPLEREADER_USERDATA']) {
  app.setPath('userData', process.env['SIMPLEREADER_USERDATA'])
}

function argValue(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`)
  return idx >= 0 ? process.argv[idx + 1] : undefined
}

function check(ok: boolean, msg: string): void {
  if (!ok) throw new Error(`断言失败：${msg}`)
  console.log(`  ✓ ${msg}`)
}

app.whenReady().then(async () => {
  const sample = argValue('sample')
  if (!sample) throw new Error('缺少 --sample <epub 路径>')

  await ensureStoreDirs()
  await ensureLibraryDirs()

  console.log('[smoke] 导入并解析元数据…')
  const book = await importBook(sample)
  check(!!book.id, `获得书 id ${book.id}`)
  check(book.title.includes('时间之河'), `标题解析为「${book.title}」`)
  check(book.author.includes('测试作者'), `作者解析为「${book.author}」`)
  console.log(`  · meta = ${JSON.stringify({ title: book.title, author: book.author })}`)

  const cover = await getCoverDataUrl(book.id)
  check(cover != null && cover.startsWith('data:image/png;base64,'), '封面 dataUrl 生成')
  console.log(`  · cover = ${cover!.slice(0, 42)}…(${cover!.length} 字符)`)

  console.log('[smoke] 书架列表（应含新书）…')
  const list1 = await listLibraryItems()
  const item = list1.find((b) => b.id === book.id)
  check(!!item, '列表包含新导入的书')
  check(item!.hasCover === true, 'hasCover=true')

  console.log('[smoke] 保存进度 → 列表应带进度且 lastReadAt 置顶…')
  await saveBookProgress(book.id, { cfi: 'epubcfi(/6/4!%', percentage: 33.33, updatedAt: Date.now() })
  const list2 = await listLibraryItems()
  const it2 = list2.find((b) => b.id === book.id)
  check(!!it2?.progress && it2.progress.percentage > 30, '进度已持久化')

  console.log('[smoke] 设置读写（主题/字号）…')
  const saved = await updateSettings({ theme: 'dark', fontSize: 120 })
  check(saved.theme === 'dark' && saved.fontSize === 120, `updateSettings 生效`)
  const back = await readSettings()
  check(back.theme === 'dark', `readSettings 回读主题=${back.theme}`)
  // 恢复默认，避免污染用户环境
  await updateSettings({ theme: 'light', fontSize: 100 })

  if (argValue('keep') !== '1') {
    console.log('[smoke] 删除书…')
    await deleteBook(book.id)
    const list3 = await listLibraryItems()
    check(!list3.some((b) => b.id === book.id), '删除后列表不再包含该书')
    const coverAfter = await getCoverDataUrl(book.id)
    check(coverAfter === null, '删除后封面不可再读')
  } else {
    console.log('[smoke] --keep=1：保留该书（供 UI 验证用）')
  }

  console.log('[smoke] 全部通过 ✅')
  app.exit(0)
}).catch((err) => {
  console.error('[smoke] 失败 ❌', err)
  app.exit(1)
})
