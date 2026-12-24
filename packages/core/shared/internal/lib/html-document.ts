/** A text for a place in HTML, also in an attribute. */
export const escapeHtml = (text: string): string =>
    text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')

/** CSS for a `<style>` element, which ends at the first `</style`. In CSS, `\/` is the same as `/`. */
export const styleText = (css: string): string => css.replace(/<\/(?=style)/gi, '<\\/')

/**
 * The fragment with a `<wbr>`, which does nothing, for each `<meta>` and `<link>`. No policy stops a `<meta>` that loads
 * another page, or a `<link>` that opens a connection and so tells another server who reads the document. A policy stops
 * all else. A text cannot hold `<meta` as such: the HTML of a text has `&lt;`.
 */
export const withoutPageTags = (fragment: string): string =>
    fragment.replace(/<(?:meta|link)(?=[\s/>])/gi, '<wbr')
