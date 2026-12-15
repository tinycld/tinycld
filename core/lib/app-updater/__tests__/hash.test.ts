import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { expoFileSystemStub } from '../../../../tests/expo-file-system-stub'

// Model of the legacy native readAsStringAsync (expo-file-system
// FileSystemLegacyModule): it reads the WHOLE file into one base64 string. On a
// low-memory Android device a large bundle's string does not fit in the Java
// heap, and the call rejects with an OutOfMemoryError (TINYCLD-53).
const HEAP_LIMIT_CHARS = 1024 * 1024
vi.mock('expo-file-system/legacy', () => ({
    EncodingType: { Base64: 'base64' },
    readAsStringAsync: async (uri: string) => {
        const { File } = await import('../../../../tests/expo-file-system-stub')
        const bytes = new Uint8Array(await new File(uri).arrayBuffer())
        const base64 = Buffer.from(bytes).toString('base64')
        if (base64.length > HEAP_LIMIT_CHARS) {
            throw new Error(
                "Call to function 'ExponentFileSystem.readAsStringAsync' has been rejected.\n" +
                    '→ Caused by: java.lang.OutOfMemoryError: Failed to allocate'
            )
        }
        return base64
    },
}))

import { sha256HexOfFile } from '../hash'

function fileOf(uri: string, size: number): string {
    const bytes = new Uint8Array(new ArrayBuffer(size))
    for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff
    expoFileSystemStub.writeFile(uri, bytes)
    return createHash('sha256').update(bytes).digest('hex')
}

describe('sha256HexOfFile', () => {
    afterEach(() => expoFileSystemStub.reset())

    it('hashes a small file', async () => {
        const want = fileOf('file:///docs/small.hbc', 1000)
        await expect(sha256HexOfFile('file:///docs/small.hbc')).resolves.toBe(want)
    })

    it('hashes a bundle too large to hold in memory as one string', async () => {
        const want = fileOf('file:///docs/large.hbc', 2 * HEAP_LIMIT_CHARS)
        await expect(sha256HexOfFile('file:///docs/large.hbc')).resolves.toBe(want)
    })
})
