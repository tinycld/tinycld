import { describe, expect, it } from 'vitest'
import { buildConfigSource, buildSeedsSource, type ConfigPkg } from '../gen-config'

const doodads: ConfigPkg = {
    packageName: '@tinycld/doodads',
    slug: 'doodads',
    schemaType: 'DoodadsSchema',
    hasRegister: true,
    hasSidebar: true,
    hasProvider: false,
    hasSeed: true,
    settings: [],
    accountSettings: [],
    systemSettings: [],
    slots: [],
    sidebarContributions: [],
    eventSources: [],
    eventSourceHost: false,
    setupSteps: [],
    manifest: { name: 'Doodads', slug: 'doodads', version: '0.1.0', description: 'd' },
}
const takeout: ConfigPkg = {
    packageName: '@tinycld/gizmo-import',
    slug: 'gizmo-import',
    schemaType: '',
    hasRegister: false,
    hasSidebar: false,
    hasProvider: false,
    hasSeed: false,
    settings: [{ slug: 'gizmo-import', label: 'Import', component: 'settings/takeout' }],
    accountSettings: [],
    systemSettings: [],
    slots: [],
    sidebarContributions: [],
    eventSources: [],
    eventSourceHost: false,
    setupSteps: [],
    manifest: {
        name: 'Takeout',
        slug: 'gizmo-import',
        version: '0.1.0',
        description: 'd',
    },
}

function emptyPkg(packageName: string, slug: string): ConfigPkg {
    return {
        packageName,
        slug,
        schemaType: '',
        hasRegister: false,
        hasSidebar: false,
        hasProvider: false,
        hasSeed: false,
        settings: [],
        accountSettings: [],
        systemSettings: [],
        slots: [],
        sidebarContributions: [],
        eventSources: [],
        eventSourceHost: false,
        setupSteps: [],
        manifest: { name: slug, slug, version: '0.1.0', description: 'd' },
    }
}

describe('buildConfigSource', () => {
    it('emits a definePackageEntry array with imports and a MergedPackageSchema', () => {
        const src = buildConfigSource([doodads])
        expect(src).toContain(
            "import { definePackageEntry } from '@tinycld/core/lib/packages/config-types'"
        )
        expect(src).toContain(
            "import { registerCollections as doodadsRegister } from '@tinycld/doodads/collections'"
        )
        expect(src).toContain("import type { DoodadsSchema } from '@tinycld/doodads/types'")
        expect(src).toContain('definePackageEntry<DoodadsSchema>()({')
        expect(src).toContain('registerCollections: doodadsRegister,')
        expect(src).toContain("sidebar: lazyChunk(() => import('@tinycld/doodads/sidebar')),")
        expect(src).toContain('export type MergedPackageSchema = DoodadsSchema')
    })

    it('handles settings-only packages (no register) with Record<string, never>', () => {
        const src = buildConfigSource([takeout])
        expect(src).toContain('definePackageEntry<Record<string, never>>()({')
        expect(src).toContain(
            "Component: lazyChunk(() => import('@tinycld/gizmo-import/settings/takeout'))"
        )
        // No schema in the merge → MergedPackageSchema falls back to Record<string, never>
        expect(src).toContain('export type MergedPackageSchema = Record<string, never>')
    })

    it('emits a lazy settings component per notification type that declares one', () => {
        const src = buildConfigSource([
            {
                ...doodads,
                hasSidebar: false,
                notificationSettings: [
                    { type: 'doodad_done', component: 'settings/DoodadNotifications' },
                ],
            },
        ])
        expect(src).toContain("import { lazyChunk } from '@tinycld/core/lib/lazy-chunk'")
        expect(src).toContain(
            `{ type: "doodad_done", Component: lazyChunk(() => import('@tinycld/doodads/settings/DoodadNotifications')) },`
        )
    })

    it('emits no notificationSettings when no type declares settings', () => {
        expect(buildConfigSource([doodads])).not.toContain('notificationSettings')
    })

    it('emits keyPrefix on a systemSettings panel that declares one', () => {
        const withPrefix: ConfigPkg = {
            ...takeout,
            systemSettings: [
                {
                    slug: 'provider',
                    label: 'Provider',
                    component: 'system-settings/provider',
                    keyPrefix: 'mail.',
                },
            ],
        }
        expect(buildConfigSource([withPrefix])).toContain('keyPrefix: "mail."')
    })

    it('omits keyPrefix entirely when a panel does not declare one', () => {
        const noPrefix: ConfigPkg = {
            ...takeout,
            systemSettings: [
                { slug: 'provider', label: 'Provider', component: 'system-settings/provider' },
            ],
        }
        // A package that opts out must generate exactly what it did before.
        expect(buildConfigSource([noPrefix])).not.toContain('keyPrefix')
    })

    // Mail declares the slug `provider` in BOTH trees: the system panel picks
    // the provider, the org panel manages domains. Only the system one may
    // carry a prefix — emitting one here would hide the org panel with it.
    it('never emits keyPrefix on an org-scoped settings panel', () => {
        const orgScoped = {
            ...takeout,
            settings: [
                {
                    slug: 'provider',
                    label: 'Domains',
                    component: 'settings/provider',
                    keyPrefix: 'mail.',
                },
            ],
        } as unknown as ConfigPkg
        const src = buildConfigSource([orgScoped])
        expect(src).toContain('label: "Domains"')
        expect(src).not.toContain('keyPrefix')
    })

    it('emits systemSettings as a lazy-loaded array (system-scoped panels)', () => {
        const withSystem: ConfigPkg = {
            ...takeout,
            systemSettings: [
                { slug: 'provider', label: 'Mail Provider', component: 'system-settings/provider' },
            ],
        }
        const src = buildConfigSource([withSystem])
        expect(src).toContain('systemSettings: [')
        expect(src).toContain('label: "Mail Provider"')
        expect(src).toContain(
            "lazyChunk(() => import('@tinycld/gizmo-import/system-settings/provider'))"
        )
    })

    it('emits accountSettings as a lazy-loaded array (per-user panels)', () => {
        const withAccount: ConfigPkg = {
            ...takeout,
            settings: [],
            accountSettings: [
                { slug: 'gizmo-import', label: 'Import', component: 'settings/takeout' },
            ],
        }
        const src = buildConfigSource([withAccount])
        expect(src).toContain('accountSettings: [')
        expect(src).not.toMatch(/^\s+settings: \[/m)
        expect(src).toContain("import { lazyChunk } from '@tinycld/core/lib/lazy-chunk'")
        expect(src).toContain("lazyChunk(() => import('@tinycld/gizmo-import/settings/takeout'))")
    })

    it('rejects an unsafe accountSettings component path', () => {
        const unsafe: ConfigPkg = {
            ...takeout,
            accountSettings: [{ slug: 'x', label: 'X', component: "x'); evil('" }],
        }
        expect(() => buildConfigSource([unsafe])).toThrow(/accountSettings/)
    })

    it('camelCases slugs for identifiers', () => {
        const src = buildConfigSource([
            {
                ...doodads,
                slug: 'gizmo-import',
                schemaType: 'GtiSchema',
                packageName: '@tinycld/gizmo-import',
            },
        ])
        expect(src).toContain('as gizmoImportRegister')
    })

    it('emits a provider load thunk for hasProvider packages', () => {
        // Providers are emitted as a dynamic-import thunk so the generated
        // config doesn't pull every package's provider module — and its
        // transitive screen tree — into pocketbase.ts's eager import graph,
        // which used to form a require cycle. Not lazy(): core awaits the
        // thunks before mounting the route tree, because a lazy provider
        // suspends the package area on first render and the URL sync then
        // writes the bare app root over a deep link.
        const withProvider: ConfigPkg = {
            packageName: '@tinycld/cogs',
            slug: 'cogs',
            schemaType: 'CogsSchema',
            hasRegister: true,
            hasSidebar: false,
            hasProvider: true,
            hasSeed: false,
            settings: [],
            accountSettings: [],
            systemSettings: [],
            slots: [],
            sidebarContributions: [],
            eventSources: [],
            eventSourceHost: false,
            setupSteps: [],
            manifest: { name: 'Cogs', slug: 'cogs', version: '0.1.0', description: 'd' },
        }
        const src = buildConfigSource([withProvider])
        expect(src).not.toContain("import { lazyChunk } from '@tinycld/core/lib/lazy-chunk'")
        expect(src).not.toContain("from '@tinycld/cogs/provider'")
        expect(src).toContain("provider: { load: () => import('@tinycld/cogs/provider') },")
    })

    it('joins multiple package schemas into the MergedPackageSchema intersection', () => {
        const gizmos: ConfigPkg = {
            packageName: '@tinycld/gizmos',
            slug: 'gizmos',
            schemaType: 'GizmosSchema',
            hasRegister: true,
            hasSidebar: false,
            hasProvider: false,
            hasSeed: false,
            settings: [],
            accountSettings: [],
            systemSettings: [],
            slots: [],
            sidebarContributions: [],
            eventSources: [],
            eventSourceHost: false,
            setupSteps: [],
            manifest: { name: 'Gizmos', slug: 'gizmos', version: '0.1.0', description: 'd' },
        }
        const src = buildConfigSource([doodads, gizmos])
        expect(src).toContain('export type MergedPackageSchema = DoodadsSchema & GizmosSchema')
    })

    it('throws when hasRegister is true but schemaType is empty', () => {
        const bad: ConfigPkg = { ...doodads, schemaType: '' }
        expect(() => buildConfigSource([bad])).toThrow(/schemaType is empty/)
    })

    it('rejects a packageName that would break out of the generated import string', () => {
        const bad: ConfigPkg = { ...doodads, packageName: "@tinycld/x'; evil()//" }
        expect(() => buildConfigSource([bad])).toThrow(/unsafe value/)
    })

    it('rejects a settings component subpath containing a quote', () => {
        const bad: ConfigPkg = {
            ...takeout,
            settings: [{ slug: 's', label: 'S', component: "settings/x')//" }],
        }
        expect(() => buildConfigSource([bad])).toThrow(/unsafe value/)
    })

    it('rejects a schemaType containing a backslash', () => {
        const bad: ConfigPkg = { ...doodads, schemaType: 'Doodads\\Schema' }
        expect(() => buildConfigSource([bad])).toThrow(/unsafe value/)
    })

    it('emits sidebarContributions as a lazy-loaded array with order', () => {
        const slotsPkg: ConfigPkg = {
            ...doodads,
            packageName: '@tinycld/sprockets-slots',
            slug: 'sprockets-slots',
            schemaType: '',
            hasRegister: false,
            hasSidebar: false,
            hasSeed: false,
            sidebarContributions: [
                {
                    target: 'sprockets',
                    slot: 'sidebar.after-sprockets',
                    component: 'sidebar-contributions/booking-pages',
                    order: 0,
                },
            ],
            manifest: {
                name: 'Sprockets Slots',
                slug: 'sprockets-slots',
                version: '0.1.0',
                description: 'd',
            },
        }
        const src = buildConfigSource([slotsPkg])
        expect(src).toContain("import { lazyChunk } from '@tinycld/core/lib/lazy-chunk'")
        expect(src).toContain('sidebarContributions: [')
        expect(src).toContain('target: "sprockets"')
        expect(src).toContain('slot: "sidebar.after-sprockets"')
        expect(src).toContain('order: 0')
        expect(src).toContain(
            "Component: lazyChunk(() => import('@tinycld/sprockets-slots/sidebar-contributions/booking-pages'))"
        )
    })

    it('emits eventSources with a bare load thunk, never lazy()', () => {
        const cardsPkg: ConfigPkg = {
            ...doodads,
            packageName: '@tinycld/gadgets',
            slug: 'gadgets',
            schemaType: '',
            hasRegister: false,
            hasSidebar: false,
            hasSeed: false,
            eventSources: [
                {
                    target: 'sprockets',
                    id: 'gadgets-due',
                    label: 'Card due dates',
                    module: 'sprockets-source',
                    color: 'graphite',
                    order: 0,
                },
            ],
            manifest: { name: 'Gadgets', slug: 'gadgets', version: '0.1.0', description: 'd' },
        }
        const src = buildConfigSource([cardsPkg])
        expect(src).toContain('eventSources: [')
        expect(src).toContain(
            'target: "sprockets", id: "gadgets-due", label: "Card due dates", color: "graphite", order: 0'
        )
        // A bare thunk: the module exports a hook, so React.lazy cannot wrap it.
        expect(src).toContain(
            "load: (): Promise<unknown> => import('@tinycld/gadgets/sprockets-source')"
        )
        expect(src).not.toContain("lazyChunk(() => import('@tinycld/gadgets/sprockets-source'))")
        // An event source alone must not pull in the react lazy import.
        expect(src).not.toContain("import { lazyChunk } from '@tinycld/core/lib/lazy-chunk'")
    })

    it('rejects an eventSource module subpath containing a quote', () => {
        const bad: ConfigPkg = {
            ...takeout,
            eventSources: [
                {
                    target: 'sprockets',
                    id: 'x',
                    label: 'X',
                    module: "sprockets-source')//",
                    order: 0,
                },
            ],
        }
        expect(() => buildConfigSource([bad])).toThrow(/unsafe value/)
    })

    it('imports and attaches automation definitions when declared', () => {
        const withAutomation: ConfigPkg = { ...doodads, automation: 'automation' }
        const src = buildConfigSource([withAutomation])
        expect(src).toContain("import doodadsAutomation from '@tinycld/doodads/automation'")
        expect(src).toContain('automation: doodadsAutomation,')
    })

    it('imports a package’s notify events module and places it on the entry', () => {
        const gizmos: ConfigPkg = {
            ...emptyPkg('@acme/gizmos', 'gizmos'),
            notifications: { events: 'notify-events' },
        }
        const src = buildConfigSource([gizmos])
        expect(src).toContain("import gizmosNotifyEvents from '@acme/gizmos/notify-events'")
        expect(src).toContain('notifyEvents: gizmosNotifyEvents,')
    })

    it('refuses an unsafe notify events subpath', () => {
        const gizmos: ConfigPkg = {
            ...emptyPkg('@acme/gizmos', 'gizmos'),
            notifications: { events: '../escape' },
        }
        expect(() => buildConfigSource([gizmos])).toThrow(/notifications\.events/)
    })

    it('omits notifyEvents entirely when not declared', () => {
        const src = buildConfigSource([doodads])
        expect(src).not.toContain('notifyEvents:')
        expect(src).not.toContain('NotifyEvents from')
    })

    it('omits automation entirely when not declared', () => {
        const src = buildConfigSource([doodads])
        expect(src).not.toContain('automation:')
        expect(src).not.toContain('Automation from')
    })

    // The return annotation stops tsc from inferring the loader from the
    // module's exports while it infers the config's own type: a module whose
    // hooks read the stores would otherwise close a cycle through the config.
    it('emits setup steps as load thunks typed Promise<unknown>', () => {
        const src = buildConfigSource([
            {
                ...emptyPkg('@acme/acme', 'acme'),
                setupSteps: [{ id: 'plan', label: 'Plan', module: 'setup/plan', order: 'Zz' }],
            },
        ])
        expect(src).toContain(
            `{ id: "plan", label: "Plan", order: "Zz", load: (): Promise<unknown> => import('@acme/acme/setup/plan') },`
        )
    })

    it('emits the search adapter as a load thunk typed Promise<unknown>', () => {
        const src = buildConfigSource([
            { ...emptyPkg('@acme/widgets', 'widgets'), search: { adapter: 'search-adapter' } },
        ])
        expect(src).toContain(
            "load: (): Promise<unknown> => import('@acme/widgets/search-adapter'),"
        )
    })
})

describe('buildSeedsSource', () => {
    it('emits only packages with seeds, carrying dependencies', () => {
        const src = buildSeedsSource([doodads, takeout])
        expect(src).toContain("import doodadsSeed from '@tinycld/doodads/seed'")
        expect(src).not.toContain('takeout')
        expect(src).toContain(
            '{ manifest: { slug: "doodads", dependencies: [] }, seed: doodadsSeed },'
        )
    })
})
