/**
 * 主进程无头冒烟测试（不走 UI）：
 *   electron .tmp/smoke.cjs --sample <sample.epub>
 *
 * 覆盖：导入解析(标题/作者/封面) → 书架列表 → 封面 dataUrl → 保存进度 →
 *       读取设置 → 书签/划线增删改 → 改名/已读标记 → 入参校验 → 删除书。
 * 全部通过则退出码 0。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import {
  deleteBook,
  ensureLibraryDirs,
  getBookDir,
  getCoverDataUrl,
  importBook,
  listLibraryItems,
  renameBook,
  saveBookProgress,
  setBookFinished
} from '../src/main/library'
import {
  addAnnotation,
  addBookmark,
  readNotes,
  removeAnnotation,
  removeBookmark,
  updateAnnotation
} from '../src/main/notes'
import { ensureStoreDirs, readSettings, updateSettings } from '../src/main/store'
import {
  cleanAnnotationInput,
  cleanAnnotationPatch,
  cleanBookMetaPatch,
  cleanCfi,
  cleanPercent,
  isValidBookId
} from '../src/main/validate'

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

  console.log('[smoke] 书签与划线…')
  const n0 = await readNotes(book.id)
  check(n0.bookmarks.length === 0 && n0.annotations.length === 0, '初始无笔记')

  const bm = await addBookmark(book.id, {
    cfi: 'epubcfi(/6/4!/4/2/2:0)',
    chapter: '第一章 河边的下午',
    excerpt: '从前有座山，山里有条河',
    percentage: 12.5
  })
  check(!!bm.id && bm.chapter === '第一章 河边的下午', `书签已创建 ${bm.id}`)

  const an = await addAnnotation(book.id, {
    type: 'highlight',
    cfi: 'epubcfi(/6/4!/4/2/2:1,/1:0,/1:12)',
    text: '这是一段被划线的原文',
    color: 'blue',
    percentage: 13
  })
  check(an.color === 'blue' && an.text.includes('划线'), '划线已创建')

  const notesFile = join(getBookDir(book.id), 'notes.json')
  check(existsSync(notesFile), 'notes.json 已落盘到该书目录')

  const n1 = await readNotes(book.id)
  check(n1.bookmarks.length === 1 && n1.annotations.length === 1, '回读：1 书签 + 1 划线')

  const upd = await updateAnnotation(book.id, an.id, { note: '这里很重要' })
  check(upd?.note === '这里很重要', '笔记写入')
  const upd2 = await updateAnnotation(book.id, an.id, { note: '' })
  check(upd2 !== null && upd2.note === undefined, '传空笔记 = 清空该字段')
  const upd3 = await updateAnnotation(book.id, an.id, { color: 'pink' })
  check(upd3?.color === 'pink' && upd3.note === undefined, '改色不影响已清空的笔记')
  check((await updateAnnotation(book.id, '00000000-0000-0000-0000-000000000000', { color: 'green' })) === null, '改不存在的划线返回 null')

  await removeBookmark(book.id, bm.id)
  await removeAnnotation(book.id, an.id)
  const n2 = await readNotes(book.id)
  check(n2.bookmarks.length === 0 && n2.annotations.length === 0, '删除后列表为空')

  console.log('[smoke] 入参校验（纯函数）…')
  check(cleanCfi('not-a-cfi') === null, '非 epubcfi 形态被拒')
  check(cleanCfi('  epubcfi(/6/4)  ') === 'epubcfi(/6/4)', '合法 CFI 去空白放行')
  check(cleanCfi(`epubcfi(/${'9'.repeat(5000)})`) === null, '超长 CFI 被拒')
  check(cleanAnnotationInput({ cfi: 'not-a-cfi', text: 'a', color: 'yellow' }) === null, '非法 CFI 的划线被拒')
  check(cleanAnnotationInput({ cfi: 'epubcfi(/6/4)', text: '   ', color: 'yellow' }) === null, '无原文的划线被拒')
  check(cleanAnnotationInput({ cfi: 'epubcfi(/6/4)', text: 'x', color: 'rainbow' })?.color === 'yellow', '非法颜色回落 yellow')
  check(cleanAnnotationPatch({}) === null, '空 patch 被拒')
  check(cleanAnnotationPatch({ note: '写点东西' })?.note === '写点东西', '笔记 patch 放行')
  check(cleanBookMetaPatch({}) === null, '空改名 patch 被拒')
  check(cleanBookMetaPatch({ title: '   ' }) === null, '空书名被拒')
  check(cleanBookMetaPatch({ author: '' })?.author === '', '作者允许清空')
  check(cleanPercent(999) === 100 && cleanPercent(-5) === 0, '百分比钳位到 0-100')
  check(!isValidBookId('../../etc/passwd') && !isValidBookId('x'), '路径穿越 / 非法 bookId 被拒')

  console.log('[smoke] 改名与已读标记…')
  const renamed = await renameBook(book.id, { title: '时间之河（修订版）' })
  check(renamed?.title === '时间之河（修订版）', '书名已改')
  check(renamed?.author === book.author, '只改书名时作者不受影响')
  const keptTitle = await renameBook(book.id, { author: '新作者' })
  check(keptTitle?.title === '时间之河（修订版）' && keptTitle.author === '新作者', '只改作者时书名不动')

  await setBookFinished(book.id, true)
  const f1 = (await listLibraryItems()).find((b) => b.id === book.id)
  check(f1?.finished === true && typeof f1.finishedAt === 'number', '标记已读并记时间戳')
  await setBookFinished(book.id, false)
  const f2 = (await listLibraryItems()).find((b) => b.id === book.id)
  check(f2?.finished === false && f2.finishedAt === undefined, '标记未读并清除时间戳')
  await setBookFinished(book.id, null)
  const f3 = (await listLibraryItems()).find((b) => b.id === book.id)
  check(f3 !== undefined && f3.finished === undefined, '清除标记回到按进度自动判定')

  // 非法 bookId：直接调领域层不应崩（IPC 层另有早退守卫，见 validate.ts 的用例）
  await setBookFinished('../../etc', true)
  await renameBook('../../etc', { title: 'x' })
  console.log('  ✓ 非法 bookId 调领域层不抛错')

  // 再放一条书签，用于验证删书会连笔记目录一起清掉
  await addBookmark(book.id, { cfi: 'epubcfi(/6/4!/4/2/2:0)', chapter: '留个痕迹' })

  if (argValue('keep') !== '1') {
    console.log('[smoke] 删除书…')
    await deleteBook(book.id)
    const list3 = await listLibraryItems()
    check(!list3.some((b) => b.id === book.id), '删除后列表不再包含该书')
    const coverAfter = await getCoverDataUrl(book.id)
    check(coverAfter === null, '删除后封面不可再读')
    check(!existsSync(getBookDir(book.id)), '删除后书籍目录（含 notes.json）一并消失')
    const notesAfter = await readNotes(book.id)
    check(notesAfter.bookmarks.length === 0, '删除后笔记读回空结构')
  } else {
    console.log('[smoke] --keep=1：保留该书（供 UI 验证用）')
  }

  console.log('[smoke] 全部通过 ✅')
  app.exit(0)
}).catch((err) => {
  console.error('[smoke] 失败 ❌', err)
  app.exit(1)
})
