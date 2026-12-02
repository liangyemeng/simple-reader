import { installMobileApi } from './api'
import { createRoot } from 'react-dom/client'
import App from '../src/renderer/src/App'
import '../src/renderer/src/assets/main.css'
import './mobile.css'

installMobileApi()
createRoot(document.getElementById('root') as HTMLElement).render(<App />)
