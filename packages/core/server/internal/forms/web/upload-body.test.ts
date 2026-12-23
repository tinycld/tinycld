import { bodyDeadline } from '@tinycld/core/server/internal/forms/web/upload-body'
import { expect, test } from 'vitest'

// When a body with no next byte is too slow: 20 s of silence, or an average under 16 KB each second after 30 s.
const KB = 1024
const START = 1_000_000
const after = (ms: number, read: number) => bodyDeadline(START, START + ms, read) - START

test('20 s with no byte', () => {
    expect(after(0, 0)).toBe(20_000)
    expect(after(5_000, KB)).toBe(25_000)
})

test('the first 30 s have no least average', () => {
    expect(after(15_000, 0)).toBe(30_000)
    expect(after(29_000, KB)).toBe(30_000)
})

test('later, the average is 16 KB each second or more', () => {
    // 1 MB is 64 s at 16 KB each second
    expect(after(50_000, 1024 * KB)).toBe(64_000)
    // Far above the average, so only the silence can end it
    expect(after(40_000, 10 * 1024 * KB)).toBe(60_000)
    // Already under the average
    expect(after(70_000, 1024 * KB)).toBe(64_000)
})
