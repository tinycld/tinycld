const PAGE = /^\/(?:a(?:$|[/?#])|p\/[^?#])/
// A client removes a space at an end, and `/a/.. ` is then `/a/..`
const NEVER = /[\p{Control}\\]|^\s|\s$/u
// A client or a proxy can decode these, also two times, and then the path is another one
const ENCODED = /%(?:25)*(?:2f|5c)|%(?:25)+2e/i
/** The message of a push has a limit, and the path cannot be cut. */
export const MAX_PATH = 1000

const isDots = (segment: string) => /^(?:\.|%2e){1,2}$/i.test(segment)

/** The path when it is a page of the app, or null. A tap opens it, so it must not leave the pages of the app. */
export function safePath(path: string | null): string | null {
    if (path === null || !PAGE.test(path) || NEVER.test(path)) return null
    const [page = ''] = path.split(/[?#]/)
    if (page.includes('//') || ENCODED.test(page) || page.split('/').some(isDots)) return null
    return path
}
