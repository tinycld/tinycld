import {
    CALL_MEMORY,
    freeCallMemory,
    partsOfCallMemory,
} from '@tinycld/core/server/internal/call-memory'
import { expect, test } from 'vitest'

/**
 * The least memory in KiB that the server code of core leaves for the data of a call: 8,500 by the owner's decision of
 * 2026-12-25, interim until the pin has Ferrobase gap G125. The largest need of a real call that the floor was made for is
 * the list of persons with 4,300 users: 7,805 KiB, measured on a Mac, and about 8,641 expected on Linux. So between 8,500
 * and that need, the check no longer proves that this call fits: it only bounds the growth of the code. A submit of a form
 * with a very large definition needs more still: see `docs/v1/call-memory.md`. A server on Linux leaves about 660 KiB less
 * than one on macOS, so a change can pass on a Mac and fail in CI.
 *
 * Remove or raise when the pin has G125.
 */
const FLOOR = 8500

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
