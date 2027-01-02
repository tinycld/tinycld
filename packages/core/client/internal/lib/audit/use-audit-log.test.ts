// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { act, cleanup } from '@testing-library/react'
import { useAuditLog } from '@tinycld/core/client/internal/lib/audit/use-audit-log'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

let app: ScratchApp
let server: TestServer
let db: Db

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
})

afterAll(async () => {
    cleanup()
    db?.close()
    await server?.stop()
    app?.remove()
})

/** 1,201 labels, 50 in each write: the entries of one write have the same time. */
async function makeLabels() {
    const ids = Array.from({ length: 1201 }, () => newId())
    for (let at = 0; at < ids.length; at += 50) {
        await db.connection.write(
            ids.slice(at, at + 50).map(id => ({
                op: 'insert',
                collection: 'core/labels',
                row: { id, name: id, color: 'red', scope: 'shared', user: null },
            }))
        )
    }
    return ids
}

// A live query has 1,000 rows at most, so the pages go on in more than one of them
test('the pages past 1,000 entries lose no entry and give none two times', async () => {
    const made = await makeLabels()
    const { until, result } = renderLiveHook(
        () => useAuditLog({ search: null, verb: null, type: 'core/labels', before: null }),
        { db }
    )
    await until(log => expect(log.isReady).toBe(true))
    while (result.current.hasMore) {
        const { length } = result.current.entries
        act(() => result.current.loadMore())
        await until(log => {
            expect(log.entries.length).toBeGreaterThan(length)
            expect(log.isLoadingMore).toBe(false)
        })
    }
    const { entries } = result.current
    expect(entries).toHaveLength(made.length)
    expect(new Set(entries.map(entry => entry.id)).size).toBe(made.length)
    expect(entries.map(entry => entry.resource_id).sort()).toEqual([...made].sort())
})
