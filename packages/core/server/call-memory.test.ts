import {
    CALL_MEMORY,
    CEILING,
    KIB,
    partsOfCallMemory,
    roomAtLoad,
} from '@tinycld/core/server/internal/call-memory'
import { expect, test } from 'vitest'

const tooLarge = (
    load: number
) => `The load of the server code of core takes ${load} KiB, and the ceiling is ${CEILING} KiB.
Make the load smaller. A module that registers a route, a job or a hook must load at the start. Put what only some calls
need behind a dynamic import(). Never raise the ceiling: the number is the owner's.
A zod schema that is made when its module loads takes much more memory than its text.
To see which part grew, run this command on this branch and on the base branch:
CALL_MEMORY_PARTS=1 pnpm exec vitest run packages/core/server/call-memory.test.ts`

test('the load of the server code of core stays in its bound', {
    timeout: 120_000,
}, async () => {
    const load = CALL_MEMORY * KIB - (await roomAtLoad())
    // Also when the test passes: the number shows how much each change takes
    process.stdout.write(
        `load: ${load} KiB, the ceiling is ${CEILING} KiB (${process.platform} ${process.arch})\n`
    )
    expect(load, tooLarge(load)).toBeLessThanOrEqual(CEILING)
})

// No check, and many servers for each part: only for a person who looks for the part that grew
if (process.env.CALL_MEMORY_PARTS !== undefined) {
    test('the parts of the server code of core', { timeout: 600_000 }, async () => {
        for (const { part, kib } of await partsOfCallMemory())
            process.stdout.write(`${String(kib).padStart(6)} KiB  ${part}\n`)
    })
}
