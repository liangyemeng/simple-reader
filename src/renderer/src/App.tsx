import { useState } from 'react'
import type { BookListItem } from '../../shared/types'
import Bookshelf from './pages/Bookshelf'
import Reader from './pages/Reader'

/**
 * 顶层视图切换：书架 ⇄ 阅读器。
 * 打开阅读器时按 book.id 设 key，切换书籍会重建阅读器实例。
 */
export default function App(): React.JSX.Element {
  const [activeBook, setActiveBook] = useState<BookListItem | null>(null)

  if (activeBook) {
    return <Reader key={activeBook.id} book={activeBook} onBack={() => setActiveBook(null)} />
  }

  return <Bookshelf onOpen={(book) => setActiveBook(book)} />
}
