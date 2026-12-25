// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { CHANGED_MEANWHILE, fieldNotesOf } from '@tinycld/core/client/internal/lib/forms/live-notes'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { usePublication } from '@tinycld/core/client/internal/lib/web-forms/use-publication'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { UNKNOWN_OUTCOME_MESSAGE } from '@tinycld/core/client/lib/errors'
import { insert, rows, update } from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { WEB_FORM_HOST_KEY } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import type { PublicationValues } from '@tinycld/core/shared/internal/lib/web-forms/publication-schema'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

/** Takes the place of the next write of the client itself, below all that the app adds to a write. */
const network = vi.hoisted(() => ({
    loseNext: undefined as ((send: () => Promise<void>) => Promise<void>) | undefined,
}))
vi.mock('@ferrobase/client', async importOriginal => {
    const client = await importOriginal<typeof import('@ferrobase/client')>()
    const connect = (options: Parameters<typeof client.connect>[0]) => {
        const connection = client.connect(options)
        const { write } = connection
        connection.write = (...args) => {
            const { loseNext } = network
            network.loseNext = undefined
            const send = () => write(...args)
            return loseNext ? loseNext(send) : send()
        }
        return connection
    }
    return { ...client, connect }
})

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

/** Another error for each write, as the client gives it: the app knows the rows of a lost write by its error. */
const noAnswer = () => new FerrobaseError('unknown_outcome', 'the write may or may not be stored')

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
    const drawn: boolean[] = []
    const { result, until } = renderLiveHook(
        () => {
            const publication = usePublication(formId, 'Order')
            drawn.push(publication.isSaving)
            // As the inputs of the tab do
            publication.form.register('confirmation')
            publication.form.register('retentionDays')
            return publication
        },
        { db }
    )
    // With the link there, the button waits for a change
    await until(({ canSave, embed }) => expect(canSave || embed !== null).toBe(true))
    return {
        until,
        /** Each `isSaving` that was drawn. */
        drawn,
        noteOfDays: () => fieldNotesOf(result.current.form.control, 'retentionDays')?.theirs,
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

async function newLink(formId: string) {
    const id = newId()
    await insert(reader(), 'core/form_publications', {
        id,
        form: formId,
        token: '',
        enabled: true,
        allowed_domains: '',
        require_pow: false,
        confirmation: 'Thanks',
        retention_days: 90,
        max_upload_mb: 25,
    })
    return id
}

/** Saves, and the save gets no answer. */
async function loseSave(tab: Awaited<ReturnType<typeof openTab>>, isStored: boolean) {
    network.loseNext = async send => {
        if (isStored) await send()
        throw noAnswer()
    }
    tab.save()
    await tab.until(({ isSaving }) => {
        expect(notices).toMatchObject([{ body: UNKNOWN_OUTCOME_MESSAGE }])
        expect(isSaving).toBe(false)
    })
}

// The page does not know yet that another person wrote 45, and the user keeps the sent value, or types another one
test.each([
    30, 90, 60,
])('a save after a lost answer shows a value of another person first: %i', async days => {
    const formId = await newWebForm()
    const id = await newLink(formId)
    const release = holdChanges()
    const tab = await openTab(formId)
    const daysOnServer = async () => (await savedLinks(formId))[0]?.retention_days
    tab.type({ retentionDays: 30 })
    await loseSave(tab, true)
    await update(reader(), 'core/form_publications', id, { retention_days: 45 })
    if (days !== 30) tab.type({ retentionDays: days })
    tab.drawn.length = 0
    tab.save()
    await vi.waitFor(() => expect(notices).toHaveLength(2))
    // Nothing goes out in this press: the button is off for the look
    expect(tab.drawn).toContain(true)
    expect(notices[1]).toMatchObject({ body: CHANGED_MEANWHILE })
    expect(await daysOnServer()).toBe(45)
    expect(tab.noteOfDays()).toEqual({ value: 45 })
    expect(tab.shown().retentionDays).toBe(days)

    // The user saw it, and saves again
    tab.save()
    await tab.until(({ isDirty, isSaving }) =>
        expect({ isDirty, isSaving }).toEqual({ isDirty: false, isSaving: false })
    )
    expect(await daysOnServer()).toBe(days)
    release()
})

test('a second first save keeps what another person changed in the new link', async () => {
    const formId = await newWebForm()
    const release = holdChanges()
    const tab = await openTab(formId)
    tab.type({ confirmation: 'Mine' })
    await loseSave(tab, true)
    const [{ id }] = await savedLinks(formId)
    await update(reader(), 'core/form_publications', String(id), { max_upload_mb: 5 })
    tab.type({ confirmation: 'Newest' })
    tab.save()
    await vi.waitFor(async () =>
        expect(await savedLinks(formId)).toMatchObject([{ confirmation: 'Newest' }])
    )
    expect(await savedLinks(formId)).toMatchObject([{ max_upload_mb: 5 }])
    release()
})

describe('the old value again after a lost answer', () => {
    // The page has no row with the sent value, so for its store the old value is no difference
    test.each([
        true,
        false,
    ])('is on the server after the save, first save stored: %s', async isStored => {
        const formId = await newWebForm()
        await newLink(formId)
        const release = holdChanges()
        const tab = await openTab(formId)
        const daysOnServer = async () => (await savedLinks(formId))[0]?.retention_days
        tab.type({ retentionDays: 30 })
        await loseSave(tab, isStored)
        await vi.waitFor(async () => expect(await daysOnServer()).toBe(isStored ? 30 : 90))

        tab.type({ retentionDays: 90 })
        await tab.until(({ isDirty }) => expect(isDirty).toBe(true))
        tab.save()
        await tab.until(({ isDirty, isSaving }) =>
            expect({ isDirty, isSaving }).toEqual({ isDirty: false, isSaving: false })
        )
        expect(await daysOnServer()).toBe(90)
        release()
        expect(tab.shown().retentionDays).toBe(90)
        expect(notices).toHaveLength(1)
    })
})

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
        tab.type(FIRST)
        await loseSave(tab, isStored)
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
