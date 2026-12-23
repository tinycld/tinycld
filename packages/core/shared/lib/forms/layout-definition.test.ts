import layoutDefinition from '@tinycld/core/shared/internal/lib/forms/fixtures/layout-definition.json'
import layoutHosts from '@tinycld/core/shared/internal/lib/forms/fixtures/layout-hosts.json'
import { describe, expect, it } from 'vitest'
import { definitionSchema, validateDefinitionForHost } from './definition'
import { defaultDefinitionFor, hostDefListSchema } from './host'

// layout-hosts.json is a host with a layout, and layout-definition.json the whole JSON of its seeded form. The
// set_value action has a null value, which the seed writes as `"value": null`: the shape definitionSchema gives back
// when it parses that action, so a stored form re-reads unchanged.
describe('the default definition of a host with a layout', () => {
    const [host] = hostDefListSchema.parse(layoutHosts.hosts)

    it('parses the emitted host without losing its layout', () => {
        const emitted = layoutHosts.hosts.map(({ pkgSlug: _pkgSlug, ...rest }) => rest)
        expect(hostDefListSchema.parse(layoutHosts.hosts)).toEqual(emitted)
    })

    it('matches what the server seeds', () => {
        expect(defaultDefinitionFor(host)).toEqual(layoutDefinition)
    })

    it('parses and is valid for its host', () => {
        const parsed = definitionSchema.safeParse(layoutDefinition)
        expect(parsed.error?.issues ?? []).toEqual([])
        expect(parsed.success && validateDefinitionForHost(parsed.data, host)).toEqual([])
    })
})
