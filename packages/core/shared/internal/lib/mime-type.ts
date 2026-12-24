/** A type as the lists of this app have it: in lower case and with no parameters, so `Text/CSV; charset=utf-8` is `text/csv`. */
export const plainMimeType = (mimeType: string): string =>
    mimeType.split(';')[0].trim().toLowerCase()
