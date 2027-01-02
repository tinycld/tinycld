export interface PdfCanvasViewerProps {
    /**
     * The address of the PDF, or its bytes. For a file that the app has in memory, give the `Blob`: the page policy of the
     * server refuses its `blob:` address. On a phone, give the address or a `file:` path: a `Blob` shows no pages there.
     */
    file: string | Blob
    /** Runs when the PDF does not load, in the place of the sentence that the viewer shows. */
    onFail?: () => void
    /** Runs when the user gives no password for a PDF that has one, in the place of the sentence that the viewer shows. */
    onPasswordCancel?: () => void
    /**
     * Only on a phone: the PDF does not show, and a new address does not help. `sentence` is for the user, and `canRetry`
     * is true where a second try can help.
     */
    onUnreadable?: (sentence: string, canRetry: boolean) => void
}
