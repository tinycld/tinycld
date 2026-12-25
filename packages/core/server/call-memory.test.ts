import {
    CALL_MEMORY,
    freeCallMemory,
    partsOfCallMemory,
} from '@tinycld/core/server/internal/call-memory'
import { expect, test } from 'vitest'

/**
 * The least memory in KiB that the server code of core leaves for the data of a call. A server on Linux leaves less than
 * one on macOS, so the number is for Linux: 300 KiB below the 9,563 KiB that CI had on 2026-12-24. A Mac had 10,223 KiB, so
 * a change can pass there and fail in CI.
 */
const FLOOR = 9263

const tooLittle = (
    free: number
) => `A call has ${CALL_MEMORY} MiB; ${free} KiB are left, and the floor is ${FLOOR} KiB. Each call loads all server code of core.
A module that registers a route, a job or a hook must load at the start. Put what only some calls need behind a dynamic import(),
or lower FLOOR in this file and give the reason there.
A zod schema that is made when its module loads takes much more memory than its text.
To see which part grew, run this command on this branch and on the base branch:
CALL_MEMORY_PARTS=1 pnpm exec vitest run packages/core/server/call-memory.test.ts`

test('the server code of core leaves memory for the data of a call', {
    timeout: 120_000,
}, async () => {
    const free = await freeCallMemory()
    // Also when the test passes: the number shows how much each change takes
    process.stdout.write(
        `call memory: ${free} KiB free, the floor is ${FLOOR} KiB (${process.platform} ${process.arch})\n`
    )
    expect(free, tooLittle(free)).toBeGreaterThanOrEqual(FLOOR)
})

// No check, and a server for each part: only for a person who looks for the part that grew
if (process.env.CALL_MEMORY_PARTS !== undefined) {
    test('the parts of the server code of core', { timeout: 600_000 }, async () => {
        for (const { part, kib } of await partsOfCallMemory())
            process.stdout.write(`${String(kib).padStart(6)} KiB  ${part}\n`)
    })
}
