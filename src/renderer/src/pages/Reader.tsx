interface ReaderProps {
  /** 返回书架 */
  onBack: () => void
}

/**
 * 阅读器页（骨架占位）。
 * MVP 阶段将在这里用 epub.js 分页渲染、提供目录导航、阅读设置与进度续读。
 */
export default function Reader({ onBack }: ReaderProps): React.JSX.Element {
  return (
    <section className="page">
      <div className="reader-placeholder">
        <button className="btn back" onClick={onBack}>
          ← 返回书架
        </button>
        <div className="empty-icon" aria-hidden>
          📖
        </div>
        <h2>阅读器占位页</h2>
        <p>这里是未来的阅读界面：分页排版、目录导航、字号/夜间模式、进度续读。</p>
        <span className="chip">MVP 阶段开发</span>
      </div>
    </section>
  )
}
