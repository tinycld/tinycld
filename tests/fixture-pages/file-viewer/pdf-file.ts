import { createHash } from 'node:crypto'
import type { PictureFile } from '../../e2e/pictures'

interface PdfOptions {
    /** The reader must ask for it. The file then has the oldest encryption of PDF, which needs no library to make. */
    password?: string
    /** Gives the first page two links: one to the last page, and below it one to this address. */
    outsideLink?: string
}

/** A PDF with one line of text on each page. */
export function pdfOf(name: string, lines: string[], options: PdfOptions = {}): PictureFile {
    const lock = options.password === undefined ? null : lockOf(options.password)
    const pageAt = (index: number) => 4 + 2 * index
    const kids = lines.map((_, index) => `${pageAt(index)} 0 R`).join(' ')
    const links = linksTo(pageAt(lines.length - 1), options.outsideLink)
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Kids [${kids}] /Count ${lines.length} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        ...lines.flatMap((line, index) => {
            const text = `BT /F1 36 Tf 72 600 Td (${line}) Tj ET`
            const content = pageAt(index) + 1
            const stream = lock ? lock.encrypt(text, content) : text
            const parts = `/Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R`
            const pageLinks = index === 0 ? links : ''
            return [
                `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${parts} ${pageLinks} >>`,
                `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
            ]
        }),
    ]
    let text = '%PDF-1.4\n'
    const offsets = objects.map((object, index) => {
        const offset = text.length
        text += `${index + 1} 0 obj\n${object}\nendobj\n`
        return `${String(offset).padStart(10, '0')} 00000 n \n`
    })
    const size = objects.length + 1
    const table = `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join('')}`
    const trailer = `trailer\n<< /Size ${size} /Root 1 0 R ${lock?.trailer ?? ''} >>`
    const all = `${text}${table}${trailer}\nstartxref\n${text.length}\n%%EOF\n`
    // One byte for each character, so that the offsets are right
    return { name, mimeType: 'application/pdf', buffer: Buffer.from(all, 'latin1') }
}

/** The numbers are points from the bottom left corner of the page. */
function linksTo(lastPage: number, outsideLink: string | undefined): string {
    if (outsideLink === undefined) return ''
    const link = (rect: string, target: string) =>
        `<< /Type /Annot /Subtype /Link /Rect [${rect}] /Border [0 0 0] ${target} >>`
    const inside = link('72 440 540 500', `/Dest [${lastPage} 0 R /Fit]`)
    const outside = link('72 340 540 400', `/A << /S /URI /URI (${outsideLink}) >>`)
    return `/Annots [${inside} ${outside}]`
}

/** The fixed bytes of the PDF standard that make a password 32 bytes long. */
const FILL = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex')
const FILE_ID = Buffer.from('0123456789abcdef0123456789abcdef', 'hex')
const PERMISSIONS = -4

/** The standard security handler of PDF, revision 2: RC4 with a key of 40 bits. */
function lockOf(password: string) {
    const filled = Buffer.concat([Buffer.from(password, 'latin1'), FILL]).subarray(0, 32)
    const owner = rc4(md5(filled).subarray(0, 5), filled)
    const permissions = Buffer.alloc(4)
    permissions.writeInt32LE(PERMISSIONS)
    const key = md5(filled, owner, permissions, FILE_ID).subarray(0, 5)
    const hex = (bytes: Buffer) => `<${bytes.toString('hex')}>`
    const entries = `/O ${hex(owner)} /U ${hex(rc4(key, FILL))} /P ${PERMISSIONS}`
    return {
        trailer: `/ID [${hex(FILE_ID)} ${hex(FILE_ID)}] /Encrypt << /Filter /Standard /V 1 /R 2 ${entries} >>`,
        encrypt: (text: string, object: number) => {
            const ofObject = md5(key, Buffer.from([object % 256, object >> 8, 0, 0, 0]))
            const bytes = rc4(ofObject.subarray(0, 10), Buffer.from(text, 'latin1'))
            return bytes.toString('latin1')
        },
    }
}

const md5 = (...parts: Buffer[]): Buffer => createHash('md5').update(Buffer.concat(parts)).digest()

/** By hand: the OpenSSL of Node does not have it any more. */
function rc4(key: Buffer, data: Buffer): Buffer {
    const state = Array.from({ length: 256 }, (_, index) => index)
    const swap = (a: number, b: number) => {
        const before = state[a]
        state[a] = state[b]
        state[b] = before
    }
    let j = 0
    for (let i = 0; i < 256; i += 1) {
        j = (j + state[i] + key[i % key.length]) % 256
        swap(i, j)
    }
    let i = 0
    j = 0
    const bytes = data.map(byte => {
        i = (i + 1) % 256
        j = (j + state[i]) % 256
        swap(i, j)
        return byte ^ state[(state[i] + state[j]) % 256]
    })
    return Buffer.from(bytes)
}
