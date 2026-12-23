const PAGE = /^\/(?:a(?:$|[/?#])|p\/[^?#])/
const NEVER = /[\p{Control}\\]/u
// A client or a proxy can decode these, and then the path is another one
const ENCODED = /%(?:2f|5c)/i
const isDots = (segment: string) => /^(?:\.|%2e){1,2}$/i.test(segment)

/** The path when it is a page of the app, or null. A tap opens it, so it must not leave the pages of the app. */
export function safePath(path: string | null): string | null {
    if (path === null || !PAGE.test(path) || NEVER.test(path)) return null
    const [page = ''] = path.split(/[?#]/)
    if (page.includes('//') || ENCODED.test(page) || page.split('/').some(isDots)) return null
    return path
}
