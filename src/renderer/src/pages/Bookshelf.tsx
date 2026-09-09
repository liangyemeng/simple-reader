import { useEffect, useState } from 'react'
import type { BookListItem } from '../../../shared/types'
import BookCard from '../components/BookCard'

interface BookshelfProps {
  /** 打开某本书进入阅读 */
  onOpen: (book: BookListItem) => void
}

/**
 * 书架：网格展示已导入书籍（封面/书名/作者/进度），支持导入与删除。
 */
export default function Bookshelf({ onOpen }: BookshelfProps): React.JSX.Element {
  const [books, setBooks] = useState<BookListItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  async function refresh(): Promise<void> {
    try {
      const list = await window.api.listBooks()
      setBooks(list)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBooks([])
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  function showToast(msg: string): void {
    setToast(msg)
    window.setTimeout(() => setToast(null), 2600)
  }

  async function handleImport(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.importBook()
      if (result) {
        showToast(`已导入《${result.book.title}》`)
        await refresh()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(book: BookListItem): Promise<void> {
    const ok = window.confirm(`确定从书库删除《${book.title}》吗？\n书籍文件与阅读进度将一并移除。`)
    if (!ok) return
    try {
      await window.api.deleteBook(book.id)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const isLoading = books === null

  return (
    <div className="page shelf-page">
      <header className="topbar">
        <span className="app-logo" aria-hidden>
          📖
        </span>
        <h1 className="app-title">书架</h1>
        <span className="topbar-count">{books ? `${books.length} 本` : ''}</span>
        <button className="btn primary topbar-import" onClick={handleImport} disabled={busy}>
          {busy ? '导入中…' : '＋ 导入书籍'}
        </button>
      </header>

      {toast && <div className="toast">{toast}</div>}

      <div className="shelf-body">
        {isLoading ? (
          <div className="empty-state">
            <p className="muted">正在加载书库…</p>
          </div>
        ) : books.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden>
              📚
            </div>
            <h2>书架还是空的</h2>
            <p>点击右上角「导入书籍」，或直接把 .epub 拖进窗口即可导入。</p>
            <button className="btn primary" onClick={handleImport} disabled={busy}>
              {busy ? '导入中…' : '＋ 导入第一本书'}
            </button>
          </div>
        ) : (
          <div className="shelf-grid">
            {books.map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onOpen={() => onOpen(book)}
                onDelete={() => void handleDelete(book)}
              />
            ))}
          </div>
        )}

        {error && <p className="error shelf-error">{error}</p>}
      </div>
    </div>
  )
}
