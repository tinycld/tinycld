// Each area adds its rows to its own list, so only this test sees the rows of two areas together.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { coreSettingsLinks } from '@tinycld/core/client/internal/components/settings/core-settings-links'
import { audienceOf } from '@tinycld/core/client/internal/lib/settings-audience'
import { describe, expect, test } from 'vitest'

const ROUTES = resolve(import.meta.dirname, '../../../../../../app/a/(app)/settings')

const AUDIENCE_OF_GROUP = {
    Account: 'account',
    'This device': 'account',
    Organization: 'organization',
    System: 'system',
    About: 'account',
} as const

const repeated = (values: string[]) => values.filter((value, at) => values.indexOf(value) !== at)

describe('coreSettingsLinks', () => {
    test('each id and each path is there one time', () => {
        expect(repeated(coreSettingsLinks.map(link => link.id))).toEqual([])
        expect(repeated(coreSettingsLinks.map(link => link.path))).toEqual([])
    })

    test('the group of a row fits the audience that its id gives', () => {
        const wrong = coreSettingsLinks.filter(
            link => audienceOf(link.id) !== AUDIENCE_OF_GROUP[link.group]
        )
        expect(wrong.map(link => link.id)).toEqual([])
    })

    test('each path has its route file', () => {
        // A screen with screens of its own is a directory, and its `index` is the route of the path
        const missing = coreSettingsLinks.filter(link =>
            [`${link.path}.tsx`, `${link.path}/index.tsx`].every(
                file => !existsSync(resolve(ROUTES, file))
            )
        )
        expect(missing.map(link => link.path)).toEqual([])
    })
})
