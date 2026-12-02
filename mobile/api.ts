import type {
  AnnotationInput,
  AnnotationPatch,
  BookAnnotation,
  BookBookmark,
  BookListItem,
  BookMeta,
  BookMetaPatch,
  BookNotes,
  BookProgress,
  BookmarkInput,
  ImportResult,
  ReaderSettings
} from '../src/shared/types'

const DB_NAME = 'simple-reader-mobile'
const DB_VERSION = 1
const STORES = ['books', 'files', 'progress', 'notes', 'settings'] as const
type StoreName = (typeof STORES)[number]

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function get<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(key)
    request.onsuccess = () => resolve(request.result as T | undefined)
    request.onerror = () => reject(request.error)
  })
}

async function put(store: StoreName, key: string, value: unknown): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    transaction.objectStore(store).put(value, key)
    transaction.oncomplete = () => { db.close(); resolve() }
    transaction.onabort = () => { db.close(); reject(transaction.error) }
    transaction.onerror = () => reject(transaction.error)
  })
}

async function keys(store: StoreName): Promise<string[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAllKeys()
    request.onsuccess = () => resolve(request.result as string[])
    request.onerror = () => reject(request.error)
  })
}

async function remove(store: StoreName, key: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite')
    transaction.objectStore(store).delete(key)
    transaction.oncomplete = () => { db.close(); resolve() }
    transaction.onabort = () => { db.close(); reject(transaction.error) }
    transaction.onerror = () => reject(transaction.error)
  })
}

const defaultSettings: ReaderSettings = { fontSize: 100, lineHeight: 1.8, theme: 'light' }

function bookTitle(fileName: string): string {
  return fileName.replace(/\.epub$/i, '').trim() || '未命名电子书'
}

async function chooseFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.epub,application/epub+zip'
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

async function importFile(file: File): Promise<ImportResult> {
  const id = crypto.randomUUID()
  const book: BookMeta = { id, title: bookTitle(file.name), author: '佚名', createdAt: Date.now() }
  await put('books', id, book)
  await put('files', id, await file.arrayBuffer())
  return { book, sourceName: file.name }
}

async function listBooks(): Promise<BookListItem[]> {
  const ids = await keys('books')
  const result: BookListItem[] = []
  for (const id of ids) {
    const book = await get<BookMeta>('books', id)
    if (!book) continue
    result.push({ ...book, hasCover: false, progress: await get<BookProgress>('progress', id) })
  }
  return result.sort((a, b) => (b.lastReadAt ?? b.createdAt) - (a.lastReadAt ?? a.createdAt))
}

async function readNotes(bookId: string): Promise<BookNotes> {
  return (await get<BookNotes>('notes', bookId)) ?? { version: 1, bookmarks: [], annotations: [] }
}

async function updateNotes(bookId: string, notes: BookNotes): Promise<void> {
  await put('notes', bookId, notes)
}

const api: Window['api'] = {
  importBook: async () => {
    const file = await chooseFile()
    return file ? importFile(file) : null
  },
  importBookPath: async () => null,
  listBooks,
  deleteBook: async (id) => {
    await Promise.all([remove('books', id), remove('files', id), remove('progress', id), remove('notes', id)])
  },
  readBook: async (id) => (await get<ArrayBuffer>('files', id)) ?? null,
  getCover: async () => null,
  saveProgress: async (id, progress) => {
    await put('progress', id, progress)
    const book = await get<BookMeta>('books', id)
    if (book) await put('books', id, { ...book, lastReadAt: progress.updatedAt })
  },
  getSettings: async () => (await get<ReaderSettings>('settings', 'reader')) ?? defaultSettings,
  saveSettings: async (patch) => {
    const next = { ...(await get<ReaderSettings>('settings', 'reader') ?? defaultSettings), ...patch }
    await put('settings', 'reader', next)
    return next
  },
  listNotes: readNotes,
  addBookmark: async (bookId, input: BookmarkInput) => {
    const notes = await readNotes(bookId)
    const item: BookBookmark = { ...input, id: crypto.randomUUID(), createdAt: Date.now() }
    notes.bookmarks.push(item)
    await updateNotes(bookId, notes)
    return item
  },
  removeBookmark: async (bookId, id) => {
    const notes = await readNotes(bookId)
    notes.bookmarks = notes.bookmarks.filter((item) => item.id !== id)
    await updateNotes(bookId, notes)
  },
  addAnnotation: async (bookId, input: AnnotationInput) => {
    const notes = await readNotes(bookId)
    const now = Date.now()
    const item: BookAnnotation = { ...input, id: crypto.randomUUID(), createdAt: now, updatedAt: now }
    notes.annotations.push(item)
    await updateNotes(bookId, notes)
    return item
  },
  updateAnnotation: async (bookId, id, patch: AnnotationPatch) => {
    const notes = await readNotes(bookId)
    const index = notes.annotations.findIndex((item) => item.id === id)
    if (index < 0) return null
    notes.annotations[index] = { ...notes.annotations[index], ...patch, updatedAt: Date.now() }
    await updateNotes(bookId, notes)
    return notes.annotations[index]
  },
  removeAnnotation: async (bookId, id) => {
    const notes = await readNotes(bookId)
    notes.annotations = notes.annotations.filter((item) => item.id !== id)
    await updateNotes(bookId, notes)
  },
  renameBook: async (id, patch: BookMetaPatch) => {
    const book = await get<BookMeta>('books', id)
    if (!book) return null
    const next = { ...book, ...patch }
    await put('books', id, next)
    return next
  },
  setBookFinished: async (id, finished) => {
    const book = await get<BookMeta>('books', id)
    if (!book) return
    const next = { ...book }
    if (finished === null) {
      delete next.finished
      delete next.finishedAt
    } else {
      next.finished = finished
      if (finished) next.finishedAt = Date.now()
      else delete next.finishedAt
    }
    await put('books', id, next)
  },
  setReaderActive: () => undefined,
  onPage: () => () => undefined
}

export function installMobileApi(): void {
  window.api = api
}
