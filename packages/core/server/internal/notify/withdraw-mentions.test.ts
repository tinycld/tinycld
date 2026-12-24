import { bindNotifications, type NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { expect, test, vi } from 'vitest'

// The work of the job has its tests in `server/comments/index.test.ts`. These are the tries, with a database that fails.

const TRIES = 12
const PAYLOAD = {
    collection: 'widgets/comments',
    type: 'comment_mention',
    target: { collection: 'widgets/notes', id: 'plan' },
}

type Run = (context: { payload: unknown; job: { attempt: number }; db: unknown }) => Promise<void>

function withdrawJob() {
    const jobs = new Map<string, { run: Run; attempts: number | undefined }>()
    const log = { error: vi.fn() }
    const define = (name: string, run: Run, options?: { attempts?: number }) =>
        jobs.set(name, { run, attempts: options?.attempts })
    const server = { jobs: { define }, log, newId: () => 'id', push: {} }
    bindNotifications(server as unknown as NotifyServer, 'widgets')
    const job = jobs.get('widgets.notify.withdraw-mentions')
    if (job === undefined) throw new Error('no job')
    const db = { aggregate: () => Promise.reject(new Error('the disk is full')) }
    const run = (attempt: number) => job.run({ payload: PAYLOAD, job: { attempt }, db })
    return { attempts: job.attempts, log, run }
}

test('the job has tries for more than three hours', () => {
    expect(withdrawJob().attempts).toBe(TRIES)
})

test('only the last try writes to the log which mentions stay', async () => {
    const { run, log } = withdrawJob()
    await expect(run(TRIES - 1)).rejects.toThrow('the disk is full')
    expect(log.error).not.toHaveBeenCalled()
    await expect(run(TRIES)).rejects.toThrow('the disk is full')
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
        'notify.withdraw-mentions',
        expect.stringContaining('core does not try again'),
        { package: 'widgets', ...PAYLOAD }
    )
})
