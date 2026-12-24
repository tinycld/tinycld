/** A text for a place in HTML, also in an attribute. */
export const escapeHtml = (text: string): string =>
    text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')

/** With no such tag, a browser can ask for the address of the server of each link, and so tell who reads the document. */
export const NO_DNS_PREFETCH = '<meta http-equiv="x-dns-prefetch-control" content="off">'

/** CSS for a `<style>` element, which ends at the first `</style`. In CSS, `\/` is the same as `/`. */
export const styleText = (css: string): string => css.replace(/<\/(?=style)/gi, '<\\/')

/**
 * The fragment with a `<wbr>`, which does nothing, for each tag that no policy stops:
 * - A `<meta>` can load another page.
 * - A `<link>` can open a connection, and so tell another server who reads the document. An `<iframe>` can hold one in its
 *   `srcdoc`, where this does not see it.
 * - A `<template>` can make a closed tree, and our script does not see a link in it. No script takes a part of a template
 *   here, so it has no other use.
 *
 * A policy stops all else. A text cannot hold `<meta` as such: the HTML of a text has `&lt;`.
 */
export const withoutPageTags = (fragment: string): string =>
    fragment.replace(/<(?:meta|link|iframe|template)(?=[\s/>])/gi, '<wbr')
