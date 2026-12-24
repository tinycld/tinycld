export interface PdfCanvasViewerProps {
    /**
     * The address of the PDF, or its bytes. For a file that the app has in memory, give the `Blob`: the page policy of the
     * server refuses its `blob:` address.
     */
    file: string | Blob
    /** Runs when the PDF does not load, in the place of the sentence that the viewer shows. */
    onFail?: () => void
    /** Runs when the user gives no password for a PDF that has one, in the place of the sentence that the viewer shows. */
    onPasswordCancel?: () => void
}
