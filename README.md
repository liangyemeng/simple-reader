# 简易阅读器 Simple Reader

一个**简单、专注、本地优先**的桌面 EPUB 电子书阅读器。

导入你的 `.epub` 文件，在整洁的书架里挑选书籍，舒舒服服地分页阅读——支持字号/行距调节与夜间模式，翻页即自动记住进度，随时回来继续读。所有数据只存在你本机，不上传、不登录、无广告。

> ✅ **当前进度：MVP 核心已完成并可用** —— 已实现「导入 EPUB → 书架 → 分页阅读（epub.js）→ 阅读设置/主题 → 进度自动续读」的完整闭环。详见 [docs/MVP-规划.md](docs/MVP-规划.md)。

## ✨ 功能规划（按里程碑）

| 阶段 | 内容 | 状态 |
|---|---|---|
| **0 · 骨架** | 桌面壳 + 可运行窗口 + 导入对话框链路打通 | ✅ 已完成 |
| **1 · MVP 核心** | 导入 → 书架 → EPUB 阅读器 → 阅读设置 → 进度续读 | ✅ 已完成 |
| **2 · V1.1** | 书签/高亮、搜索、删除/改名、打包安装包 | ⬜ 待开发 |
| **3 · 扩展** | TXT/PDF 支持、多设备同步、朗读等 | ⬜ 待开发 |

**当前已可用**：本地导入 `.epub`（自动提取封面/标题/作者）、书架封面网格（按最近阅读排序、可删除）、epub.js 分页阅读器（目录导航、←→/翻页键、字号与行距调节、日间/羊皮纸/夜间三种主题）、进度自动记忆与「继续阅读」续读，数据全部保存在本机。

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

> 若 Electron 二进制下载失败，请确认 `.npmrc` 中的镜像配置或手动设置环境变量：
> `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`

### 常用命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 开发模式，带 HMR 热更新 |
| `npm run typecheck` | 类型检查（主进程 + 渲染进程） |
| `npm run build` | 构建到 `out/` |
| `npm run start` | 预览构建产物 |
| `node scripts/gen-sample-epub.mjs` | 生成测试用示例 EPUB（`scripts/sample.epub`） |

### 自动化验证

仓库带有两层无 UI 验证，适合改完主进程/阅读器后快速回归：

```bash
# ① 主进程冒烟：导入解析 / 封面 / 进度持久化 / 设置读写 / 删除
npx esbuild scripts/smoke.ts --bundle --platform=node --format=cjs --target=node20 --external:electron --outfile=.tmp/smoke.cjs
SIMPLEREADER_USERDATA=.tmp/smoke-userdata env -u ELECTRON_RUN_AS_NODE ./node_modules/electron/dist/electron.exe .tmp/smoke.cjs --sample scripts/sample.epub

# ② 真实窗口 UI 冒烟（需先手动启动应用并加 --remote-debugging-port=9222）
node scripts/cdp-check.mjs 9222
```

## 📁 目录结构

```
├─ electron.vite.config.ts   # electron-vite 配置
├─ src/
│  ├─ main/                  # Electron 主进程（窗口 / IPC / 书库管理）
│  ├─ preload/               # contextBridge 白名单 API
│  ├─ shared/                # 主进程与渲染进程共享的类型/常量
│  └─ renderer/              # React 界面（书架 / 阅读器）
├─ docs/                     # 规划与技术文档
└─ resources/                # 应用图标（打包阶段补充）
```

## 📚 文档

- [MVP-规划.md](docs/MVP-规划.md) —— 功能分层分析与里程碑路线图
- [技术方案.md](docs/技术方案.md) —— 技术选型、数据流、安全模型与目录约定

## 📄 开源协议

暂未指定。
