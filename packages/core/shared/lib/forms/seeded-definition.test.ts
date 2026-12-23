import seeded from '@tinycld/core/shared/internal/lib/forms/fixtures/seeded-definition.json'
import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { describe, expect, it } from 'vitest'
import { definitionSchema, validateDefinitionForHost } from './definition'
import { defaultDefinitionFor } from './host'

// The file holds the whole JSON of the seeded form of the widget host, so a change of its shape shows here
describe('the definition the server seeds', () => {
    it('parses and is valid for its host', () => {
        const parsed = definitionSchema.safeParse(seeded)
        expect(parsed.error?.issues ?? []).toEqual([])
        expect(parsed.success && validateDefinitionForHost(parsed.data, widgetHost)).toEqual([])
    })
    it('matches what the client would seed', () => {
        expect(definitionSchema.parse(seeded)).toEqual(defaultDefinitionFor(widgetHost))
    })
})
