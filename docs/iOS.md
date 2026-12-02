# iOS 构建验证版

手机端与 Android 共用 React、EPUB 阅读器和 IndexedDB 数据层。
iOS 原生工程采用 Capacitor 7 与 Swift Package Manager，最低支持 iOS 14。

## Mac 本地构建

安装 Xcode 并完成首次启动后，在项目根目录执行：

```sh
npm ci
npm run mobile:build
npx cap sync ios
npx cap open ios
```

在 Xcode 的 App scheme 选择 iPhone 模拟器并运行。
GitHub Actions 的 iOS Build Verification 工作流负责设备目标未签名编译、
模拟器编译、安装启动和截图，并发布模拟器应用 ZIP。

## 下载与安装范围

Release 中的 ZIP 是模拟器应用，不是 iPhone 安装包。解压后在 Mac 上打开 iPhone 模拟器，
将 App.app 拖入模拟器，或使用 `xcrun simctl install booted /path/to/App.app`。
模拟器启动检查不等于文件选择器、真实书籍和实体设备验收。

## 后续真机分发

TestFlight 和 App Store 分发需要付费 Apple Developer 账号、唯一的 App ID、
签名证书和 Provisioning Profile。个人 Mac 使用 Xcode 免费账号可进行受限制的
个人设备开发调试。GitHub 下载链接无法代替 Apple 签名。
证书、私钥和账号密钥不得提交到源码仓库。
