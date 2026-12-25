import { readReferences } from '@tinycld/core/shared/lib/markdown-references'
import MarkdownIt from 'markdown-it'
import { expect, it } from 'vitest'

/** The first and the last of each line in the list, and the ones that people write most. */
const NAMES =
    'macr deg nbsp copy reg yuml Alpha Rho Sigma omega sigmaf thetasym upsih piv OElig scaron fnof circ ' +
    'tilde ensp emsp thinsp zwnj rlm ndash mdash lsquo sbquo ldquo bdquo dagger bull hellip ' +
    'permil prime Prime lsaquo rsaquo oline frasl euro image weierp real trade alefsym larr harr ' +
    'crarr lArr hArr forall part exist empty nabla isin notin ni prod sum minus lowast radic prop ' +
    'infin ang and or cap cup int there4 sim cong asymp ne equiv le ge sub sup nsub sube supe ' +
    'oplus otimes perp sdot lceil rceil lfloor rfloor loz spades clubs hearts diams lang rang ' +
    'raquo frac34 iquest Euml Igrave Ugrave Uacute ccedil egrave otilde ouml apos quot amp lt gt'

it('reads each name as another reader does', () => {
    const { unescapeAll } = new MarkdownIt().utils
    for (const name of NAMES.split(' ')) {
        const reference = `&${name};`
        expect(readReferences(reference), name).toBe(unescapeAll(reference))
        expect(readReferences(reference), name).not.toBe(reference)
    }
})

it('reads a number, also a hexadecimal one', () => {
    expect(readReferences('&#116;ext &#x27;a&#X27; &#x1F600;&#9;')).toBe("text 'a' 😀\t")
})

it('reads a text one time only', () => {
    expect(readReferences('&amp;lt; &amp;#116;')).toBe('&lt; &#116;')
})

it('keeps what is no reference', () => {
    for (const text of ['a & b', '&copy', '&none;', '&#0;', '&#xD800;', '&#1114112;', '&;']) {
        expect(readReferences(text)).toBe(text)
    }
})
