// A reader of a zip with the method "store", for the tests.

// Bit by bit: not the table of the writer
function crc32(bytes: Uint8Array): number {
    let c = 0xffffffff
    for (const byte of bytes) {
        c ^= byte
        for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return (c ^ 0xffffffff) >>> 0
}

const decoder = new TextDecoder('utf-8', { fatal: true })

/** The files of the zip by name, read through the central directory; throws on a wrong size, offset or CRC. */
export function unzip(bytes: Uint8Array): Map<string, string> {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const end = bytes.length - 22
    if (view.getUint32(end, true) !== 0x06054b50) throw new Error('no end of central directory')
    const count = view.getUint16(end + 10, true)
    let at = view.getUint32(end + 16, true)
    const files = new Map<string, string>()
    for (let i = 0; i < count; i++) {
        if (view.getUint32(at, true) !== 0x02014b50) throw new Error('no central entry')
        const flags = view.getUint16(at + 8, true)
        const crc = view.getUint32(at + 16, true)
        const size = view.getUint32(at + 20, true)
        const nameLength = view.getUint16(at + 28, true)
        const local = view.getUint32(at + 42, true)
        const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength))
        if (view.getUint16(at + 10, true) !== 0) throw new Error(`${name} is not stored`)
        if (view.getUint32(local, true) !== 0x04034b50) throw new Error(`${name} has no header`)
        const start = local + 30 + view.getUint16(local + 26, true)
        const data = bytes.subarray(start, start + size)
        if (crc32(data) !== crc) throw new Error(`${name} has a wrong CRC`)
        if (flags & 8) {
            const after = start + size
            if (view.getUint32(after, true) !== 0x08074b50) throw new Error('no data descriptor')
            if (view.getUint32(after + 4, true) !== crc) throw new Error('wrong descriptor CRC')
            if (view.getUint32(after + 8, true) !== size) throw new Error('wrong descriptor size')
        }
        files.set(name, decoder.decode(data))
        at += 46 + nameLength
    }
    return files
}
