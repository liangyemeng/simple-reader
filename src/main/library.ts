import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

/**
 * 应用书库根目录：<userData>/library
 *
 * 约定（见 docs/技术方案.md）：
 *   library/
 *   ├─ library.json   # 书架元数据 + 进度
 *   └─ <bookId>/
 *      ├─ book.epub   # 导入的书籍副本
 *      └─ cover.png   # 封面缓存
 */
export function getLibraryDir(): string {
  return join(app.getPath('userData'), 'library')
}

/**
 * 确保书库目录存在（递归创建）。
 * 骨架阶段仅建立目录 stub；复制书籍副本、写入元数据/进度在 MVP 阶段实现。
 */
export async function ensureLibraryDir(): Promise<string> {
  const dir = getLibraryDir()
  await fs.mkdir(dir, { recursive: true })
  return dir
}
