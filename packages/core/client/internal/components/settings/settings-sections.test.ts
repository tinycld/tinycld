import { automationSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/automation'
import { orgSettingsLinks } from '@tinycld/core/client/internal/components/settings/links/org'
import { settingsSections } from '@tinycld/core/client/internal/components/settings/settings-sections'
import { Box } from 'lucide-react-native'
import { describe, expect, test } from 'vitest'

const link = (
    id: string,
    group: 'Account' | 'This device' | 'Organization' | 'System' | 'About'
) => ({
    id,
    path: id,
    label: id,
    icon: Box,
    group,
})

// In another order than the groups, as the lists of two areas can be
const links = [
    link('account-about', 'About'),
    link('system-mail', 'System'),
    link('general', 'Organization'),
    link('account-phone', 'This device'),
    link('account-profile', 'Account'),
    { ...link('account-absent', 'Account'), isVisible: () => false },
    link('account-alerts', 'Account'),
]

const screens = (...ids: string[]) => ids.map(id => ({ id, label: id }))

const packages = [
    {
        name: 'shop',
        nav: { label: 'Shop' },
        settings: screens('account-cart', 'prices', 'system-till'),
    },
    { name: 'stock', nav: null, settings: screens('shelves') },
    { name: 'empty', nav: { label: 'Empty' }, settings: [] },
]

const shown = (role: 'owner' | 'admin' | 'member' | 'guest' | null) =>
    settingsSections(role, links, packages).map(
        ({ title, rows }) => `${title}: ${rows.map(row => row.testID).join(' ')}`
    )

const ACCOUNT = 'Account: settings-link-account-profile settings-link-account-alerts'
const DEVICE = 'This device: settings-link-account-phone'
const ABOUT = 'About: settings-link-account-about'

describe('settingsSections', () => {
    test('an owner sees each group, in order', () => {
        expect(shown('owner')).toEqual([
            ACCOUNT,
            DEVICE,
            'Organization: settings-link-general',
            'System: settings-link-system-mail',
            'Shop: settings-account-shop-account-cart settings-org-shop-prices settings-system-shop-system-till',
            'stock: settings-org-stock-shelves',
            ABOUT,
        ])
    })

    test('an admin sees no screen of the system', () => {
        expect(shown('admin')).toEqual([
            ACCOUNT,
            DEVICE,
            'Organization: settings-link-general',
            'Shop: settings-account-shop-account-cart settings-org-shop-prices',
            'stock: settings-org-stock-shelves',
            ABOUT,
        ])
    })

    test.each(['member', 'guest', null] as const)('the role %s sees only its account', role => {
        expect(shown(role)).toEqual([
            ACCOUNT,
            DEVICE,
            'Shop: settings-account-shop-account-cart',
            ABOUT,
        ])
    })

    test('a guest does not see a row of the account that is not for guests', () => {
        const all = [...links, { ...link('account-robots', 'Account'), isForGuests: false }]
        const idsOf = (role: string | null) =>
            settingsSections(role, all, [])
                .flatMap(({ rows }) => rows)
                .map(({ path }) => path)
        // Of a role that is not known yet, the row would go away again
        for (const role of ['guest', null]) expect(idsOf(role)).not.toContain('account-robots')
        for (const role of ['member', 'admin', 'owner']) {
            expect(idsOf(role)).toContain('account-robots')
        }
        const rules = automationSettingsLinks.find(({ path }) => path === 'rules')
        expect(rules?.isForGuests).toBe(false)
    })

    test('a row of an operator function needs each of its groups', () => {
        const operatorGroups = ['packages', 'settings:upgrades'] as const
        const all = [...links, { ...link('system-robots', 'System'), operatorGroups }]
        const idsOf = (role: string | null, groups?: string[]) =>
            settingsSections(role, all, [], groups)
                .flatMap(({ rows }) => rows)
                .map(({ path }) => path)
        expect(idsOf('owner', ['packages', 'settings:*'])).toContain('system-robots')
        expect(idsOf('owner', ['packages', 'settings:upgrades'])).toContain('system-robots')
        // Before the groups are known, and with one of them only
        for (const groups of [undefined, [], ['packages'], ['settings:*']]) {
            expect(idsOf('owner', groups)).not.toContain('system-robots')
        }
        // The id of the row is of the system, which is for the owner
        expect(idsOf('admin', ['packages', 'settings:*'])).not.toContain('system-robots')
        expect(orgSettingsLinks.find(({ path }) => path === 'sign-in-security')).toMatchObject({
            operatorGroups: ['mfa'],
        })
    })

    test('a row has the address below the settings page', () => {
        const rows = settingsSections('owner', links, packages).flatMap(section => section.rows)
        expect(rows.find(row => row.testID === 'settings-link-general')?.path).toBe('general')
        expect(rows.find(row => row.testID === 'settings-org-shop-prices')?.path).toBe(
            'shop/prices'
        )
    })
})
