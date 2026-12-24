// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { usePublication } from '@tinycld/core/client/internal/lib/web-forms/use-publication'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { UNKNOWN_OUTCOME_MESSAGE } from '@tinycld/core/client/lib/errors'
import { insert, rows } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import type { PublicationValues } from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

let server: TestServer
let db: Db
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'admin' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    db = openDb({ url: server.url, auth }, id)
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})

afterEach(() => {
    cleanup()
    stopNotices()
    vi.restoreAllMocks()
    db.close()
})

const NO_ANSWER = new FerrobaseError('unknown_outcome', 'the write may or may not be stored')

const reader = () => ({ id: db.userId, connection: db.connection })

async function newWebForm() {
    const id = newId()
    await insert(reader(), 'core/forms', {
        id,
        host: WEB_FORM_HOST_KEY,
        name: 'Order',
        slug: `order_${id.toLowerCase()}`,
        definition: {
            version: 1,
            pages: [{ key: 'main', title: 'Order' }],
            fields: [],
            rules: [],
            defaults: {},
            submit: { required: [] },
        },
        is_default: false,
        archived: false,
        position: 1,
    })
    return id
}

const savedLinks = async (formId: string) =>
    (await rows(reader(), 'core/form_publications')).filter(({ form }) => form === formId)

/** Keeps the changes of the server from the rows of the page until `release`, as on a slow connection. */
function holdChanges() {
    const held: (() => void)[] = []
    let isHolding = true
    const later =
        <A extends unknown[]>(run: (...args: A) => void) =>
        (...args: A) => {
            if (isHolding) held.push(() => run(...args))
            else run(...args)
        }
    const { subscribe } = db.connection
    vi.spyOn(db.connection, 'subscribe').mockImplementation((collection, query, handlers) =>
        subscribe(collection, query, {
            ...handlers,
            onDelta: later(handlers.onDelta),
            onInsert: later(handlers.onInsert),
            onUpdate: later(handlers.onUpdate),
        })
    )
    return () => {
        isHolding = false
        for (const run of held) run()
    }
}

/** The Publish tab of a new form, with no link yet. */
async function openTab(formId: string) {
    const { result, until } = renderLiveHook(
        () => {
            const publication = usePublication(formId, 'Order')
            // As the inputs of the tab do
            publication.form.register('confirmation')
            publication.form.register('retentionDays')
            return publication
        },
        { db }
    )
    await until(({ canSave }) => expect(canSave).toBe(true))
    return {
        until,
        shown: () => result.current.form.getValues(),
        type: (values: Partial<PublicationValues>) =>
            act(() => {
                for (const [name, value] of Object.entries(values)) {
                    result.current.form.setValue(name as keyof PublicationValues, value, {
                        shouldDirty: true,
                    })
                }
            }),
        save: () => act(() => result.current.save()),
    }
}

const FIRST = { confirmation: 'First words', retentionDays: 30 }
// The days are again those of a new link, so the form alone does not know this change
const NEWEST = { confirmation: 'Newest words', retentionDays: 90 }

describe('a second save of a new link after a lost answer', () => {
    // The slow connection: the second save starts before the page has the row of the first one
    test.each([
        { isSlow: false, isStored: true },
        { isSlow: true, isStored: true },
        { isSlow: false, isStored: false },
    ])('gives one link with the newest values, and no typed text goes: %o', async given => {
        const { isSlow, isStored } = given
        const formId = await newWebForm()
        const release = isSlow ? holdChanges() : () => {}
        const tab = await openTab(formId)
        const { write } = db.connection
        const writes = vi.spyOn(db.connection, 'write')
        writes.mockImplementationOnce(async (...args) => {
            if (isStored) await write(...args)
            throw NO_ANSWER
        })
        tab.type(FIRST)
        tab.save()
        await tab.until(({ isSaving }) => {
            expect(notices).toMatchObject([{ body: UNKNOWN_OUTCOME_MESSAGE }])
            expect(isSaving).toBe(false)
        })
        expect(tab.shown()).toMatchObject(FIRST)
        const [first] = await savedLinks(formId)
        expect(first !== undefined).toBe(isStored)
        // The row comes by itself
        if (isStored && !isSlow) await tab.until(({ embed }) => expect(embed).not.toBeNull())
        expect(tab.shown()).toMatchObject(FIRST)

        tab.type(NEWEST)
        tab.save()
        await vi.waitFor(async () =>
            expect(await savedLinks(formId)).toMatchObject([
                { confirmation: 'Newest words', retention_days: 90 },
            ])
        )
        release()
        await tab.until(({ embed, isDirty, isSaving }) => {
            expect(embed).not.toBeNull()
            expect({ isDirty, isSaving }).toEqual({ isDirty: false, isSaving: false })
        })
        expect(notices).toHaveLength(1)
        expect(tab.shown()).toMatchObject(NEWEST)
        const [link, ...others] = await savedLinks(formId)
        expect(others).toEqual([])
        // Pages embed the token, so no save may change it
        if (first) expect(link).toMatchObject({ id: first.id, token: first.token })
    })
})
