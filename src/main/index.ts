import { app, shell, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { installPagingKeyIntercept, registerIpcHandlers } from './ipc'
import { ensureLibraryDirs } from './library'
import { ensureStoreDirs } from './store'

// 允许把数据目录指到别处（自动化测试用，正常启动无需设置）
if (process.env['SIMPLEREADER_USERDATA']) {
  app.setPath('userData', process.env['SIMPLEREADER_USERDATA'])
}

let mainWindow: BrowserWindow | null = null

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: '简易阅读器',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 关掉后台节流：epub.js 的渲染队列是用 requestAnimationFrame 驱动的
      // （见其 utils/queue.js），窗口一旦被遮挡/最小化，Chromium 会暂停 rAF，
      // 渲染队列就永久停住 —— 表现为打开书永远停在「正在打开…」，且翻页也失效。
      backgroundThrottling: false
    }
  })

  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  // epub.js 正文在 iframe 里，键盘翻页改由主进程输入管线拦截转发（见 ipc.ts）
  installPagingKeyIntercept(win)

  // 外部链接一律交给系统浏览器打开，不在应用内新开窗口
  win.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // 开发模式加载 dev server（HMR），生产加载本地构建产物
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

app.whenReady().then(async () => {
  // Windows 通知/任务栏归属
  electronApp.setAppUserModelId('com.simplereader.app')

  // 确保数据目录（书库 + 设置 JSON）就绪
  await ensureStoreDirs()
  await ensureLibraryDirs()

  // 注册 IPC
  registerIpcHandlers(() => mainWindow)

  // 开发期 F12 开关 DevTools；生产禁用 Cmd/Ctrl+R 刷新
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()

  // macOS：点击 Dock 图标且无窗口时重建
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// 除 macOS 外，所有窗口关闭即退出
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
