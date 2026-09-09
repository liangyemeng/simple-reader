import { useEffect, useState } from 'react'
import type { BookListItem } from '../../../shared/types'

interface BookCardProps {
  book: BookListItem
  onOpen: () => void
  onDelete: () => void
}

function fmtDate(ts: number | undefined): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) return `今天 ${d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/**
 * 单本书卡片：封面、书名、作者、进度角标/条、继续阅读标记、删除按钮。
 */
export default function BookCard({ book, onOpen, onDelete }: BookCardProps): React.JSX.Element {
  const [cover, setCover] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    if (!book.hasCover) return
    void window.api.getCover(book.id).then((url) => {
      if (alive && url) setCover(url)
    })
    return () => {
      alive = false
    }
  }, [book.id, book.hasCover])

  const percent = book.progress?.percentage
  const resumed = book.progress && (book.progress.percentage ?? 0) > 0 && (book.progress.percentage ?? 0) < 100

  return (
    <div className="book-card" role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        onOpen()
      }
    }}>
      <div className="book-cover">
        {cover ? (
          <img src={cover} alt={`《${book.title}》封面`} />
        ) : (
          <div className="book-cover-placeholder">📕</div>
        )}

        <button
          className="book-delete"
          title="删除这本书"
          aria-label={`删除《${book.title}》`}
          onClick={(e) => {
            e.stopPropagation()
            onDelete()
          }}
        >
          ✕
        </button>

        {percent != null && (
          <div className="book-progress-chip" title={resumed ? '未读完，点击继续' : '已读完'}>
            {resumed ? '继续' : '读完'}
          </div>
        )}
      </div>

      <div className="book-card-info">
        <h3 className="book-card-title" title={book.title}>
          {book.title}
        </h3>
        <p className="book-card-author" title={book.author || '佚名'}>
          {book.author || '佚名'}
        </p>

        {percent != null && (
          <div className="progress-line" title={`已读 ${Math.round(percent)}%`}>
            <div className="progress-fill" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
          </div>
        )}

        {book.lastReadAt && <p className="book-card-time">最近阅读 · {fmtDate(book.lastReadAt)}</p>}
      </div>
    </div>
  )
}
