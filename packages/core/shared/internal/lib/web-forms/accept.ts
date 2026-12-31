// The `accept` list of a file field, one time for the page and the server.

/** Reads accept entries as the HTML accept attribute does. */
export function matchesAccept(accept: string[], name: string, type: string): boolean {
    if (accept.length === 0) return true
    const mime = essence(type)
    const dot = name.lastIndexOf('.')
    const extension = dot === -1 ? '' : name.slice(dot).toLowerCase()
    return accept.some(raw => {
        const entry = raw.trim().toLowerCase()
        if (entry.startsWith('.')) return entry === extension
        if (entry.endsWith('/*')) return mime.startsWith(entry.slice(0, -1))
        return essence(entry) === mime
    })
}

// The server finds a type under one of two names of it
const OTHER_NAMES: Record<string, string> = {
    'text/xml': 'application/xml',
    'image/heif': 'image/heic',
    'audio/x-wav': 'audio/wav',
}

function essence(type: string) {
    const mime = type.split(';')[0].trim().toLowerCase()
    return OTHER_NAMES[mime] ?? mime
}

const UNKNOWN = 'application/octet-stream'

/** A text of these types has no first bytes that say what it is. */
const hasNoSignature = (mime: string) =>
    mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml'

interface Upload {
    name: string
    /** The type that the sender says. */
    claimed: string
    /** The type that the server found in the bytes, or `application/octet-stream`. */
    found: string
}

const SVG = 'image/svg+xml'

/** The document formats whose file is a zip. The server does not tell each of them from a plain zip (G180). */
const isZipDocument = (mime: string) =>
    mime.startsWith('application/vnd.openxmlformats-officedocument.') ||
    mime.startsWith('application/vnd.oasis.opendocument.') ||
    mime === 'application/epub+zip'

/** The types that the field can take the file for. */
function typesOf(claimed: string, found: string): string[] {
    if (found === UNKNOWN) return [hasNoSignature(claimed) || claimed === SVG ? claimed : found]
    const isKindOfFound =
        (found === 'application/xml' && claimed === SVG) ||
        (found === 'application/zip' && isZipDocument(claimed))
    return isKindOfFound ? [found, claimed] : [found]
}

/**
 * True when the field does not take the file. The claim of the sender counts only where the bytes cannot say the type:
 * a file that says `image/png` and is not one is refused. It changes what the field takes, never the stored type.
 */
export function acceptProblem(accept: string[], { name, claimed, found }: Upload): boolean {
    const types = typesOf(essence(claimed), essence(found))
    return !types.some(type => matchesAccept(accept, name, type))
}
