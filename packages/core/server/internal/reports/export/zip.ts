// A zip whose files are written in parts, from the first byte to the last (Excel files). The CRC and the sizes of a file
// come after its data (a data descriptor), and in the central directory.
import { shortTurns } from '@tinycld/core/server/internal/new-turn'

const VERSION = 20
const DESCRIPTOR = 8
const DEFLATE = 8
// 1980-01-01, the first day of a zip: the file does not change with the time of the export.
const DOS_DATE = 0x21

// A gzip has these bytes around the data that a zip needs, and its end is the CRC and the size of the text. The server
// makes them in native code: in JavaScript, the CRC took more time than all else of a large file
const GZIP_HEAD = 10
const GZIP_END = 8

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

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
    let at = 0
    for (const part of parts) {
        out.set(part, at)
        at += part.length
    }
    return out
}

interface Entry {
    readonly name: Uint8Array
    readonly offset: number
    crc: number
    size: number
    packedSize: number
}

type Texts = Iterable<string> | AsyncIterable<string>

async function* eachOf(texts: Texts) {
    yield* texts
}

/** Many texts can become few bytes, and then the call does not wait for its client. So this starts new turns itself. */
function streamOf(texts: Texts): ReadableStream<Uint8Array<ArrayBuffer>> {
    const encoder = new TextEncoder()
    const turn = shortTurns()
    const each = eachOf(texts)
    return new ReadableStream({
        async pull(controller) {
            await turn()
            const { value, done } = await each.next()
            if (done) controller.close()
            else controller.enqueue(encoder.encode(value))
        },
        async cancel() {
            await each.return(undefined)
        },
    })
}

/** Each method gives the next bytes. Take all those of a file before the next call. */
export function createZip() {
    const encoder = new TextEncoder()
    const entries: Entry[] = []
    let written = 0

    const give = (bytes: Uint8Array) => {
        written += bytes.length
        return bytes
    }
    const local = (name: Uint8Array) =>
        record(
            [
                [4, 0x04034b50],
                [2, VERSION],
                [2, DESCRIPTOR],
                [2, DEFLATE],
                [2, 0],
                [2, DOS_DATE],
                [4, 0],
                [4, 0],
                [4, 0],
                [2, name.length],
                [2, 0],
            ],
            name
        )
    const central = (entry: Entry) =>
        record(
            [
                [4, 0x02014b50],
                [2, VERSION],
                [2, VERSION],
                [2, DESCRIPTOR],
                [2, DEFLATE],
                [2, 0],
                [2, DOS_DATE],
                [4, entry.crc],
                [4, entry.packedSize],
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
        async *file(name: string, texts: Texts): AsyncGenerator<Uint8Array> {
            const entry: Entry = {
                name: encoder.encode(name),
                offset: written,
                crc: 0,
                size: 0,
                packedSize: 0,
            }
            entries.push(entry)
            yield give(local(entry.name))
            let head = GZIP_HEAD
            // The last bytes until now. The end of the gzip can come in more than one chunk
            let held: Uint8Array = new Uint8Array()
            for await (const chunk of streamOf(texts).pipeThrough(new CompressionStream('gzip'))) {
                const bytes = concatBytes([held, chunk.subarray(head)])
                head = Math.max(0, head - chunk.length)
                const data = bytes.subarray(0, Math.max(0, bytes.length - GZIP_END))
                held = bytes.slice(data.length)
                entry.packedSize += data.length
                if (data.length > 0) yield give(data)
            }
            const end = new DataView(held.buffer)
            entry.crc = end.getUint32(0, true)
            entry.size = end.getUint32(4, true)
            yield give(
                record([
                    [4, 0x08074b50],
                    [4, entry.crc],
                    [4, entry.packedSize],
                    [4, entry.size],
                ])
            )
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
