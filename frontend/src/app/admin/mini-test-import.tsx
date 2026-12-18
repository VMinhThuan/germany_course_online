import { useState, useRef } from 'react'
import { FileSpreadsheet, CheckCircle2 } from 'lucide-react'
import { parseQuizWorkbook, type QuizWorkbookImportPreview } from '@/domains/quizzes'

export type MiniTestRows = Array<{ questionText: string; options: string[]; answer: string }>

export function MiniTestImport({
  disabled,
  onChange,
}: {
  disabled: boolean
  onChange: (rows: MiniTestRows, title: string, instructions: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<QuizWorkbookImportPreview>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function read(file: File) {
    setBusy(true)
    setError('')
    setPreview(undefined)
    onChange([], '', '')
    try {
      const result = await parseQuizWorkbook(file)
      if (!inputRef.current) return
      setPreview(result)
      if (result.errors.length) return
      if (result.questions.length > 100)
        throw new Error('Hãy chia tệp thành các bài tối đa 100 câu.')
      const rows = result.questions.map((q) => ({
        questionText: q.questionText,
        options: q.options.map((o) => o.optionText),
        answer: String.fromCharCode(65 + q.options.findIndex((o) => o.isCorrect)),
      }))
      if (new TextEncoder().encode(JSON.stringify(rows)).length > 100 * 1024)
        throw new Error('Nội dung quá dài. Hãy chia thành nhiều bài nhỏ hơn.')
      onChange(
        rows,
        file.name
          .replace(/\.xlsx$/i, '')
          .replace(/^Quiz\s+/i, '')
          .replace(/\s*\(\d+\)$/, '')
          .slice(0, 180),
        result.instructions || 'Chọn một đáp án đúng cho mỗi câu.',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không đọc được tệp Excel.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <label className="grid min-w-0 cursor-pointer justify-items-center gap-2 rounded-2xl border border-dashed border-action-primary/50 bg-surface-blue p-4 text-center focus-within:ring-2 focus-within:ring-action-primary">
        <FileSpreadsheet className="size-7 text-action-primary" aria-hidden />
        <span className="font-semibold">
          {busy ? 'Đang đọc tệp…' : preview ? 'Chọn tệp khác' : 'Chọn tệp Excel'}
        </span>
        <span className="text-xs text-ink-secondary">.xlsx · Tối đa 5 MB và 100 câu</span>
        <input
          ref={inputRef}
          type="file"
          className="sr-only"
          aria-label="Chọn tệp Mini test"
          accept=".xlsx"
          disabled={disabled || busy}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void read(file)
          }}
        />
      </label>
      <details>
        <summary className="cursor-pointer font-semibold text-action-primary">
          Cách sắp xếp cột Excel
        </summary>
        <p className="mt-2 leading-6">
          Dùng trang tính hiển thị đầu tiên. Có thể đặt dòng “Đề bài” phía trên sáu cột sau.
        </p>
        <div className="mt-2 flex flex-wrap gap-1">
          {['Câu', 'Câu hỏi', 'Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án đúng'].map((h) => (
            <span key={h} className="rounded bg-surface-muted px-2 py-1">
              {h}
            </span>
          ))}
        </div>
        <p className="mt-2">Mỗi dòng là một câu. Ghi A, B hoặc C ở cột đáp án đúng.</p>
      </details>
      {error && (
        <p role="alert" className="text-danger-foreground">
          {error}
        </p>
      )}
      {preview && (
        <div aria-live="polite" className="grid min-w-0 gap-2">
          <p className="font-semibold">
            {preview.questions.length} / {preview.sourceRows} câu hợp lệ
          </p>
          {preview.errors.length > 0 && (
            <div role="alert" className="rounded-xl bg-danger-surface p-3 text-danger-foreground">
              Sửa các ô sau rồi chọn lại tệp.
              <ul className="mt-1 max-h-32 overflow-auto">
                {preview.errors.map((e, i) => (
                  <li key={i}>
                    {e.column}
                    {e.row} · {e.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!!preview.questions.length && (
            <ol
              aria-label="Xem trước Mini test"
              className="grid max-h-56 divide-y divide-border-subtle overflow-auto rounded-xl border border-border-subtle [overflow-wrap:anywhere]"
            >
              {preview.questions.map((q, i) => (
                <li key={i} className="grid gap-2 p-3">
                  <strong>
                    {i + 1}. {q.questionText}
                  </strong>
                  <div className="flex flex-wrap gap-2">
                    {q.options.map((o, j) => (
                      <span
                        key={j}
                        className={
                          o.isCorrect
                            ? 'inline-flex items-center gap-1 font-semibold text-success-foreground'
                            : 'text-ink-secondary'
                        }
                      >
                        {String.fromCharCode(65 + j)}. {o.optionText}
                        {o.isCorrect && (
                          <CheckCircle2 aria-label="Đáp án đúng" className="size-4 shrink-0" />
                        )}
                      </span>
                    ))}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  )
}
