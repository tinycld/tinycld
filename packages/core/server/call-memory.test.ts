import { freeCallMemory, partsOfCallMemory } from '@tinycld/core/server/internal/call-memory'
import { expect, test } from 'vitest'

/**
 * The least memory in KiB that the server code of core leaves for the data of a call, of 16 MiB. A server on Linux leaves
 * less than one on macOS, so the number is for Linux.
 */
const FLOOR = 9216

const TOO_LITTLE = `The server code of core leaves too little memory for the data of a call. Each call loads all of that code.
Put a large module that only some calls need behind a dynamic import(), or lower FLOOR in this file and give the reason there.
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
    expect(free, TOO_LITTLE).toBeGreaterThanOrEqual(FLOOR)
})

// No check, and a server for each part: only for a person who looks for the part that grew
if (process.env.CALL_MEMORY_PARTS !== undefined) {
    test('the parts of the server code of core', { timeout: 600_000 }, async () => {
        for (const { part, kib } of await partsOfCallMemory())
            process.stdout.write(`${String(kib).padStart(6)} KiB  ${part}\n`)
    })
}
