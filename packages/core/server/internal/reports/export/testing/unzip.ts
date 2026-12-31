// A reader of the zips of `zip.ts`, for the tests.
import { crc32, inflateRawSync } from 'node:zlib'

const decoder = new TextDecoder('utf-8', { fatal: true })

/** The files of the zip by name, read through the central directory; throws on a wrong size, offset or CRC. */
export function unzip(bytes: Uint8Array): Map<string, string> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const end = bytes.length - 22
    if (view.getUint32(end, true) !== 0x06054b50) throw new Error('no end of central directory')
    const count = view.getUint16(end + 10, true)
    const directory = view.getUint32(end + 16, true)
    let at = directory
    /** The end of the file before it: the files follow each other with no other bytes. */
    let written = 0
    const files = new Map<string, string>()
    for (let i = 0; i < count; i++) {
        if (view.getUint32(at, true) !== 0x02014b50) throw new Error('no central entry')
        const crc = view.getUint32(at + 16, true)
        const packedSize = view.getUint32(at + 20, true)
        const size = view.getUint32(at + 24, true)
        const nameLength = view.getUint16(at + 28, true)
        const local = view.getUint32(at + 42, true)
        const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
        if (view.getUint16(at + 8, true) !== 8) throw new Error(`${name} has no data descriptor`)
        if (view.getUint16(at + 10, true) !== 8) throw new Error(`${name} is not compressed`)
        if (local !== written) throw new Error(`${name} has a wrong offset`)
        if (view.getUint32(local, true) !== 0x04034b50) throw new Error(`${name} has no header`)
        const start = local + 30 + view.getUint16(local + 26, true)
        const after = start + packedSize
        const data = inflateRawSync(bytes.subarray(start, after))
        if (data.length !== size) throw new Error(`${name} has a wrong size`)
        if (crc32(data) !== crc) throw new Error(`${name} has a wrong CRC`)
        const descriptor = [0, 4, 8, 12].map(offset => view.getUint32(after + offset, true))
        if (`${descriptor}` !== `${[0x08074b50, crc, packedSize, size]}`) {
            throw new Error(`${name} has a wrong data descriptor`)
        }
        files.set(name, decoder.decode(data))
        written = after + 16
        at += 46 + nameLength
    }
    if (written !== directory) throw new Error('other bytes before the central directory')
    return files
}
