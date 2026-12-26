import {
    CALL_MEMORY,
    FLOOR,
    partsOfCallMemory,
    roomAtLoad,
} from '@tinycld/core/server/internal/call-memory'
import { expect, test } from 'vitest'

const tooLittle = (
    room: number
) => `The load of the server code of core leaves ${room} KiB of the ${CALL_MEMORY} MiB of a call, and the floor is ${FLOOR} KiB.
A module that registers a route, a job or a hook must load at the start. Put what only some calls need behind a dynamic import(),
or change FLOOR in internal/call-memory.ts and give the reason there.
A zod schema that is made when its module loads takes much more memory than its text.
To see which part grew, run this command on this branch and on the base branch:
CALL_MEMORY_PARTS=1 pnpm exec vitest run packages/core/server/call-memory.test.ts`

test('the load of the server code of core leaves room in the memory of a call', {
    timeout: 120_000,
}, async () => {
    const room = await roomAtLoad()
    // Also when the test passes: the number shows how much each change takes
    process.stdout.write(
        `load: ${room} KiB of room, the floor is ${FLOOR} KiB (${process.platform} ${process.arch})\n`
    )
    expect(room, tooLittle(room)).toBeGreaterThanOrEqual(FLOOR)
})

// No check, and many servers for each part: only for a person who looks for the part that grew
if (process.env.CALL_MEMORY_PARTS !== undefined) {
    test('the parts of the server code of core', { timeout: 600_000 }, async () => {
        for (const { part, kib } of await partsOfCallMemory())
            process.stdout.write(`${String(kib).padStart(6)} KiB  ${part}\n`)
    })
}
