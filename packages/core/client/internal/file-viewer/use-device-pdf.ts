import { pdfProblemOf } from '@tinycld/core/client/internal/file-viewer/pdf-errors'
import { NO_PDF, type OnUnreadable } from '@tinycld/core/client/internal/file-viewer/use-pdf-file'
import { log } from '@tinycld/core/client/lib/logger'
import { useState } from 'react'

const BROKEN = 'This PDF is damaged, so the app cannot show it.'
const NEEDS_PASSWORD = 'This PDF needs a password.'

interface Handlers {
    onPasswordCancel?: () => void
    onUnreadable?: OnUnreadable
}

/** What the library tells of one PDF. The password is only here, and goes with the viewer. */
export function useDevicePdf({ onPasswordCancel, onUnreadable }: Handlers) {
    const [entry, setEntry] = useState({ password: '', attempt: 0, isAsking: false })
    const [pages, setPages] = useState({ page: 1, count: 0 })
    const [sentence, setSentence] = useState<string | null>(null)
    const unreadable: OnUnreadable = (text, canRetry) => {
        setSentence(text)
        onUnreadable?.(text, canRetry)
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
            if (problem === 'broken') return unreadable(BROKEN, false)
            // Not the text of the library: it can have a path of the device
            log.warn('core.pdf', 'the library gave a failure that the app does not know')
            unreadable(NO_PDF, true)
        },
        openWith: (password: string) =>
            setEntry(old => ({ password, attempt: old.attempt + 1, isAsking: false })),
        cancelPassword: () => {
            if (onPasswordCancel) return onPasswordCancel()
            setSentence(NEEDS_PASSWORD)
        },
    }
}
