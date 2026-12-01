import { useEffect, useMemo, useState } from 'react'
import type { BookListItem } from '../../../shared/types'
import BookCard from '../components/BookCard'
import {
  SHELF_VIEW_LABEL,
  matchesQuery,
  matchesView,
  readingStatusOf,
  type ShelfView
} from '../lib/bookStatus'

interface BookshelfProps {
  /** 打开某本书进入阅读 */
  onOpen: (book: BookListItem) => void
}

const VIEWS: ShelfView[] = ['all', 'reading', 'finished', 'recent']

/** 卡片上「已读状态」按钮的文案 */
function finishActionLabel(book: BookListItem): string {
  if (readingStatusOf(book) !== 'finished') return '标记已读'
  // 手动标记过就允许撤销标记；系统按进度判定的则允许改判为未读
  return book.finished === true ? '取消已读' : '标记未读'
}

/**
 * 书架：网格展示已导入书籍，支持搜索、视图筛选、导入、改名、标记已读与删除。
 */
export default function Bookshelf({ onOpen }: BookshelfProps): React.JSX.Element {
  const [books, setBooks] = useState<BookListItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<ShelfView>('all')
  const [renaming, setRenaming] = useState<BookListItem | null>(null)
  const [renameTitle, setRenameTitle] = useState('')
  const [renameAuthor, setRenameAuthor] = useState('')
  const [savingRename, setSavingRename] = useState(false)
  const [dragging, setDragging] = useState(false)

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

  /** 就地替换一本书，避免整表重新加载 */
  function patchBook(bookId: string, patch: (b: BookListItem) => BookListItem): void {
    setBooks((prev) => (prev ? prev.map((b) => (b.id === bookId ? patch(b) : b)) : prev))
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

  async function handleDrop(event: React.DragEvent<HTMLDivElement>): Promise<void> {
    event.preventDefault()
    setDragging(false)
    if (busy) return
    const files = Array.from(event.dataTransfer.files)
    const epub = files.find((file) => file.name.toLowerCase().endsWith('.epub'))
    if (!epub) {
      setError('请拖入 .epub 电子书文件')
      return
    }
    const filePath = (epub as File & { path?: string }).path
    if (!filePath) {
      setError('无法读取拖入文件的本地路径，请使用“导入书籍”按钮')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await window.api.importBookPath(filePath)
      if (!result) throw new Error('EPUB 文件无效或无法读取')
      showToast(`已导入《${result.book.title}》`)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(book: BookListItem): Promise<void> {
    const ok = window.confirm(
      `确定从书库删除《${book.title}》吗？\n书籍文件、阅读进度以及书签与笔记将一并移除。`
    )
    if (!ok) return
    try {
      await window.api.deleteBook(book.id)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  function openRename(book: BookListItem): void {
    setRenaming(book)
    setRenameTitle(book.title)
    setRenameAuthor(book.author)
  }

  async function handleRename(): Promise<void> {
    const book = renaming
    const title = renameTitle.trim()
    if (!book || !title) return
    setSavingRename(true)
    try {
      const updated = await window.api.renameBook(book.id, { title, author: renameAuthor.trim() })
      if (!updated) {
        setError('改名失败')
        return
      }
      patchBook(book.id, (b) => ({ ...b, title: updated.title, author: updated.author }))
      setRenaming(null)
      showToast('已保存')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSavingRename(false)
    }
  }

  async function handleToggleFinished(book: BookListItem): Promise<void> {
    const status = readingStatusOf(book)
    // 已读 → 手动标记过的撤销标记、自动判定的改判未读；其余 → 标记已读
    const next: boolean | null =
      status === 'finished' ? (book.finished === true ? null : false) : true
    try {
      await window.api.setBookFinished(book.id, next)
      patchBook(book.id, (b) => {
        if (next === null) {
          const copy: BookListItem = { ...b }
          delete copy.finished
          delete copy.finishedAt
          return copy
        }
        return { ...b, finished: next, finishedAt: next ? Date.now() : undefined }
      })
      showToast(next === true ? '已标记为读完' : next === false ? '已标记为未读完' : '已恢复按进度判定')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const visible = useMemo(() => {
    if (!books) return []
    return books.filter((b) => matchesView(b, view) && matchesQuery(b, query))
  }, [books, view, query])

  const isLoading = books === null
  const filtering = query.trim().length > 0 || view !== 'all'

  return (
    <div
      className={`page shelf-page ${dragging ? 'is-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        if (!busy) setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false)
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <header className="topbar">
        <span className="app-logo" aria-hidden>
          📖
        </span>
        <h1 className="app-title">书架</h1>

        {books && books.length > 0 && (
          <input
            className="shelf-search"
            type="search"
            placeholder="搜索书名或作者…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索书名或作者"
          />
        )}

        <span className="topbar-count">
          {books
            ? filtering
              ? `${visible.length} / ${books.length} 本`
              : `${books.length} 本`
            : ''}
        </span>

        <button className="btn primary topbar-import" onClick={handleImport} disabled={busy}>
          {busy ? '导入中…' : '＋ 导入书籍'}
        </button>
      </header>

      {books && books.length > 0 && (
        <div className="shelf-tabs">
          {VIEWS.map((v) => (
            <button
              key={v}
              className={`shelf-tab ${view === v ? 'on' : ''}`}
              onClick={() => setView(v)}
            >
              {SHELF_VIEW_LABEL[v]}
            </button>
          ))}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}

      <div className="shelf-body">
        {dragging && <div className="drop-overlay">松开鼠标导入 EPUB</div>}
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
        ) : visible.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden>
              🔍
            </div>
            <h2>没有匹配的书</h2>
            <p>换个关键字，或切回「全部」视图看看。</p>
            <button
              className="btn"
              onClick={() => {
                setQuery('')
                setView('all')
              }}
            >
              清除筛选
            </button>
          </div>
        ) : (
          <div className="shelf-grid">
            {visible.map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onOpen={() => onOpen(book)}
                onDelete={() => void handleDelete(book)}
                onRename={() => openRename(book)}
                onToggleFinished={() => void handleToggleFinished(book)}
                finishActionLabel={finishActionLabel(book)}
              />
            ))}
          </div>
        )}

        {error && <p className="error shelf-error">{error}</p>}
      </div>

      {renaming && (
        <div className="modal-backdrop" onClick={() => setRenaming(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>修改书籍信息</h2>
            <label className="modal-field">
              <span>书名</span>
              <input
                value={renameTitle}
                autoFocus
                maxLength={200}
                onChange={(e) => setRenameTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleRename()
                }}
              />
            </label>
            <label className="modal-field">
              <span>作者</span>
              <input
                value={renameAuthor}
                maxLength={120}
                placeholder="留空显示为「佚名」"
                onChange={(e) => setRenameAuthor(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleRename()
                }}
              />
            </label>
            <div className="modal-actions">
              <button className="btn" onClick={() => setRenaming(null)}>
                取消
              </button>
              <button
                className="btn primary"
                disabled={!renameTitle.trim() || savingRename}
                onClick={() => void handleRename()}
              >
                {savingRename ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
