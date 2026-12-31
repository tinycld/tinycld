/** An app has no question before it closes. A form that saves itself sends when the app leaves the front. */
export function guardUnload(_isUnsaved: () => boolean): () => void {
    return () => {}
}
