/** What `PageFocus` tells about the page. */
export interface PageReader {
    /** False while a change of page is on the screen and `pageChanged` did not come yet. */
    isKnown: () => boolean
    readPath: () => string
}
