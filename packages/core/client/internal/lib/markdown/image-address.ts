import type { ImageUriTransform } from '@tinycld/core/client/components/MarkdownRenderer'

export const imageAddress = (uri: string, transform?: ImageUriTransform): string =>
    transform ? transform(uri) : uri

/** An SVG picture needs another component than the others. */
export const isSvgAddress = (uri: string): boolean => /\.svg$/i.test(uri.replace(/[?#].*/, ''))
