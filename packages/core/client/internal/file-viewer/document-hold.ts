import { Platform } from 'react-native'

/**
 * True where core shows no document that the server made: on Android, its frame did not run on a device yet. The file then
 * has the viewer of core or the card, and `HtmlSurface` is a sentence. A print still gets the document. The row "BLOCKS" in
 * "Open items" of `CONVERSION.md` says what must be true first. What closes the row removes this file and what reads it.
 */
export const isDocumentHeldBack = (): boolean => Platform.OS === 'android'

export const DOCUMENT_HELD_BACK =
    'This document cannot be shown on Android yet. Download it, or open it in a browser.'
