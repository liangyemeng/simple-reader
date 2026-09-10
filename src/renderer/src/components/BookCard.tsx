import { useEffect, useState } from 'react'
import type { BookListItem } from '../../../shared/types'
import { STATUS_CHIP, readingStatusOf, type ReadingStatus } from '../lib/bookStatus'

interface BookCardProps {
  book: BookListItem
  onOpen: () => void
  onDelete: () => void
  /** 打开改名弹层 */
  onRename: () => void
  /** 切换已读状态（已读↔未读；手动标记的已读会先清除标记） */
  onToggleFinished: () => void
  /** 当前状态按钮的文案 */
  finishActionLabel: string
}

function fmtDate(ts: number | undefined): string {
  if (!ts) return ''
  const d = new Date(ts)
  const now = new Date()
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) return `今天 ${d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
  return d.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

const CHIP_CLASS: Record<ReadingStatus, string> = {
  unread: 'book-progress-chip',
  reading: 'book-progress-chip',
  finished: 'book-progress-chip done'
}

/**
 * 单本书卡片：封面、书名、作者、阅读状态角标/进度条、改名与标记已读入口、删除按钮。
 */
export default function BookCard({
  book,
  onOpen,
  onDelete,
  onRename,
  onToggleFinished,
  finishActionLabel
}: BookCardProps): React.JSX.Element {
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

  const status = readingStatusOf(book)
  const percent = book.progress?.percentage

  return (
    <div
      className="book-card"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="book-cover">
        {cover ? (
          <img src={cover} alt={`《${book.title}》封面`} />
        ) : (
          <div className="book-cover-placeholder">📕</div>
        )}

        <button
          className="book-edit"
          title="修改书名/作者"
          aria-label={`修改《${book.title}》的书名或作者`}
          onClick={(e) => {
            e.stopPropagation()
            onRename()
          }}
        >
          ✎
        </button>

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

        <div className={CHIP_CLASS[status]}>{STATUS_CHIP[status]}</div>
      </div>

      <div className="book-card-info">
        <h3 className="book-card-title" title={book.title}>
          {book.title}
        </h3>
        <p className="book-card-author" title={book.author || '佚名'}>
          {book.author || '佚名'}
        </p>

        {percent != null && (
          <div
            className={`progress-line ${status === 'finished' ? 'done' : ''}`}
            title={`已读 ${Math.round(percent)}%`}
          >
            <div
              className="progress-fill"
              style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
            />
          </div>
        )}

        <div className="book-card-foot">
          {book.lastReadAt ? (
            <span className="book-card-time">最近阅读 · {fmtDate(book.lastReadAt)}</span>
          ) : (
            <span className="book-card-time">尚未开始</span>
          )}
          <button
            className="book-finish-btn"
            onClick={(e) => {
              e.stopPropagation()
              onToggleFinished()
            }}
          >
            {finishActionLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
