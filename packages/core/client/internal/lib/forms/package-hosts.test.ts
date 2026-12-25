import { coreFormHosts, formHostsOf } from '@tinycld/core/client/internal/lib/forms/package-hosts'
import type { FormHostContribution } from '@tinycld/core/client/lib/forms/host-ui'
import { log } from '@tinycld/core/client/lib/logger'
import type { FormHostDefInput } from '@tinycld/core/shared/lib/forms/host'
import { afterEach, describe, expect, it, vi } from 'vitest'

const host = (key: string, label: string): FormHostDefInput => ({
    key,
    label,
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'name', 'form', 'fields'],
    builtin: [{ key: 'name', label: 'Name', kind: 'text', storage: 'column' }],
})

const entry = (name: string, hosts: FormHostDefInput[], ui = noUi) => ({
    package: name,
    load: async () => ({ default: { hosts, ui } satisfies FormHostContribution }),
})

async function noUi() {
    return { default: { components: {} } }
}

const nameOf = (name: string) => `The ${name}`

const keysOf = async (entries: Parameters<typeof formHostsOf>[0]) =>
    (await formHostsOf(entries, nameOf)).hosts.map(found => found.key)

afterEach(() => vi.restoreAllMocks())

describe('the form hosts of packages', () => {
    it('come after the hosts of core, with the package and its name', async () => {
        const { hosts } = await formHostsOf(
            [entry('formsstub', [host('formsstub:widget', 'Widget')])],
            nameOf
        )
        expect(hosts.map(h => h.key)).toEqual([
            ...coreFormHosts.map(h => h.key),
            'formsstub:widget',
        ])
        expect(hosts.at(-1)).toMatchObject({ package: 'formsstub', packageName: 'The formsstub' })
        // The schema adds its defaults
        expect(hosts.at(-1)?.builtin[0]).toMatchObject({ required: false, chrome: 'cell' })
    })

    it('leave out a host that the schema refuses, with one error, and keep the others', async () => {
        const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
        const bad = { ...host('formsstub:bad', 'Bad'), key: 'bad' }
        const keys = await keysOf([entry('formsstub', [bad, host('formsstub:widget', 'Widget')])])
        expect(keys).toEqual(['core:web_form', 'formsstub:widget'])
        expect(logged).toHaveBeenCalledTimes(1)
        expect(logged.mock.calls[0]?.[2]).toMatchObject({ package: 'formsstub', key: 'bad' })
    })

    it('keep the first of two hosts with one key', async () => {
        const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
        const { hosts } = await formHostsOf(
            [
                entry('formsstub', [
                    host('formsstub:widget', 'First'),
                    host('formsstub:widget', 'Second'),
                ]),
            ],
            nameOf
        )
        expect(hosts.map(h => h.label)).toEqual(['Web form', 'First'])
        expect(logged).toHaveBeenCalledTimes(1)
    })

    it('refuse a key of core or of another package, with one error for each', async () => {
        const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
        const keys = await keysOf([
            entry('otherstub', [
                host('formsstub:widget', 'Of another package'),
                host('core:web_form', 'Of core'),
            ]),
            entry('formsstub', [host('formsstub:widget', 'Widget')]),
        ])
        expect(keys).toEqual(['core:web_form', 'formsstub:widget'])
        expect(logged).toHaveBeenCalledTimes(2)
        expect(logged.mock.calls[0]?.[2]).toMatchObject({ package: 'otherstub' })
    })

    it('keep the other packages when the file of one does not come, and try it again', async () => {
        const lost = entry('loststub', [host('loststub:widget', 'Lost')])
        const load = vi
            .fn(lost.load)
            .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: x'))
        const entries = [
            entry('formsstub', [host('formsstub:widget', 'Widget')]),
            { ...lost, load },
        ]
        const first = await formHostsOf(entries, nameOf)
        expect(first.isFailed).toBe(true)
        expect(first.hosts.map(h => h.key)).toEqual(['core:web_form', 'formsstub:widget'])
        const second = await formHostsOf(entries, nameOf)
        expect(second.isFailed).toBe(false)
        expect(second.hosts.map(h => h.key)).toContain('loststub:widget')
    })

    it('leave out a package whose entry fails or gives something else', async () => {
        const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
        const broken = { package: 'brokenstub', load: () => Promise.reject(new Error('no')) }
        const wrong = {
            package: 'wrongstub',
            load: async () => ({ default: {} as FormHostContribution }),
        }
        const keys = await keysOf([
            broken,
            wrong,
            entry('formsstub', [host('formsstub:widget', 'Widget')]),
        ])
        expect(keys).toEqual(['core:web_form', 'formsstub:widget'])
        expect(logged).toHaveBeenCalledTimes(2)
    })

    it('load the UI module of a package one time, when a form asks for it', async () => {
        const ui = vi.fn(noUi)
        const { hosts } = await formHostsOf(
            [
                entry(
                    'formsstub',
                    [host('formsstub:widget', 'Widget'), host('formsstub:order', 'Order')],
                    ui
                ),
            ],
            nameOf
        )
        expect(ui).not.toHaveBeenCalled()
        const [widget, order] = hosts.slice(-2)
        const [first, second] = await Promise.all([widget?.ui(), order?.ui()])
        expect(first).toBe(second)
        await widget?.ui()
        expect(ui).toHaveBeenCalledTimes(1)
    })

    it('try the UI module again after a load that failed', async () => {
        const ui = vi.fn(noUi).mockRejectedValueOnce(new Error('offline'))
        const { hosts } = await formHostsOf(
            [entry('formsstub', [host('formsstub:widget', 'Widget')], ui)],
            nameOf
        )
        const widget = hosts.at(-1)
        await expect(widget?.ui()).rejects.toThrow('offline')
        await expect(widget?.ui()).resolves.toEqual({ components: {} })
    })
})
