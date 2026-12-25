// A zip with the method "store", written from the first byte to the last (Excel files; G65 adds compression). A file
// whose size is known gets it in its header. A file written in parts gets its CRC and size after its data (a data
// descriptor), and in the central directory.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
})

function crcOf(bytes: Uint8Array, start = 0xffffffff): number {
    let c = start
    for (let i = 0; i < bytes.length; i++)
        c = (CRC_TABLE[(c ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8)
    return c >>> 0
}

const VERSION = 20
const DESCRIPTOR = 8
// 1980-01-01, the first day of a zip: the file does not change with the time of the export.
const DOS_DATE = 0x21

type Field = [bytes: 2 | 4, value: number]

function record(fields: readonly Field[], name: Uint8Array = new Uint8Array()): Uint8Array {
    const size = fields.reduce((total, [bytes]) => total + bytes, 0)
    const out = new Uint8Array(size + name.length)
    const view = new DataView(out.buffer)
    let at = 0
    for (const [bytes, value] of fields) {
        if (bytes === 2) view.setUint16(at, value, true)
        else view.setUint32(at, value, true)
        at += bytes
    }
    out.set(name, size)
    return out
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
    let at = 0
    for (const part of parts) {
        out.set(part, at)
        at += part.length
    }
    return out
}

interface Entry {
    name: Uint8Array
    flags: number
    crc: number
    size: number
    offset: number
}

/** The zip of one file. Each method gives the next bytes. */
export function createZip() {
    const encoder = new TextEncoder()
    const entries: Entry[] = []
    let written = 0
    let open: Entry | undefined

    const give = (bytes: Uint8Array) => {
        written += bytes.length
        return bytes
    }
    const header = (entry: Entry) =>
        record(
            [
                [4, 0x04034b50],
                [2, VERSION],
                [2, entry.flags],
                [2, 0],
                [2, 0],
                [2, DOS_DATE],
                [4, entry.crc],
                [4, entry.size],
                [4, entry.size],
                [2, entry.name.length],
                [2, 0],
            ],
            entry.name
        )
    const add = (name: string, flags: number) => {
        const entry = { name: encoder.encode(name), flags, crc: 0, size: 0, offset: written }
        entries.push(entry)
        return entry
    }
    const central = (entry: Entry) =>
        record(
            [
                [4, 0x02014b50],
                [2, VERSION],
                [2, VERSION],
                [2, entry.flags],
                [2, 0],
                [2, 0],
                [2, DOS_DATE],
                [4, entry.crc],
                [4, entry.size],
                [4, entry.size],
                [2, entry.name.length],
                [2, 0],
                [2, 0],
                [2, 0],
                [2, 0],
                [4, 0],
                [4, entry.offset],
            ],
            entry.name
        )

    return {
        /** A whole file. */
        file(name: string, text: string): Uint8Array {
            const data = encoder.encode(text)
            const entry = add(name, 0)
            entry.crc = (crcOf(data) ^ 0xffffffff) >>> 0
            entry.size = data.length
            return give(concatBytes([header(entry), data]))
        },
        /** The start of a file that comes in parts. */
        start(name: string): Uint8Array {
            const entry = add(name, DESCRIPTOR)
            const bytes = give(header(entry))
            entry.crc = 0xffffffff
            open = entry
            return bytes
        },
        part(text: string): Uint8Array {
            if (!open) throw new Error('no file of the zip is open')
            const data = encoder.encode(text)
            open.crc = crcOf(data, open.crc)
            open.size += data.length
            return give(data)
        },
        /** The end of the file that came in parts. */
        close(): Uint8Array {
            if (!open) throw new Error('no file of the zip is open')
            open.crc = (open.crc ^ 0xffffffff) >>> 0
            const descriptor = record([
                [4, 0x08074b50],
                [4, open.crc],
                [4, open.size],
                [4, open.size],
            ])
            open = undefined
            return give(descriptor)
        },
        /** The central directory: the last bytes. */
        end(): Uint8Array {
            const offset = written
            const directory = concatBytes(entries.map(central))
            const last = record([
                [4, 0x06054b50],
                [2, 0],
                [2, 0],
                [2, entries.length],
                [2, entries.length],
                [4, directory.length],
                [4, offset],
                [2, 0],
            ])
            return give(concatBytes([directory, last]))
        },
    }
}
