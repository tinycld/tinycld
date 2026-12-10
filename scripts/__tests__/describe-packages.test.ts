import { describe, expect, it, vi } from 'vitest'
import type { PortsFeature } from '../describe-packages'
import {
    manifestToConfigPkg,
    schemaTypeName,
    validateEventSources,
    validateNavShortcuts,
    validateNotificationTypes,
    validatePorts,
    validateRecordLabels,
    validateSidebarContributions,
} from '../describe-packages'
import type { PackageManifest } from '../load-manifest'

describe('schemaTypeName', () => {
    it('PascalCases the slug + Schema', () => {
        expect(schemaTypeName('doodads')).toBe('DoodadsSchema')
        expect(schemaTypeName('gizmo-import')).toBe('GizmoImportSchema')
    })
})

describe('manifestToConfigPkg', () => {
    it('derives flags from manifest presence', () => {
        const cp = manifestToConfigPkg('@tinycld/doodads', {
            name: 'Doodads',
            slug: 'doodads',
            version: '0.1.0',
            description: 'd',
            collections: { register: 'collections', types: 'types' },
            sidebar: { component: 'sidebar' },
            seed: { script: 'seed' },
            routes: { directory: 'screens' },
        })
        expect(cp.hasRegister).toBe(true)
        expect(cp.schemaType).toBe('DoodadsSchema')
        expect(cp.hasSidebar).toBe(true)
        expect(cp.hasProvider).toBe(false)
        expect(cp.hasSeed).toBe(true)
        expect(cp.settings).toEqual([])
    })

    it('settings-only package has no register and empty schemaType', () => {
        const cp = manifestToConfigPkg('@tinycld/gizmo-import', {
            name: 'T',
            slug: 'gizmo-import',
            version: '0.1.0',
            description: 'd',
            settings: [{ slug: 'g', component: 'settings/takeout', label: 'Import' }],
            systemSettings: [
                { slug: 'mail', component: 'system-settings/provider', label: 'Mail Provider' },
            ],
        })
        expect(cp.hasRegister).toBe(false)
        expect(cp.schemaType).toBe('')
        expect(cp.settings).toEqual([{ slug: 'g', component: 'settings/takeout', label: 'Import' }])
        expect(cp.systemSettings).toEqual([
            { slug: 'mail', component: 'system-settings/provider', label: 'Mail Provider' },
        ])
        expect(cp.slots).toEqual([])
        expect(cp.sidebarContributions).toEqual([])
    })

    it('passes accountSettings through, defaulting to [] when omitted', () => {
        const withAccount = manifestToConfigPkg('@tinycld/gizmo-import', {
            name: 'T',
            slug: 'gizmo-import',
            version: '0.1.0',
            description: 'd',
            accountSettings: [{ slug: 'g', component: 'settings/takeout', label: 'Import' }],
        })
        expect(withAccount.accountSettings).toEqual([
            { slug: 'g', component: 'settings/takeout', label: 'Import' },
        ])
        expect(withAccount.settings).toEqual([])

        const without = manifestToConfigPkg('@tinycld/doodads', {
            name: 'Doodads',
            slug: 'doodads',
            version: '0.1.0',
            description: 'd',
        })
        expect(without.accountSettings).toEqual([])
    })

    it('defaults systemSettings to [] when the manifest omits it', () => {
        const cp = manifestToConfigPkg('@tinycld/doodads', {
            name: 'Doodads',
            slug: 'doodads',
            version: '0.1.0',
            description: 'd',
        })
        expect(cp.systemSettings).toEqual([])
    })

    it('passes through slots and sidebarContributions, defaulting order to 0', () => {
        const cp = manifestToConfigPkg('@tinycld/sprockets-slots', {
            name: 'Sprockets Slots',
            slug: 'sprockets-slots',
            version: '0.1.0',
            description: 'd',
            sidebarContributions: [
                {
                    target: 'sprockets',
                    slot: 'sidebar.after-sprockets',
                    component: 'sidebar-contributions/booking-pages',
                },
            ],
        })
        expect(cp.sidebarContributions).toEqual([
            {
                target: 'sprockets',
                slot: 'sidebar.after-sprockets',
                component: 'sidebar-contributions/booking-pages',
                order: 0,
            },
        ])
    })

    it('rejects duplicate slot names in manifest.slots', () => {
        expect(() =>
            manifestToConfigPkg('@tinycld/sprockets', {
                name: 'Sprockets',
                slug: 'sprockets',
                version: '0.1.0',
                description: 'd',
                slots: ['sidebar.after-sprockets', 'sidebar.after-sprockets'],
            })
        ).toThrow(/duplicate slot name 'sidebar\.after-sprockets'/)
    })

    it('maps manifest.automation.definitions to ConfigPkg.automation', () => {
        const pkg = manifestToConfigPkg('@tinycld/doodads', {
            name: 'Doodads',
            slug: 'doodads',
            version: '0.1.0',
            description: 'd',
            automation: { definitions: 'automation' },
        })
        expect(pkg.automation).toBe('automation')
    })

    it('leaves ConfigPkg.automation undefined when the manifest has none', () => {
        const pkg = manifestToConfigPkg('@tinycld/doodads', {
            name: 'Doodads',
            slug: 'doodads',
            version: '0.1.0',
            description: 'd',
        })
        expect(pkg.automation).toBeUndefined()
    })

    it('maps manifest.notifications to ConfigPkg.notifications', () => {
        const pkg = manifestToConfigPkg('@acme/gizmos', {
            name: 'Gizmos',
            slug: 'gizmos',
            version: '0.1.0',
            description: 'd',
            notifications: { events: 'notify-events' },
        })
        expect(pkg.notifications).toEqual({ events: 'notify-events' })
    })

    // The client's static registry reads `terms` off the generated manifest to
    // know which packages to close until the owner accepts them.
    it('passes manifest.terms through on the manifest', () => {
        const pkg = manifestToConfigPkg('@acme/gizmos', {
            name: 'Gizmos',
            slug: 'gizmos',
            version: '0.1.0',
            description: 'd',
            terms: { file: 'TERMS.md', version: '1' },
        })
        expect(pkg.manifest.terms).toEqual({ file: 'TERMS.md', version: '1' })
    })

    // Settings → Notifications renders one switch per declared type, from the
    // generated manifest; core lists no package's types itself.
    it('passes manifest.notificationTypes through on the manifest', () => {
        const pkg = manifestToConfigPkg('@acme/gizmos', {
            name: 'Gizmos',
            slug: 'gizmos',
            version: '0.1.0',
            description: 'd',
            notificationTypes: [{ type: 'gizmo_done', label: 'Gizmos finished' }],
        })
        expect(pkg.manifest.notificationTypes).toEqual([
            { type: 'gizmo_done', label: 'Gizmos finished' },
        ])
    })

    it('lists the settings components of notification types', () => {
        const pkg = manifestToConfigPkg('@acme/gizmos', {
            name: 'Gizmos',
            slug: 'gizmos',
            version: '0.1.0',
            description: 'd',
            notificationTypes: [
                {
                    type: 'gizmo_done',
                    label: 'Gizmos finished',
                    settings: 'settings/GizmoBatching',
                },
                { type: 'gizmo_due', label: 'Gizmos due' },
            ],
        })
        expect(pkg.notificationSettings).toEqual([
            { type: 'gizmo_done', component: 'settings/GizmoBatching' },
        ])
    })

    it('leaves the manifest without terms when none are declared', () => {
        const pkg = manifestToConfigPkg('@acme/gizmos', {
            name: 'Gizmos',
            slug: 'gizmos',
            version: '0.1.0',
            description: 'd',
        })
        expect(pkg.manifest).not.toHaveProperty('terms')
    })
})

// manifestToConfigPkg copies a fixed list of fields, so a new manifest field is
// lost unless someone adds it there: `terms` was, and the client terms gate did
// nothing. `Required<>` makes tsc fail until a new field is set here; the test
// then fails until the field reaches the config or is listed in NOT_IN_CONFIG.
// Give every field an "on" value (true, a non-empty list) so its absence shows.
const everyField: Required<PackageManifest> = {
    name: 'Gizmo',
    slug: 'gizmo',
    version: '0.1.0',
    description: 'd',
    routes: { directory: 'screens' },
    publicRoutes: { directory: 'public' },
    nav: { label: 'Gizmo', icon: 'box', order: 1, shortcut: 'z' },
    migrations: { directory: 'pb-migrations' },
    hooks: { directory: 'pb-hooks' },
    collections: { register: 'collections', types: 'types' },
    sidebar: { component: 'sidebar' },
    provider: { component: 'provider' },
    settings: [{ slug: 's', component: 'settings/s', label: 'S' }],
    accountSettings: [{ slug: 'a', component: 'settings/a', label: 'A' }],
    systemSettings: [{ slug: 'y', component: 'system-settings/y', label: 'Y' }],
    slots: ['sidebar.after-gizmo'],
    sidebarContributions: [{ target: 'core', slot: 'setup-team', component: 'contrib' }],
    seed: { script: 'seed' },
    tests: { directory: 'tests' },
    build: { script: 'build' },
    server: { package: 'server', module: 'gizmo.example/server' },
    ports: [{ name: 'gizmo-sync', port: 1234 }],
    payloads: { package: 'server/api' },
    cli: { package: 'cli', module: 'gizmo.example/cli' },
    help: { directory: 'help' },
    search: { adapter: 'search-adapter' },
    automation: { definitions: 'automation' },
    notifications: { events: 'notify-events' },
    notificationTypes: [{ type: 'gizmo_done', label: 'Gizmos finished' }],
    forms: { hosts: 'form-hosts', ui: 'form-ui' },
    recordLabels: { gizmo_tags: { format: '{name}' } },
    eventSources: [{ target: 'gadgets', id: 'due', label: 'Due', module: 'source' }],
    eventSourceHost: true,
    repository: { url: 'https://example.com/gizmo' },
    dependencies: ['widgets'],
    peerVersions: { '@tinycld/core': '>=1' },
    setupSteps: [{ id: 'plan', label: 'Plan', module: 'setup/plan', order: 'a4' }],
    reportPanels: [{ path: 'gizmo/report', component: 'report-panel' }],
    terms: { file: 'TERMS.md', version: '1' },
}

// The ConfigPkg type requires these, so tsc fails if the copy drops one.
const REQUIRED_BY_CONFIG_TYPE = ['name', 'slug', 'version', 'description']

// Fields the client config does not carry, each with where it is read instead.
const NOT_IN_CONFIG: Partial<Record<keyof PackageManifest, string>> = {
    migrations: 'generate.ts links the directory into the server',
    hooks: 'generate.ts links the directory into the server',
    tests: 'test tooling reads it from manifest.ts',
    build: 'generate.ts runs the script before it emits',
    server: 'generate.ts and gen-server.ts wire the Go package',
    ports: 'gen-server.ts passes them to the supervisor',
    payloads: 'gen-payload-types.ts emits the API types',
    cli: 'generate.ts wires the CLI commands',
    help: 'generate.ts emits the help topics',
    peerVersions: 'the server solver reads it from pkg_registry.manifest_json',
    reportPanels: 'gen-report-panels.ts emits the panel registry',
}

describe('manifestToConfigPkg covers every manifest field', () => {
    const full = manifestToConfigPkg('@acme/gizmo', everyField)
    const fields = Object.keys(everyField) as (keyof PackageManifest)[]

    it('copies the fields the config type requires', () => {
        for (const key of REQUIRED_BY_CONFIG_TYPE) {
            expect(full.manifest[key], key).toBe(everyField[key as keyof PackageManifest])
        }
    })

    it.each(
        fields.filter(f => !REQUIRED_BY_CONFIG_TYPE.includes(f) && !(f in NOT_IN_CONFIG))
    )('the config changes when %s is removed', key => {
        const without = manifestToConfigPkg('@acme/gizmo', { ...everyField, [key]: undefined })
        expect(without).not.toEqual(full)
    })

    it.each(
        Object.keys(NOT_IN_CONFIG)
    )('the config ignores %s, which it lists as not in it', key => {
        const without = manifestToConfigPkg('@acme/gizmo', { ...everyField, [key]: undefined })
        expect(without).toEqual(full)
    })
})

describe('validateSidebarContributions', () => {
    const sprocketsHost = manifestToConfigPkg('@tinycld/sprockets', {
        name: 'Sprockets',
        slug: 'sprockets',
        version: '0.1.0',
        description: 'd',
        slots: ['sidebar.after-sprockets'],
    })

    const validContributor = manifestToConfigPkg('@tinycld/sprockets-slots', {
        name: 'Sprockets Slots',
        slug: 'sprockets-slots',
        version: '0.1.0',
        description: 'd',
        sidebarContributions: [
            {
                target: 'sprockets',
                slot: 'sidebar.after-sprockets',
                component: 'sidebar-contributions/booking-pages',
            },
        ],
    })

    it('accepts contributions targeting declared slots', () => {
        expect(() => validateSidebarContributions([sprocketsHost, validContributor])).not.toThrow()
    })

    it('rejects contributions targeting an unknown slot on a present host', () => {
        const badContributor = manifestToConfigPkg('@tinycld/sprockets-slots', {
            name: 'Sprockets Slots',
            slug: 'sprockets-slots',
            version: '0.1.0',
            description: 'd',
            sidebarContributions: [
                {
                    target: 'sprockets',
                    slot: 'sidebar.tpyo',
                    component: 'sidebar-contributions/booking-pages',
                },
            ],
        })
        expect(() => validateSidebarContributions([sprocketsHost, badContributor])).toThrow(
            /unknown slot 'sprockets:sidebar\.tpyo'/
        )
    })

    it('tolerates contributions targeting an absent host (partial checkout)', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            expect(() => validateSidebarContributions([validContributor])).not.toThrow()
            expect(warn).toHaveBeenCalledWith(
                expect.stringMatching(/not installed in this workspace/)
            )
        } finally {
            warn.mockRestore()
        }
    })
})

describe('validateEventSources', () => {
    const source = (overrides: Partial<{ target: string; id: string }> = {}) => ({
        target: 'sprockets',
        id: 'gadgets-due',
        label: 'Card due dates',
        module: 'sprockets-source',
        ...overrides,
    })

    const contributor = (slug: string, sources = [source()]) =>
        manifestToConfigPkg(`@tinycld/${slug}`, {
            name: slug,
            slug,
            version: '0.1.0',
            description: 'd',
            eventSources: sources,
        })

    const host = manifestToConfigPkg('@tinycld/sprockets', {
        name: 'Sprockets',
        slug: 'sprockets',
        version: '0.1.0',
        description: 'd',
        eventSourceHost: true,
    })

    it('maps eventSources onto ConfigPkg, defaulting order to 0', () => {
        const cp = contributor('gadgets')
        expect(cp.eventSources).toEqual([
            {
                target: 'sprockets',
                id: 'gadgets-due',
                label: 'Card due dates',
                module: 'sprockets-source',
                order: 0,
            },
        ])
        expect(cp.eventSourceHost).toBe(false)
        expect(host.eventSourceHost).toBe(true)
    })

    it('accepts a source targeting a present host', () => {
        expect(() => validateEventSources([host, contributor('gadgets')])).not.toThrow()
    })

    it('tolerates a source targeting an absent host (partial checkout)', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        try {
            expect(() => validateEventSources([contributor('gadgets')])).not.toThrow()
            expect(warn).toHaveBeenCalledWith(
                expect.stringMatching(/not installed in this workspace/)
            )
        } finally {
            warn.mockRestore()
        }
    })

    it('rejects a source targeting a present package that is not a host', () => {
        const nonHost = manifestToConfigPkg('@tinycld/sprockets', {
            name: 'Sprockets',
            slug: 'sprockets',
            version: '0.1.0',
            description: 'd',
        })
        expect(() => validateEventSources([nonHost, contributor('gadgets')])).toThrow(
            /does not declare eventSourceHost/
        )
    })

    it('rejects an id outside [a-z0-9-]', () => {
        expect(() =>
            validateEventSources([host, contributor('gadgets', [source({ id: 'Cards:Due' })])])
        ).toThrow(/must match \[a-z0-9-\]\+/)
    })

    it('rejects a duplicate (target, id) across contributors', () => {
        expect(() =>
            validateEventSources([host, contributor('gadgets'), contributor('widgets')])
        ).toThrow(/declared by both 'gadgets' and 'widgets'/)
    })
})

describe('setupSteps', () => {
    const base = { name: 'Acme', slug: 'acme', version: '1.0.0', description: 'x' }

    it('carries setup steps with their order', () => {
        const pkg = manifestToConfigPkg('@acme/acme', {
            ...base,
            setupSteps: [{ id: 'plan', label: 'Plan', module: 'setup/plan', order: 'Zz' }],
        })
        expect(pkg.setupSteps).toEqual([
            { id: 'plan', label: 'Plan', module: 'setup/plan', order: 'Zz' },
        ])
    })

    it('rejects an invalid order key', () => {
        expect(() =>
            manifestToConfigPkg('@acme/acme', {
                ...base,
                setupSteps: [{ id: 'plan', label: 'Plan', module: 'setup/plan', order: '10' }],
            })
        ).toThrow(/order '10'/)
    })

    it('rejects a step id outside [a-z0-9-]', () => {
        expect(() =>
            manifestToConfigPkg('@acme/acme', {
                ...base,
                setupSteps: [{ id: 'Plan.x', label: 'Plan', module: 'setup/plan' }],
            })
        ).toThrow(/id 'Plan\.x'/)
    })
})

describe('core slot contributions', () => {
    const pkg = (slot: string) =>
        manifestToConfigPkg('@acme/acme', {
            name: 'Acme',
            slug: 'acme',
            version: '1.0.0',
            description: 'x',
            sidebarContributions: [{ target: 'core', slot, component: 'setup/seats' }],
        })

    it('accepts a slot core declares', () => {
        expect(() => validateSidebarContributions([pkg('setup-team')])).not.toThrow()
    })
    it('accepts the group-member-removal slot', () => {
        expect(() => validateSidebarContributions([pkg('group-member-removal')])).not.toThrow()
    })
    it('accepts the member-drawer and group-drawer slots', () => {
        const both = manifestToConfigPkg('@acme/acme', {
            name: 'Acme',
            slug: 'acme',
            version: '1.0.0',
            description: 'x',
            sidebarContributions: [
                { target: 'core', slot: 'member-drawer', component: 'x' },
                { target: 'core', slot: 'group-drawer', component: 'y' },
            ],
        })
        expect(() => validateSidebarContributions([both])).not.toThrow()
    })
    it('rejects an unknown core slot', () => {
        expect(() => validateSidebarContributions([pkg('nope')])).toThrow(
            /unknown slot 'core:nope'/
        )
    })
})

describe('validateNavShortcuts', () => {
    const withShortcut = (slug: string, shortcut?: string) =>
        manifestToConfigPkg(`@tinycld/${slug}`, {
            name: slug,
            slug,
            version: '0.1.0',
            description: 'd',
            nav: { label: slug, icon: 'box', order: 1, ...(shortcut ? { shortcut } : {}) },
        })

    it('accepts distinct letters', () => {
        expect(() =>
            validateNavShortcuts([withShortcut('gizmos', 'm'), withShortcut('gadgets', 'k')])
        ).not.toThrow()
    })

    it('rejects two packages claiming the same letter', () => {
        expect(() =>
            validateNavShortcuts([withShortcut('gadgets', 'k'), withShortcut('kanban', 'k')])
        ).toThrow(/'k' is claimed by both 'gadgets' and 'kanban'/)
    })

    it('ignores packages that declare no shortcut', () => {
        expect(() =>
            validateNavShortcuts([withShortcut('a'), withShortcut('b'), withShortcut('c', 'c')])
        ).not.toThrow()
    })
})

describe('validateNotificationTypes', () => {
    const withTypes = (slug: string, types: { type: string; label: string }[]) =>
        manifestToConfigPkg(`@tinycld/${slug}`, {
            name: slug,
            slug,
            version: '0.1.0',
            description: 'd',
            notificationTypes: types,
        })

    it('accepts distinct types with labels', () => {
        expect(() =>
            validateNotificationTypes([
                withTypes('gizmos', [{ type: 'gizmo_done', label: 'Gizmos finished' }]),
                withTypes('gadgets', [{ type: 'gadget.due', label: 'Gadgets due' }]),
                withTypes('plain', []),
            ])
        ).not.toThrow()
    })

    it('rejects a type that two packages declare', () => {
        expect(() =>
            validateNotificationTypes([
                withTypes('gizmos', [{ type: 'shared_done', label: 'Gizmos finished' }]),
                withTypes('gadgets', [{ type: 'shared_done', label: 'Gadgets finished' }]),
            ])
        ).toThrow(/'shared_done' is declared by both 'gizmos' and 'gadgets'/)
    })

    it('rejects a type that one package declares twice', () => {
        expect(() =>
            validateNotificationTypes([
                withTypes('gizmos', [
                    { type: 'gizmo_done', label: 'Gizmos finished' },
                    { type: 'gizmo_done', label: 'Gizmos done' },
                ]),
            ])
        ).toThrow(/'gizmo_done' is declared twice by 'gizmos'/)
    })

    it('rejects an empty type and an empty label', () => {
        expect(() =>
            validateNotificationTypes([withTypes('gizmos', [{ type: ' ', label: 'Gizmos' }])])
        ).toThrow(/'gizmos' declares a notification type with an empty type/)
        expect(() =>
            validateNotificationTypes([withTypes('gizmos', [{ type: 'gizmo_done', label: '' }])])
        ).toThrow(/'gizmo_done' of 'gizmos' has an empty label/)
    })

    it("rejects one of core's own types and the core. prefix", () => {
        expect(() =>
            validateNotificationTypes([
                withTypes('gizmos', [{ type: 'org_invite', label: 'Gizmo invites' }]),
            ])
        ).toThrow(/'org_invite' of 'gizmos' is one of core's own types/)
        expect(() =>
            validateNotificationTypes([
                withTypes('gizmos', [{ type: 'core.gizmo.done', label: 'Gizmos finished' }]),
            ])
        ).toThrow(/'core.gizmo.done' of 'gizmos' is one of core's own types/)
    })
})

describe('recordLabels', () => {
    const withLabels = (
        slug: string,
        recordLabels: Record<string, { format: string; relations?: Record<string, string> }>
    ) =>
        manifestToConfigPkg(`@tinycld/${slug}`, {
            name: slug,
            slug,
            version: '0.1.0',
            description: 'd',
            recordLabels,
        })

    it('passes a valid declaration through on the manifest', () => {
        const recordLabels = {
            gizmo_tags: { format: '{code}@{family.name}', relations: { family: 'gizmo_families' } },
        }
        expect(withLabels('gizmo', recordLabels).manifest.recordLabels).toEqual(recordLabels)
    })

    it('leaves the manifest without recordLabels when none are declared', () => {
        const cp = manifestToConfigPkg('@tinycld/gizmo', {
            name: 'gizmo',
            slug: 'gizmo',
            version: '0.1.0',
            description: 'd',
        })
        expect(cp.manifest).not.toHaveProperty('recordLabels')
    })

    it('accepts a collection named exactly the slug, with dashes as underscores', () => {
        expect(() => withLabels('gizmo-box', { gizmo_box: { format: '{name}' } })).not.toThrow()
    })

    it("rejects a label for a collection the package doesn't own", () => {
        expect(() => withLabels('gizmo', { users: { format: '{name}' } })).toThrow(
            /gizmo: recordLabels names 'users', which is not one of its own collections/
        )
        expect(() => withLabels('gizmo', { gizmos_extra: { format: '{name}' } })).toThrow(
            /not one of its own collections/
        )
    })

    it('rejects a format that does not parse, naming the collection', () => {
        expect(() => withLabels('gizmo', { gizmo_tags: { format: '{family.name}' } })).toThrow(
            /gizmo: recordLabels\.gizmo_tags: .*does not name its collection/
        )
    })

    it('rejects two packages labelling the same collection', () => {
        const a = withLabels('gizmo', { gizmo_box_items: { format: '{name}' } })
        const b = withLabels('gizmo-box', { gizmo_box_items: { format: '{title}' } })
        expect(() => validateRecordLabels([a, b])).toThrow(
            /'gizmo_box_items' are declared by both 'gizmo' and 'gizmo-box'/
        )
        expect(() => validateRecordLabels([a])).not.toThrow()
    })
})

describe('validatePorts', () => {
    const feature = (slug: string, ports: PortsFeature['ports']): PortsFeature => ({
        slug,
        ports,
    })

    it('accepts a valid set', () => {
        expect(() =>
            validatePorts([
                feature('acme', [{ name: 'acme-sync', port: 1234 }]),
                feature('zeta', [{ name: 'zeta-sync', port: 5678 }]),
            ])
        ).not.toThrow()
    })

    it('tolerates packages that declare no ports', () => {
        expect(() => validatePorts([feature('acme', undefined)])).not.toThrow()
    })

    it('rejects two packages declaring the same port', () => {
        expect(() =>
            validatePorts([
                feature('acme', [{ name: 'acme-sync', port: 1234 }]),
                feature('zeta', [{ name: 'zeta-sync', port: 1234 }]),
            ])
        ).toThrow(/'acme' and 'zeta'/)
    })

    it('rejects two packages declaring the same name', () => {
        expect(() =>
            validatePorts([
                feature('acme', [{ name: 'shared-name', port: 1234 }]),
                feature('zeta', [{ name: 'shared-name', port: 5678 }]),
            ])
        ).toThrow(/'acme' and 'zeta'/)
    })

    it('rejects port 0', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'acme-sync', port: 0 }])])).toThrow(
            /1-65535/
        )
    })

    it('rejects port 70000', () => {
        expect(() =>
            validatePorts([feature('acme', [{ name: 'acme-sync', port: 70000 }])])
        ).toThrow(/1-65535/)
    })

    it('rejects an uppercase name', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'ACME-SYNC', port: 1234 }])])).toThrow(
            /\[a-z0-9-\]\+/
        )
    })

    it('rejects the reserved name http', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'http', port: 1234 }])])).toThrow(
            /reserved/
        )
    })

    it('rejects the reserved name https', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'https', port: 1234 }])])).toThrow(
            /reserved/
        )
    })

    it('rejects the reserved name http-redirect', () => {
        expect(() =>
            validatePorts([feature('acme', [{ name: 'http-redirect', port: 1234 }])])
        ).toThrow(/reserved/)
    })

    it('rejects port 80, which the supervisor binds for its own redirect listener', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'acme-sync', port: 80 }])])).toThrow(
            /80.*supervisor|supervisor.*80/
        )
    })

    it('rejects port 443, which the supervisor binds for its own HTTPS listener', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'acme-sync', port: 443 }])])).toThrow(
            /443.*supervisor|supervisor.*443/
        )
    })

    it('rejects port 7090, which the supervisor binds for its own default HTTP listener', () => {
        expect(() => validatePorts([feature('acme', [{ name: 'acme-sync', port: 7090 }])])).toThrow(
            /7090.*supervisor|supervisor.*7090/
        )
    })
})
