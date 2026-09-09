import { dialog, ipcMain, BrowserWindow } from 'electron'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { IPC } from '../shared/ipc'
import type { OpenBookFile } from '../shared/types'
import { ensureLibraryDir } from './library'

/**
 * 弹原生文件对话框选择一本 EPUB。
 * 取消返回 null。此步只返回文件信息；真正导入（复制到书库、解析元数据）在 MVP 阶段实现。
 */
async function pickBookFile(win: BrowserWindow): Promise<OpenBookFile | null> {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: '导入电子书',
    buttonLabel: '选择',
    properties: ['openFile'],
    filters: [{ name: 'EPUB 电子书', extensions: ['epub'] }]
  })

  if (canceled || filePaths.length === 0) return null

  const filePath = filePaths[0]
  const { size } = await stat(filePath)

  return { path: filePath, name: basename(filePath), size }
}

/** 注册全部 IPC handler。getWindow 用于获取当前主窗口作为对话框父窗口。 */
export function registerIpcHandlers(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle(IPC.openBookDialog, async (event) => {
    // 只接受来自主窗口的调用
    const win = BrowserWindow.fromWebContents(event.sender) ?? getWindow()
    if (!win) return null

    // 骨架 stub：确认书库目录就绪（真正导入在 MVP 阶段）
    await ensureLibraryDir()
    return pickBookFile(win)
  })
}
