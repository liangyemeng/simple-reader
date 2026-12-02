# 简易阅读器 Simple Reader

一个**简单、专注、本地优先**的桌面 EPUB 电子书阅读器。

导入你的 `.epub` 文件，在整洁的书架里挑选书籍，舒舒服服地分页阅读——支持字号/行距调节与夜间模式，翻页即自动记住进度，随时回来继续读。所有数据只存在你本机，不上传、不登录、无广告。

> ✅ **当前版本：0.1.0 首个可分发版本** —— 完整闭环「导入 EPUB → 书架 → 分页阅读 → 划线笔记/书签 → 进度自动续读」已实现，并提供 Windows 安装包构建命令。详见 [docs/MVP-规划.md](docs/MVP-规划.md)。

## ✨ 功能规划（按里程碑）

| 阶段 | 内容 | 状态 |
|---|---|---|
| **0 · 骨架** | 桌面壳 + 可运行窗口 + 导入对话框链路打通 | ✅ 已完成 |
| **1 · MVP 核心** | 导入 → 书架 → EPUB 阅读器 → 阅读设置 → 进度续读 | ✅ 已完成 |
| **2 · V1.1** | 书签/高亮笔记、书架搜索/视图、改名与阅读统计、书内全文搜索 | ✅ 已完成 |
| | 读书记时 | ⬜ 待开发 |
| **3 · 扩展** | TXT/PDF 支持、多设备同步、朗读等 | ⬜ 待开发 |

**当前已可用**：

- **导入与书架**：本地导入 `.epub`（自动提取封面/标题/作者）、封面网格、按最近阅读排序、删除；书目**搜索**（匹配书名/作者，全角半角与空格不敏感）、**全部/在读/已读/最近阅读**四种视图、**修改书名与作者**、手动**标记已读**（也可撤销标记回到按进度自动判定）
- **阅读器**：epub.js 分页阅读、目录导航、←→/翻页键/点击两侧翻页、字号与行距调节、日间/羊皮纸/夜间三种主题
- **阅读进度**：顶部进度条可拖动跳转到书中任意位置
- **读书记时**：阅读过程中累计记录每本书的阅读时长
- **拖拽导入**：可直接将 `.epub` 文件拖入书架
- **划线笔记**：选中正文文字即可加高亮（5 色可选）或写笔记；点击已有划线可改色/编辑笔记/删除；侧栏按书中位置统一管理
- **书签**：一键收藏当前位置（记章节名与正文片段），侧栏可跳转与删除
- **书内全文搜索**：逐章检索正文（显示「检索到第几章」与命中总数、可随时停止），结果按章节列出并附上下文片段，点击即跳到该处并临时标记出来
- **续读**：翻页即自动记录进度，重开书回到上次位置

所有数据（书籍副本、书签与划线、阅读进度、设置）都保存在本机，不上传、不登录。

## 🧱 技术栈

- **桌面壳**：Electron（`electron-vite` 构建）
- **界面**：React 19 + TypeScript + Vite 7
- **EPUB 渲染**：`epub.js`（MVP 阶段引入）
- **数据存储**：本地 JSON 书库（用户数据目录），无后端

## 🚀 快速开始

```bash
# 1. 安装依赖（国内网络会自动走 npmmirror 的 Electron 镜像）
npm install

# 2. 启动开发模式（弹出应用窗口）
npm run dev
```

### 构建 Windows 安装包

```bash
# 生成 release/SimpleReader-0.1.0-win-x64.exe
npm run dist
```

安装包支持选择安装目录，并默认创建桌面和开始菜单快捷方式。应用数据保存在 Windows 用户数据目录中，卸载应用不会自动删除用户书库。

### 手机端开发（Android）

手机端使用 Capacitor + React，与桌面版共用阅读器界面和 EPUB 阅读逻辑。首次准备环境：

```bash
npm install
npm run mobile:build
npx cap sync android
npx cap open android
```

### iOS 构建验证版

iOS 工程位于 `ios/`，使用 Xcode + Swift Package Manager。
在 Mac 上执行 `npm run cap:ios` 可打开工程。云端工作流会验证设备目标编译和
iPhone 模拟器安装启动，提供模拟器 ZIP；此 ZIP 不能直接安装到 iPhone。
真机分发需要 Apple 签名，详见 [iOS 开发与安装说明](docs/iOS.md)。

Android 工程位于 `android/`，需要 Android Studio 和 Android SDK。当前分支先完成手机端入口和 Android 工程骨架，文件选择、手机本地书库和 SQLite 持久化会在后续移动端迭代中接入。

> 若 Electron 二进制下载失败，请确认 `.npmrc` 中的镜像配置或手动设置环境变量：
> `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`

### 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 开发模式，带 HMR 热更新 |
| `npm run typecheck` | 类型检查（主进程 + 渲染进程） |
| `npm run build` | 构建到 `out/` |
| `npm run dist` | 构建 Windows x64 NSIS 安装包到 `release/` |
| `npm run dist:dir` | 构建未打包目录，用于快速检查生产产物 |
| `npm run start` | 预览构建产物 |
| `node scripts/gen-sample-epub.mjs` | 生成测试用示例 EPUB（`scripts/sample.epub`） |

### 自动化验证

仓库带有两层无 UI 验证，适合改完主进程/阅读器后快速回归：

```bash
# ① 主进程冒烟：导入解析 / 封面 / 进度持久化 / 设置读写 /
#    书签与划线增删改 / 改名与已读标记 / 入参校验 / 删除
npx esbuild scripts/smoke.ts --bundle --platform=node --format=cjs --target=node20 --external:electron --outfile=.tmp/smoke.cjs
SIMPLEREADER_USERDATA=.tmp/smoke-userdata env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .tmp/smoke.cjs --sample scripts/sample.epub

# ② 真实窗口 UI 冒烟：进入阅读器 / 翻页 / 划线笔记 / 书签 / 书内搜索 /
#    重开书续读与重绘 / 书架搜索·视图·改名·标记已读（需先手动启动应用并加 --remote-debugging-port=9222）
node scripts/cdp-check.mjs 9222
```

> `SIMPLEREADER_USERDATA` 可把数据目录指到别处，测试不会污染真实书库。注意要传**绝对路径**
> （`app.setPath('userData')` 不接受相对路径），且跑真实窗口测试前确认只有一个应用实例，
> 否则 CDP 可能连到旧进程的页面。
>
> UI 冒烟脚本会自己重载页面、把阅读进度清零，所以可以反复运行；它用**相对条数**做断言，
> 允许书库里已有旧数据。

## 📁 目录结构

```
├─ electron.vite.config.ts   # electron-vite 配置
├─ src/
│  ├─ main/                  # Electron 主进程
│  │  ├─ index.ts            #   窗口创建
│  │  ├─ ipc.ts              #   IPC 注册 + 翻页键拦截
│  │  ├─ library.ts          #   书库：书籍文件增删读、改名、已读标记
│  │  ├─ notes.ts            #   书签与划线笔记（每本书一个 notes.json）
│  │  ├─ store.ts            #   library.json / settings.json 原子写
│  │  ├─ metadata.ts         #   EPUB 元数据与封面解析
│  │  └─ validate.ts         #   IPC 入参校验与清洗（纯函数，可单测）
│  ├─ preload/               # contextBridge 白名单 API（.ts 与 .d.ts 需同步）
│  ├─ shared/                # 主进程与渲染进程共享的类型/常量
│  └─ renderer/              # React 界面（书架 / 阅读器 / 状态判定工具）
├─ docs/                     # 规划与技术文档
└─ resources/                # 应用图标（打包阶段补充）
```

## 📚 文档

- [MVP-规划.md](docs/MVP-规划.md) —— 功能分层分析与里程碑路线图
- [技术方案.md](docs/技术方案.md) —— 技术选型、数据流、安全模型与目录约定

## 📄 开源协议

暂未指定。
