import { useState } from 'react'
import Bookshelf from './pages/Bookshelf'
import Reader from './pages/Reader'

export type View = 'shelf' | 'reader'

/**
 * 骨架阶段的极简视图切换：书架 / 阅读器 两页。
 * 引入真实路由库（如 react-router）后再替换。
 */
export default function App(): React.JSX.Element {
  const [view, setView] = useState<View>('shelf')

  return (
    <div className="app">
      <header className="app-header">
        <span className="app-logo" aria-hidden>
          📖
        </span>
        <h1 className="app-title">简单阅读器</h1>
        <span className="app-stage">骨架 · IPC 已打通</span>
      </header>

      <main className="app-body">
        {view === 'shelf' ? (
          <Bookshelf onOpenBook={() => setView('reader')} />
        ) : (
          <Reader onBack={() => setView('shelf')} />
        )}
      </main>
    </div>
  )
}
