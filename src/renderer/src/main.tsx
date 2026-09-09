import { createRoot } from 'react-dom/client'
import App from './App'
import './assets/main.css'

// 注意：未包 StrictMode。epub.js rendition 是命令式生命周期，开发态双重挂载易产生重复实例。
createRoot(document.getElementById('root') as HTMLElement).render(<App />)
