/**
 * The character references of Markdown, such as `&#32;` and `&amp;`. The editor writes one where Markdown would lose the
 * character, and `marked` leaves each one in the text. So a code that searches, shows or compares the text of a saved
 * Markdown reads it through `readReferences`.
 */

/** The names of HTML 4 and `&apos;`. The names of a line have the codes from its number on. */
const NAMES: Record<number, string> = {
    34: 'quot',
    38: 'amp apos',
    60: 'lt',
    62: 'gt',
    160: 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr',
    176: 'deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34',
    191: 'iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml',
    204: 'Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave',
    218: 'Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil',
    232: 'egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde',
    246: 'ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml',
    338: 'OElig oelig',
    352: 'Scaron scaron',
    376: 'Yuml',
    402: 'fnof',
    710: 'circ',
    732: 'tilde',
    913: 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho',
    931: 'Sigma Tau Upsilon Phi Chi Psi Omega',
    945: 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho',
    962: 'sigmaf sigma tau upsilon phi chi psi omega',
    977: 'thetasym upsih',
    982: 'piv',
    8194: 'ensp emsp',
    8201: 'thinsp',
    8204: 'zwnj zwj lrm rlm',
    8211: 'ndash mdash',
    8216: 'lsquo rsquo sbquo',
    8220: 'ldquo rdquo bdquo',
    8224: 'dagger Dagger bull',
    8230: 'hellip',
    8240: 'permil',
    8242: 'prime Prime',
    8249: 'lsaquo rsaquo',
    8254: 'oline',
    8260: 'frasl',
    8364: 'euro',
    8465: 'image',
    8472: 'weierp',
    8476: 'real',
    8482: 'trade',
    8501: 'alefsym',
    8592: 'larr uarr rarr darr harr',
    8629: 'crarr',
    8656: 'lArr uArr rArr dArr hArr',
    8704: 'forall',
    8706: 'part exist',
    8709: 'empty',
    8711: 'nabla isin notin',
    8715: 'ni',
    8719: 'prod',
    8721: 'sum minus',
    8727: 'lowast',
    8730: 'radic',
    8733: 'prop infin',
    8736: 'ang',
    8743: 'and or cap cup int',
    8756: 'there4',
    8764: 'sim',
    8773: 'cong',
    8776: 'asymp',
    8800: 'ne equiv',
    8804: 'le ge',
    8834: 'sub sup nsub',
    8838: 'sube supe',
    8853: 'oplus',
    8855: 'otimes',
    8869: 'perp',
    8901: 'sdot',
    8968: 'lceil rceil lfloor rfloor',
    9674: 'loz',
    9824: 'spades',
    9827: 'clubs',
    9829: 'hearts diams',
    10216: 'lang rang',
}

const CODES = new Map(
    Object.entries(NAMES).flatMap(([first, names]) =>
        names.split(' ').map((name, index): [string, number] => [name, Number(first) + index])
    )
)

export const CHARACTER_REFERENCE = /&(?:#(\d{1,7})|#[xX]([\da-fA-F]{1,6})|([a-zA-Z][a-zA-Z\d]*));/

/** The character of a reference. One of no character, or with a name that is not in the list, stays as it is. */
export function readReference(reference: string): string {
    const [, decimal, hex, name = ''] = CHARACTER_REFERENCE.exec(reference) ?? []
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal ?? CODES.get(name) ?? 0)
    const isCharacter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
    return isCharacter ? String.fromCodePoint(code) : reference
}

const ALL = new RegExp(CHARACTER_REFERENCE.source, 'g')

/** The text with a character in place of each reference. Code is no text: in it, a reference stays. */
export const readReferences = (text: string) => text.replace(ALL, readReference)
