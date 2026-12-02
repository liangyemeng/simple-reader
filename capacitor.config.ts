import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.simplereader.app',
  appName: '简易阅读器',
  webDir: 'mobile-dist',
  bundledWebRuntime: false,
  android: {
    backgroundColor: '#f7f4ed'
  }
}

export default config
