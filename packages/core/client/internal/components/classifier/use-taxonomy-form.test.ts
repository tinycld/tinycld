// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import { useTaxonomyForm } from '@tinycld/core/client/internal/components/classifier/use-taxonomy-form'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { useController, useWatch } from '@tinycld/core/client/ui/form'
import { insert, remove, rows, update } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

const TAXONOMY = 'core/classifier_labels'

let server: TestServer
let opened: Db[] = []
let app: string

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

beforeEach(() => {
    app = `app-${newId()}`
})
afterEach(() => {
    cleanup()
    for (const db of opened) db.close()
    opened = []
    vi.restoreAllMocks()
})

async function openAs(role: string): Promise<Db> {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    opened.push(db)
    return db
}
const clientOf = (db: Db) => ({ id: db.userId, connection: db.connection })

/** The form of a member with the labels A and B, and the input of the first name. */
async function open() {
    const db = await openAs('member')
    const ids = [newId(), newId()]
    for (const [position, name] of ['A', 'B'].entries()) {
        const label = { id: newId(), name, color: 'red', scope: 'personal', user: db.userId }
        await insert(clientOf(db), 'core/labels', label)
        await insert(clientOf(db), TAXONOMY, {
            id: ids[position],
            app,
            name,
            label: label.id,
            assign_when: `It is ${name}`,
            auto_action: false,
            position,
            user: db.userId,
            scope: db.userId,
        })
    }
    const seen: { isReady: boolean; count: number }[] = []
    const view = renderLiveHook(
        () => {
            const form = useTaxonomyForm(app, 'personal', [])
            const { control } = form
            const { field } = useController({ control, name: 'rows.0.name' })
            const typed = useWatch({ control, name: 'rows' })
            seen.push({ isReady: form.isReady, count: form.rows.length })
            return { form, field, names: typed.map(({ name }) => name) }
        },
        { db }
    )
    await view.until(({ form }) => expect(form.isReady).toBe(true))
    const { result } = view
    /** As the input of the row does it. */
    const type = (text: string) =>
        act(async () => {
            result.current.field.onChange(text)
            result.current.form.clearRefusal()
        })
    const press = (run: (form: ReturnType<typeof useTaxonomyForm>) => void) =>
        act(async () => run(result.current.form))
    const storedNames = async () =>
        (await rows(clientOf(db), TAXONOMY))
            .filter(row => row.app === app)
            .sort((a, b) => Number(a.position) - Number(b.position))
            .map(({ name }) => name)
    return { db, ids, seen, type, press, storedNames, ...view }
}

/** Holds the next save until the test releases it. */
function holdSave({ connection }: Db) {
    const { write } = connection
    let release = () => {}
    let refuse = (_: Error) => {}
    const held = vi.spyOn(connection, 'write').mockImplementationOnce(
        (...args) =>
            new Promise((resolve, reject) => {
                release = () => resolve(write.apply(connection, args))
                refuse = reject
            })
    )
    return { held, release: () => release(), refuse: (error: Error) => refuse(error) }
}

test('no render says that the list is ready before the form has its rows', async () => {
    const { seen } = await open()
    expect(seen.filter(({ isReady }) => isReady).map(({ count }) => count)).not.toContain(0)
})

test('the form follows the server until the user changes it', async () => {
    const { db, ids, type, press, until, result } = await open()
    const rename = (name: string) => update(clientOf(db), TAXONOMY, `${ids[1]}`, { name })
    await rename('B2')
    await until(({ names }) => expect(names).toEqual(['A', 'B2']))
    expect(result.current.form.canSave).toBe(false)

    await type('A typed')
    await rename('B3')
    await press(form => form.moves.step(`${ids[0]}`, 'down', () => {}))
    expect(result.current.names).toEqual(['B2', 'A typed'])

    // The form is as it was at its start, so it follows again
    await press(form => form.moves.step(`${ids[0]}`, 'up', () => {}))
    await type('A')
    await until(({ names }) => expect(names).toEqual(['A', 'B3']))
})

test('a row that another page removes goes away, and the others keep their texts', async () => {
    const { db, ids, until } = await open()
    await remove(clientOf(db), TAXONOMY, `${ids[0]}`)
    await until(({ names }) => expect(names).toEqual(['B']))
})

test('a save shows the saved rows, and has nothing more to save', async () => {
    const { type, press, until, storedNames } = await open()
    await type(' A2 ')
    await press(form => form.submit())
    await until(({ form, names }) => {
        expect(names).toEqual(['A2', 'B'])
        expect([form.isSaving, form.canSave]).toEqual([false, false])
    })
    expect(await storedNames()).toEqual(['A2', 'B'])
})

test('text typed during a save stays, and the next save writes it', async () => {
    const { db, type, press, until, storedNames } = await open()
    const { held, release } = holdSave(db)
    await type('A2')
    await press(form => form.submit())
    await until(({ form }) => expect(form.isSaving).toBe(true))
    await vi.waitFor(() => expect(held).toHaveBeenCalledTimes(1))
    await type('A3')
    await act(async () => release())
    await until(({ form, names }) => {
        expect(form.isSaving).toBe(false)
        expect(names).toEqual(['A3', 'B'])
        expect(form.canSave).toBe(true)
    })
    expect(await storedNames()).toEqual(['A2', 'B'])
    await press(form => form.submit())
    await until(({ form }) => expect([form.isSaving, form.canSave]).toEqual([false, false]))
    expect(await storedNames()).toEqual(['A3', 'B'])
})

test('a refusal above the buttons goes away with the next change', async () => {
    const { db, ids, type, press, until, result } = await open()
    const changes = [
        () => type('A3'),
        () => press(form => form.moves.step(`${ids[0]}`, 'down', () => {})),
        () => press(form => form.remove(1)),
    ]
    await type('A2')
    for (const change of changes) {
        const { held, refuse } = holdSave(db)
        await press(form => form.submit())
        await vi.waitFor(() => expect(held).toHaveBeenCalled())
        await act(async () => refuse(new FerrobaseError('rule_denied', 'no')))
        const message = 'You cannot change these labels.'
        await until(({ form }) => expect(form.listErrors.root.message).toBe(message))
        await change()
        // The form can have a message of its own there, about the number of the rows
        expect(result.current.form.listErrors.root.message).not.toBe(message)
        held.mockRestore()
    }
})
