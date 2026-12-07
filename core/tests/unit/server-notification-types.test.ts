import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { serverNotificationTypes } from '@tinycld/core/lib/packages/server-notification-types'
import { afterEach, describe, expect, it } from 'vitest'

// A fictional package's Go server, written to a temp dir.
let dir = ''
function serverWith(files: Record<string, string>): string {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-types-'))
    for (const [name, source] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
        fs.writeFileSync(path.join(dir, name), source)
    }
    return dir
}
afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
    dir = ''
})

describe('serverNotificationTypes', () => {
    it('reads quoted types, constants and one-line literals', () => {
        const server = serverWith({
            'a.go': `package gizmos
const gizmoBuilt = "gizmo_built"
func a() {
    notify.NotifyUser(app, notify.NotifyParams{
        Type: "gizmo_shared",
        Title: "x",
    })
    notify.NotifyUser(app, notify.NotifyParams{Type: gizmoBuilt, Title: "y"})
}`,
        })
        const { types, unresolved } = serverNotificationTypes(server)
        expect([...types].sort()).toEqual(['gizmo_built', 'gizmo_shared'])
        expect([...unresolved]).toEqual([])
    })

    it('reads the files in subdirectories of the server', () => {
        const server = serverWith({
            'a.go': 'package gizmos',
            'jobs/b.go': `package jobs
func b() { notify.NotifyUser(app, notify.NotifyParams{Type: "gizmo_job_done"}) }`,
        })
        expect([...serverNotificationTypes(server).types]).toEqual(['gizmo_job_done'])
    })

    it('resolves a variable through every string it is assigned', () => {
        const server = serverWith({
            'a.go': `package gizmos
func a(ok bool) {
    title, typ := "Built", "gizmo.built"
    if !ok {
        title, typ = "Failed", "gizmo.failed"
    }
    notify.Administrators(app, notify.NotifyParams{Type: typ, Title: title})
}`,
        })
        const { types, unresolved } = serverNotificationTypes(server)
        expect([...types].sort()).toEqual(['gizmo.built', 'gizmo.failed'])
        expect([...unresolved]).toEqual([])
    })

    it('reports a type it cannot resolve, so the test calling it fails', () => {
        const server = serverWith({
            'a.go': `package gizmos
func a(kind string) { notify.NotifyUser(app, notify.NotifyParams{Type: kind}) }`,
        })
        expect([...serverNotificationTypes(server).unresolved]).toEqual(['kind'])
    })

    it('skips test files', () => {
        const server = serverWith({
            'a_test.go': `package gizmos
func t() { notify.NotifyUser(app, notify.NotifyParams{Type: "only_in_tests"}) }`,
        })
        expect([...serverNotificationTypes(server).types]).toEqual([])
    })
})
