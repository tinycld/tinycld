// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { insert, rows } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement } from 'react'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { TaxonomyEditor } from './TaxonomyEditor'

const TAXONOMY = 'core/classifier_labels'

let server: TestServer
let db: Db

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())
afterEach(() => {
    cleanup()
    db.close()
})

const client = () => ({ id: db.userId, connection: db.connection })

async function addLabel(app: string, name: string, position: number) {
    const label = { id: newId(), name, color: 'red', scope: 'personal', user: db.userId }
    await insert(client(), 'core/labels', label)
    await insert(client(), TAXONOMY, {
        id: newId(),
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

const editorOf = (app: string) =>
    createElement(
        DbProvider,
        { db },
        createElement(TaxonomyEditor, {
            app,
            scope: 'personal',
            presets: [],
            autoActionLabel: 'Archive',
            testID: 'labels',
            isVisible: true,
        })
    )

const namesOf = async (app: string) =>
    (await rows(client(), TAXONOMY))
        .filter(row => row.app === app)
        .sort((a, b) => Number(a.position) - Number(b.position))
        .map(row => row.name)

it('a save stays, and goes to its own app, when the editor goes to another app at once', async () => {
    const { id, token } = await server.signIn({ role: 'member' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
    const [one, two] = [`one-${newId()}`, `two-${newId()}`]
    // A list needs two labels
    for (const [position, end] of ['', ' too'].entries()) {
        await addLabel(one, `First${end}`, position)
        await addLabel(two, `Second${end}`, position)
    }

    const page = render(editorOf(one))
    const input = await screen.findByDisplayValue('First')
    await act(async () => {
        fireEvent.change(input, { target: { value: 'Typed' } })
    })
    // No wait between the press and the other app
    fireEvent.click(screen.getByTestId('labels-save'))
    page.rerender(editorOf(two))

    await screen.findByDisplayValue('Second')
    expect(screen.queryByDisplayValue('Typed')).toBeNull()
    await waitFor(async () => expect(await namesOf(one)).toEqual(['Typed', 'First too']))
    expect(await namesOf(two)).toEqual(['Second', 'Second too'])
})
