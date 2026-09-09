import { useState } from 'react'
import type { OpenBookFile } from '../../../shared/types'

interface BookshelfProps {
  /** 进入阅读器占位页（骨架演示用） */
  onOpenBook: () => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 书架页（骨架占位）。
 * 本轮目标：点「导入书籍」走通 渲染→preload→主进程→系统对话框 全链路，
 * 并把返回的文件信息展示出来作验证。真实导入/书架数据在 MVP 阶段实现。
 */
export default function Bookshelf({ onOpenBook }: BookshelfProps): React.JSX.Element {
  const [picked, setPicked] = useState<OpenBookFile | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleImport(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const file = await window.api.openBookDialog()
      if (file) setPicked(file)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="page">
      {picked ? (
        <div className="shelf">
          <div className="notice success">
            <strong>✅ IPC 全链路已打通</strong>
            <p>主进程读到了你选择的文件（骨架阶段仅验证，尚未真正导入书库）。</p>
          </div>

          <div className="book-card">
            <div className="book-cover placeholder" aria-hidden>
              📕
            </div>
            <div className="book-info">
              <h3 className="book-title">{picked.name}</h3>
              <dl className="book-meta">
                <div>
                  <dt>路径</dt>
                  <dd title={picked.path}>{picked.path}</dd>
                </div>
                <div>
                  <dt>大小</dt>
                  <dd>{formatSize(picked.size)}</dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="actions">
            <button className="btn primary" onClick={handleImport} disabled={busy}>
              {busy ? '请稍候…' : '再导入一本'}
            </button>
            <button className="btn" onClick={onOpenBook}>
              打开阅读器（占位）
            </button>
          </div>
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-icon" aria-hidden>
            📚
          </div>
          <h2>书架还是空的</h2>
          <p>导入你的第一本 EPUB 电子书，之后会在这里展示封面与书名。</p>
          <button className="btn primary" onClick={handleImport} disabled={busy}>
            {busy ? '请稍候…' : '＋ 导入书籍'}
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </section>
  )
}
