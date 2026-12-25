// A job of each day that never comes to its end: the administrators hear of it, and not of one bad day.

import type { Db } from 'ferrobase:server'
import {
    type DailyWork,
    noteEnd,
    noteStart,
} from '@tinycld/core/server/internal/automation/daily-work'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { expect, test, vi } from 'vitest'

const WORK: DailyWork = { name: 'prune', title: 'Old runs stay', body: 'Look at the log.' }

function fake() {
    const stored = new Map<string, unknown>()
    const kv = {
        get: async (key: string) => stored.get(key) ?? null,
        set: async (key: string, value: unknown) => stored.set(key, value),
        delete: async (key: string) => stored.delete(key),
    }
    const notifyAdministrators = vi.fn(async (_request: object) => {})
    const log = { error: vi.fn() }
    const server = { kv, log, notify: { notifyAdministrators } } as unknown as EngineServer
    /** A new job of the day. Each job has its own answers of the transactions, as on the server. */
    function newJob() {
        const answers = new Map<string, unknown>()
        const db = {
            async transaction(work: () => Promise<unknown>, { key }: { key: string }) {
                expect(key).toMatch(/^[\w-]{16,64}$/)
                const before = new Map(stored)
                try {
                    if (!answers.has(key)) answers.set(key, await work())
                    return answers.get(key)
                } catch (error) {
                    stored.clear()
                    for (const [name, value] of before) stored.set(name, value)
                    throw error
                }
            },
        } as unknown as Db
        return () => noteStart(WORK, db, server)
    }
    return { newJob, end: () => noteEnd(WORK, server), log, notifyAdministrators }
}

test('the administrators hear one time of a work with no end in three days', async () => {
    const { newJob, notifyAdministrators } = fake()
    for (let day = 0; day < 3; day++) await newJob()()
    expect(notifyAdministrators).not.toHaveBeenCalled()
    for (let day = 0; day < 3; day++) await newJob()()
    expect(notifyAdministrators).toHaveBeenCalledExactlyOnceWith({
        type: 'core.repeated_work.no_end',
        title: 'Old runs stay',
        body: 'Look at the log.',
    })
})

test('the tries of one job are one day', async () => {
    const { newJob, notifyAdministrators } = fake()
    const start = newJob()
    for (let attempt = 0; attempt < 5; attempt++) await start()
    expect(notifyAdministrators).not.toHaveBeenCalled()
})

test('a work that came to its end starts the count again', async () => {
    const { newJob, end, notifyAdministrators } = fake()
    for (let day = 0; day < 10; day++) {
        await newJob()()
        if (day % 3 === 2) await end()
    }
    expect(notifyAdministrators).not.toHaveBeenCalled()
})

test('a notice that fails does not stop the work, and comes the next day', async () => {
    const { newJob, log, notifyAdministrators } = fake()
    notifyAdministrators.mockRejectedValueOnce(new Error('the disk is full'))
    for (let day = 0; day < 4; day++) await newJob()()
    expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.daily_work', expect.any(String), {
        work: 'prune',
        error: 'Error',
    })
    await newJob()()
    await newJob()()
    expect(notifyAdministrators).toHaveBeenCalledTimes(2)
})
