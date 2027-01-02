import { PdfNotOnDevice, showPdfFile } from '@tinycld/core/client/internal/file-viewer/pdf-file'
import { TooLargeForDevice } from '@tinycld/core/client/internal/lib/download-answer'
import { currentDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { useEffect, useRef, useState } from 'react'

export const NO_PDF = 'Could not show this file.'
const NOT_ON_DEVICE = 'The app cannot show this PDF on this device. Download the file to open it.'

/** `path` is the file of the device that the viewer reads. `sentence` says why there is none. */
export type PdfFile = { path: string | null; sentence: string | null }

const LOADING: PdfFile = { path: null, sentence: null }

/** `canRetry` is true where a second try can help. */
export type OnUnreadable = (sentence: string, canRetry: boolean) => void

interface Handlers {
    /** The load failed. With a new address, it can work. */
    onFail?: () => void
    /** This address gives no pages, and a new one does not help. */
    onUnreadable?: OnUnreadable
}

export function usePdfFile(file: string | Blob, handlers: Handlers): PdfFile {
    const [state, setState] = useState(LOADING)
    // The load does not start again for a new function of the parent
    const latest = useRef(handlers)
    latest.current = handlers
    useEffect(() => {
        const controller = new AbortController()
        const db = currentDb()
        setState(LOADING)
        const unreadable: OnUnreadable = (sentence, canRetry) => {
            setState({ path: null, sentence })
            latest.current.onUnreadable?.(sentence, canRetry)
        }
        const failed = (error: unknown) => {
            if (controller.signal.aborted) return
            // The session ended, and the copy is gone with it. A screen that stays (a share link) must not wait with no
            // end. No new load by itself: the address can be of the user before
            if (db?.isClosed) return unreadable(NO_PDF, true)
            if (error instanceof PdfNotOnDevice) return unreadable(NOT_ON_DEVICE, false)
            if (error instanceof TooLargeForDevice) return unreadable(error.message, false)
            // Not the error itself: its text can have a path of the device
            log.warn('core.pdf', 'the PDF did not load')
            const { onFail } = latest.current
            if (onFail) return onFail()
            setState({ path: null, sentence: NO_PDF })
        }
        showPdfFile(file, controller.signal, path => setState({ path, sentence: null })).catch(
            failed
        )
        return () => controller.abort()
    }, [file])
    return state
}
