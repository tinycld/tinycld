import { addPage, makeScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { connectAs } from '@tinycld/core/server/internal/test-server'
import { startSettling } from '@tinycld/core/server/internal/test-settle'
import { expect, onTestFinished, test } from 'vitest'

const SERVER = `
import { jobs, kv, rpc } from 'ferrobase:server'

// More than the 1 s of a transaction. The loop has a request in it, because the server also ends a loop that never waits
jobs.define('late', async ({ job, db }) => {
    await db.transaction(async tx => {
        const end = Date.now() + (job.attempt === 1 ? 1500 : 0)
        while (Date.now() < end) await tx.find('users', { limit: 1 })
        await kv.set('late', true)
    })
})
jobs.define('broken', async () => {
    await kv.set('attempts', ((await kv.get('attempts')) ?? 0) + 1)
    throw new Error('the job fails')
})
rpc.define('widgets.start', async name => { await jobs.enqueue(name, null) })
rpc.define('widgets.get', async key => kv.get(key))
`

test('settle waits for the next attempt of a job that was late, and not for that of a job that fails', async () => {
    const app = makeScratchApp({ 'server/index.ts': SERVER })
    onTestFinished(() => app.remove())
    addPage(app)
    const { server, settle } = await startSettling(app)
    onTestFinished(() => server.stop())
    const connection = await connectAs(server, await server.signIn({ role: 'member' }))
    onTestFinished(() => connection.close())

    await connection.call('widgets.start', 'late')
    await settle()
    expect(await connection.call('widgets.get', 'late')).toBe(true)

    await connection.call('widgets.start', 'broken')
    await settle()
    expect(await connection.call('widgets.get', 'attempts')).toBe(1)
})
