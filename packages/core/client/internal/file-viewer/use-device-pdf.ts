import { pdfProblemOf } from '@tinycld/core/client/internal/file-viewer/pdf-errors'
import { NO_PDF } from '@tinycld/core/client/internal/file-viewer/use-pdf-file'
import { useState } from 'react'

const BROKEN = 'This PDF is damaged, so the app cannot show it.'
const NEEDS_PASSWORD = 'This PDF needs a password.'

interface Handlers {
    onPasswordCancel?: () => void
    onUnreadable?: (sentence: string) => void
}

/** What the library tells of one PDF. The password is only here, and goes with the viewer. */
export function useDevicePdf({ onPasswordCancel, onUnreadable }: Handlers) {
    const [entry, setEntry] = useState({ password: '', attempt: 0, isAsking: false })
    const [pages, setPages] = useState({ page: 1, count: 0 })
    const [sentence, setSentence] = useState<string | null>(null)
    const unreadable = (text: string) => {
        setSentence(text)
        onUnreadable?.(text)
    }
    return {
        ...entry,
        ...pages,
        sentence,
        isWrong: entry.attempt > 0,
        showPage: (page: number, count: number) => setPages({ page, count }),
        fail: (error: unknown) => {
            const problem = pdfProblemOf(error)
            if (problem === 'password') return setEntry(old => ({ ...old, isAsking: true }))
            unreadable(problem === 'broken' ? BROKEN : NO_PDF)
        },
        openWith: (password: string) =>
            setEntry(old => ({ password, attempt: old.attempt + 1, isAsking: false })),
        cancelPassword: () => {
            if (onPasswordCancel) return onPasswordCancel()
            setSentence(NEEDS_PASSWORD)
        },
    }
}
