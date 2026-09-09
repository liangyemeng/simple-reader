import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/ipc'
import type { OpenBookFile } from '../shared/types'

/**
 * 白名单 API —— 渲染进程唯一能接触主进程能力的入口。
 * 只暴露经过筛选的方法，不透出裸 ipcRenderer / Node API。
 */
const api = {
  /** 弹原生对话框选择一本 EPUB；取消返回 null */
  openBookDialog: (): Promise<OpenBookFile | null> =>
    ipcRenderer.invoke(IPC.openBookDialog)
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error('[preload] 暴露 window.api 失败：', error)
  }
} else {
  // 理论上不会走到（contextIsolation 默认开启），兜底使用
  // @ts-ignore 类型声明见 index.d.ts
  window.api = api
}
