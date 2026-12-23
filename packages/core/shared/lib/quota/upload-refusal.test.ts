import { uploadRefusal } from '@tinycld/core/shared/lib/quota/upload-refusal'
import { describe, expect, test } from 'vitest'

const GB = 2 ** 30
const noLimit = { availableBytes: null, maxFileBytes: null }

describe('uploadRefusal', () => {
    test('passes each size with no limit', () => {
        expect(uploadRefusal(3 * GB, noLimit)).toBeNull()
    })

    test('passes a file that fits exactly', () => {
        expect(uploadRefusal(3 * GB, { availableBytes: 3 * GB, maxFileBytes: 3 * GB })).toBeNull()
    })

    test('tells the free space', () => {
        expect(uploadRefusal(3 * GB, { ...noLimit, availableBytes: 2 * GB })).toBe(
            'File is 3.0 GB. You have 2.0 GB of storage space left.'
        )
    })

    test('tells that there is no free space', () => {
        expect(uploadRefusal(1, { ...noLimit, availableBytes: 0 })).toBe(
            'File is 1 B. You have no storage space left.'
        )
    })

    test('passes an empty file with no free space', () => {
        expect(uploadRefusal(0, { ...noLimit, availableBytes: 0 })).toBeNull()
    })

    // No free space can make such a file pass, so it comes first
    test('tells the largest file before the free space', () => {
        expect(uploadRefusal(3 * GB, { availableBytes: 0, maxFileBytes: 2 * GB })).toBe(
            'File is 3.0 GB. The largest file you can upload is 2.0 GB.'
        )
    })
})
