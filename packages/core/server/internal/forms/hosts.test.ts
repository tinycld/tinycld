import type { FormHostDefInput } from '@tinycld/core/shared/lib/forms/host'
import { beforeEach, expect, test, vi } from 'vitest'

const widget: FormHostDefInput = {
    key: 'formsstub:widget',
    label: 'Widget',
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'name', 'form', 'fields'],
    builtin: [{ key: 'name', label: 'Name', kind: 'text', storage: 'column', required: true }],
}

// The registry is state of its module, so each test loads a new one
let registry: typeof import('./hosts')

beforeEach(async () => {
    vi.resetModules()
    registry = await import('./hosts')
})

test('has the hosts of core and each provided host, with the defaults of the schema', () => {
    const made = registry.provideFormHost(widget)
    expect(made.builtin[0]).toMatchObject({ key: 'name', locked: false, chrome: 'cell' })
    expect(registry.formHost('formsstub:widget')).toEqual(made)
    expect(registry.formHosts().map(host => host.key)).toEqual([
        'core:web_form',
        'formsstub:widget',
    ])
    expect(registry.formHost('formsstub:gadget')).toBeUndefined()
})

// With it alone, a package would make a host with no hooks, and nothing would check the writes of its records
test('a package has no way to provide a host without its hooks', async () => {
    const forPackages = await import('@tinycld/core/server/forms')
    expect(forPackages).toHaveProperty('bindFormHost')
    expect(forPackages).not.toHaveProperty('provideFormHost')
})

test('refuses a host that the schema refuses', () => {
    expect(() => registry.provideFormHost({ ...widget, key: 'widget' })).toThrow(
        'host key is <slug>:<name>'
    )
})

test('refuses a key that exists, also a key of core', () => {
    registry.provideFormHost(widget)
    expect(() => registry.provideFormHost(widget)).toThrow('formsstub:widget is provided twice')
    expect(() => registry.provideFormHost({ ...widget, key: 'core:web_form' })).toThrow(
        'core:web_form is provided twice'
    )
})

test.each([
    'core:gadget',
    'otherstub:gadget',
])('refuses the key %s for a collection of another package', key => {
    expect(() => registry.provideFormHost({ ...widget, key })).toThrow(
        `the key of a form host of formsstub/widgets starts with "formsstub:"`
    )
})

test.each(['formHost', 'formHosts'] as const)('refuses a host after a call of %s', read => {
    registry[read]('core:web_form')
    expect(() => registry.provideFormHost(widget)).toThrow('after the load')
})
