import { requireSettingsLink } from '@tinycld/core/client/internal/components/settings/require-settings-link'
import { describe, expect, test } from 'vitest'

const links = [{ id: 'widgets' }, { id: 'account-gadgets' }]

describe('requireSettingsLink', () => {
    test('gives the row that has the id', () => {
        expect(requireSettingsLink(links, 'account-gadgets')).toBe(links[1])
    })

    test('names the id and the directory when no row has it', () => {
        expect(() => requireSettingsLink(links, 'gadgets')).toThrow(
            'No row of the settings page has the id "gadgets". Add the row to a list in client/internal/components/settings/links/.'
        )
    })
})
