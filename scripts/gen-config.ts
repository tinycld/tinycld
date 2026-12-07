export interface ConfigSettingsPanel {
    slug: string
    label: string
    component: string // subpath e.g. 'settings/provider'
}

export interface ConfigSystemSettingsPanel {
    slug: string
    label: string
    component: string // subpath e.g. 'system-settings/provider'
    keyPrefix?: string // system-settings namespace this panel edits, e.g. 'mail.'
}

export interface ConfigSidebarContribution {
    target: string
    slot: string
    component: string // subpath e.g. 'sidebar-contributions/booking-pages'
    order: number
    label?: string
}

// A component a package shows under one of its notification types' switch
// (manifest notificationTypes[].settings).
export interface ConfigNotificationSetting {
    type: string
    component: string // subpath e.g. 'settings/NotificationBatching'
}

export interface ConfigSearch {
    adapter: string // package-exports subpath e.g. 'search-adapter'
    label?: string
}

export interface ConfigSetupStep {
    id: string
    label: string
    module: string // package-exports subpath e.g. 'setup/plan'
    order: string | null
}

export interface ConfigEventSource {
    target: string
    id: string
    label: string
    module: string // package-exports subpath e.g. 'calendar-source'
    color?: string
    order: number
}

export interface ConfigPkg {
    packageName: string
    slug: string
    schemaType: string // e.g. 'ContactsSchema'; '' for settings-only (must be non-empty when hasRegister is true)
    hasRegister: boolean
    hasSidebar: boolean
    hasProvider: boolean
    hasSeed: boolean
    settings: ConfigSettingsPanel[]
    accountSettings: ConfigSettingsPanel[]
    systemSettings: ConfigSystemSettingsPanel[]
    slots: string[]
    sidebarContributions: ConfigSidebarContribution[]
    notificationSettings?: ConfigNotificationSetting[]
    search?: ConfigSearch
    automation?: string // exports subpath to the AutomationDefinitions module
    notifications?: { events: string } // exports subpath to the PackageNotifyEvents module
    forms?: { hosts: string; ui: string }
    eventSources: ConfigEventSource[]
    eventSourceHost: boolean
    setupSteps: ConfigSetupStep[]
    manifest: { name: string; slug: string; version: string; description: string } & Record<
        string,
        unknown
    >
}

import { assertSafeExportSubpath, assertSafeImportField } from './validate-generated-field'

function ident(slug: string): string {
    return slug.replace(/-([a-z])/g, (_m, c) => c.toUpperCase())
}

function jsonLiteral(value: unknown): string {
    return JSON.stringify(value)
}

// Validate every manifest-derived string that gets interpolated UNESCAPED into
// the generated TS (import specifiers, identifiers, lazy import subpaths). The
// JSON-literal fields (manifest, slug/label in panels) are escaped by
// JSON.stringify and don't need this; these do.
function validateConfigPkg(p: ConfigPkg): void {
    assertSafeImportField('packageName', p.packageName)
    assertSafeImportField('slug', p.slug)
    if (p.schemaType) assertSafeImportField('schemaType', p.schemaType)
    for (const s of p.settings) assertSafeImportField('settings[].component', s.component)
    for (const s of p.accountSettings) {
        assertSafeImportField('accountSettings[].component', s.component)
    }
    for (const s of p.systemSettings) {
        assertSafeImportField('systemSettings[].component', s.component)
    }
    for (const c of p.sidebarContributions) {
        assertSafeImportField('sidebarContributions[].component', c.component)
    }
    for (const n of p.notificationSettings ?? []) {
        assertSafeExportSubpath('notificationTypes[].settings', n.component)
    }
    if (p.search) assertSafeImportField('search.adapter', p.search.adapter)
    if (p.automation) assertSafeImportField('automation', p.automation)
    if (p.notifications) assertSafeExportSubpath('notifications.events', p.notifications.events)
    if (p.forms) {
        assertSafeImportField('forms.hosts', p.forms.hosts)
        assertSafeImportField('forms.ui', p.forms.ui)
    }
    for (const s of p.eventSources) assertSafeImportField('eventSources[].module', s.module)
    for (const s of p.setupSteps) assertSafeImportField('setupSteps[].module', s.module)
}

// A bare load thunk for a module that exports hooks. The return annotation
// matters: without it tsc infers the thunk from the module's exports while it
// infers this config's type, and a module whose hooks read the stores (which
// are typed from this config) closes a cycle that silently erases every
// collection's row type.
function hookModuleLoader(specifier: string): string {
    return `(): Promise<unknown> => import('${specifier}')`
}

function pushEventSourceLines(lines: string[], p: ConfigPkg): void {
    if (p.eventSources.length === 0) return
    lines.push('        eventSources: [')
    for (const s of p.eventSources) {
        // Same bare-thunk rationale as search: the module exports a hook.
        const color = s.color ? ` color: ${jsonLiteral(s.color)},` : ''
        lines.push(
            `            { target: ${jsonLiteral(s.target)}, id: ${jsonLiteral(s.id)}, label: ${jsonLiteral(s.label)},${color} order: ${s.order}, load: ${hookModuleLoader(`${p.packageName}/${s.module}`)} },`
        )
    }
    lines.push('        ],')
}

// Bare load thunks, not lazy(): the module exports hooks alongside the
// component, and the wizard needs them before it renders any step.
function pushSetupStepLines(lines: string[], p: ConfigPkg): void {
    if (p.setupSteps.length === 0) return
    lines.push('        setupSteps: [')
    for (const s of p.setupSteps) {
        lines.push(
            `            { id: ${jsonLiteral(s.id)}, label: ${jsonLiteral(s.label)}, order: ${jsonLiteral(s.order)}, load: ${hookModuleLoader(`${p.packageName}/${s.module}`)} },`
        )
    }
    lines.push('        ],')
}

// Emits `<key>: [ …one line per item… ],`, or nothing for an empty list.
function pushArrayLines<T>(
    lines: string[],
    key: string,
    items: readonly T[],
    line: (item: T) => string
): void {
    if (items.length === 0) return
    lines.push(`        ${key}: [`)
    for (const item of items) lines.push(line(item))
    lines.push('        ],')
}

function settingsPanelLine(packageName: string, s: ConfigSettingsPanel): string {
    return `            { slug: ${jsonLiteral(s.slug)}, label: ${jsonLiteral(s.label)}, Component: lazyChunk(() => import('${packageName}/${s.component}')) },`
}

// One systemSettings entry. Extracted from buildConfigSource so that function
// stays under the complexity ceiling, and so the keyPrefix rule lives in one
// place: emitted only when the manifest declares it, leaving a panel that opts
// out byte-identical to what it generated before.
function systemSettingsPanelLine(packageName: string, s: ConfigSystemSettingsPanel): string {
    const keyPrefix = s.keyPrefix ? `, keyPrefix: ${jsonLiteral(s.keyPrefix)}` : ''
    return `            { slug: ${jsonLiteral(s.slug)}, label: ${jsonLiteral(s.label)}${keyPrefix}, Component: lazyChunk(() => import('${packageName}/${s.component}')) },`
}

function notificationSettingLine(packageName: string, n: ConfigNotificationSetting): string {
    return `            { type: ${jsonLiteral(n.type)}, Component: lazyChunk(() => import('${packageName}/${n.component}')) },`
}

function sidebarContributionLine(packageName: string, c: ConfigSidebarContribution): string {
    const label = c.label ? ` label: ${jsonLiteral(c.label)},` : ''
    return `            { target: ${jsonLiteral(c.target)}, slot: ${jsonLiteral(c.slot)}, order: ${c.order},${label} Component: lazyChunk(() => import('${packageName}/${c.component}')) },`
}

export function buildConfigSource(pkgs: ConfigPkg[]): string {
    for (const p of pkgs) {
        validateConfigPkg(p)
        if (p.hasRegister && !p.schemaType) {
            throw new Error(
                `ConfigPkg for '${p.packageName}': hasRegister is true but schemaType is empty`
            )
        }
    }
    const lines: string[] = ['// Auto-generated by tinycld/scripts/generate.ts — do not edit']
    lines.push("import { definePackageEntry } from '@tinycld/core/lib/packages/config-types'")

    const needsLazy = pkgs.some(
        p =>
            p.hasSidebar ||
            p.settings.length > 0 ||
            p.accountSettings.length > 0 ||
            p.systemSettings.length > 0 ||
            p.sidebarContributions.length > 0 ||
            (p.notificationSettings?.length ?? 0) > 0
    )
    if (needsLazy) lines.push("import { lazyChunk } from '@tinycld/core/lib/lazy-chunk'")

    for (const p of pkgs) {
        if (p.hasRegister) {
            lines.push(
                `import { registerCollections as ${ident(p.slug)}Register } from '${p.packageName}/collections'`
            )
            lines.push(`import type { ${p.schemaType} } from '${p.packageName}/types'`)
        }
        if (p.automation) {
            lines.push(`import ${ident(p.slug)}Automation from '${p.packageName}/${p.automation}'`)
        }
        if (p.notifications) {
            lines.push(
                `import ${ident(p.slug)}NotifyEvents from '${p.packageName}/${p.notifications.events}'`
            )
        }
        if (p.forms) {
            lines.push(`import ${ident(p.slug)}FormHosts from '${p.packageName}/${p.forms.hosts}'`)
        }
    }

    lines.push('')
    lines.push('export const tinycldConfig = [')
    for (const p of pkgs) {
        const schemaParam = p.hasRegister ? p.schemaType : 'Record<string, never>'
        lines.push(`    definePackageEntry<${schemaParam}>()({`)
        lines.push(
            `        manifest: { ...(${jsonLiteral(p.manifest)} as const), packageName: ${jsonLiteral(p.packageName)} },`
        )
        if (p.hasRegister) lines.push(`        registerCollections: ${ident(p.slug)}Register,`)
        if (p.hasSidebar) {
            // Stays a lazy import, like every package surface below: on web a
            // package must load on demand, so its sidebar is its own chunk and
            // never part of the initial bundle. A static import here would pull
            // the sidebar and everything it imports into the shell's bundle for
            // every installed package. lazyChunk (not React.lazy) so a chunk
            // that was preloaded mounts without a Suspense fallback and React's
            // 300ms fallback throttle; see core/lib/lazy-chunk.ts.
            lines.push(`        sidebar: lazyChunk(() => import('${p.packageName}/sidebar')),`)
        }
        if (p.hasProvider) {
            // A load thunk, not lazy(): core resolves every provider before the
            // route tree mounts (see PackageProviderLoader in config-types.ts).
            lines.push(`        provider: { load: () => import('${p.packageName}/provider') },`)
        }
        // No keyPrefix on org or account panels, deliberately: they stay
        // editable wherever the deployment runs. Mail declares the slug
        // `provider` in both the org and system trees — its system panel picks
        // the provider (the operator's), its org panel manages domains (the
        // org's). A prefix on the org panel would hide it along with the system one.
        pushArrayLines(lines, 'settings', p.settings, s => settingsPanelLine(p.packageName, s))
        pushArrayLines(lines, 'accountSettings', p.accountSettings, s =>
            settingsPanelLine(p.packageName, s)
        )
        pushArrayLines(lines, 'systemSettings', p.systemSettings, s =>
            systemSettingsPanelLine(p.packageName, s)
        )
        pushArrayLines(lines, 'notificationSettings', p.notificationSettings ?? [], n =>
            notificationSettingLine(p.packageName, n)
        )
        if (p.sidebarContributions.length > 0) {
            lines.push('        sidebarContributions: [')
            for (const c of p.sidebarContributions) {
                lines.push(sidebarContributionLine(p.packageName, c))
            }
            lines.push('        ],')
        }
        if (p.search) {
            lines.push('        search: {')
            if (p.search.label) lines.push(`            label: ${jsonLiteral(p.search.label)},`)
            // A bare thunk, NOT lazy(): the adapter exports a hook, not a
            // component, and React.lazy cannot wrap it.
            lines.push(
                `            load: ${hookModuleLoader(`${p.packageName}/${p.search.adapter}`)},`
            )
            lines.push('        },')
        }
        pushEventSourceLines(lines, p)
        pushSetupStepLines(lines, p)
        if (p.automation) lines.push(`        automation: ${ident(p.slug)}Automation,`)
        if (p.notifications) lines.push(`        notifyEvents: ${ident(p.slug)}NotifyEvents,`)
        if (p.forms) {
            lines.push(`        formHosts: ${ident(p.slug)}FormHosts,`)
            lines.push(`        formHostsUi: () => import('${p.packageName}/${p.forms.ui}'),`)
        }
        lines.push('    }),')
    }
    lines.push('] as const')
    lines.push('')

    const schemaTypes = pkgs.filter(p => p.hasRegister).map(p => p.schemaType)
    const merged = schemaTypes.length > 0 ? schemaTypes.join(' & ') : 'Record<string, never>'
    lines.push(`export type MergedPackageSchema = ${merged}`)
    lines.push('')
    return lines.join('\n')
}

export function buildSeedsSource(pkgs: ConfigPkg[]): string {
    const withSeeds = pkgs.filter(p => p.hasSeed)
    const lines: string[] = ['// Auto-generated by tinycld/scripts/generate.ts — do not edit']
    for (const p of withSeeds) {
        assertSafeImportField('packageName', p.packageName)
        assertSafeImportField('slug', p.slug)
        lines.push(`import ${ident(p.slug)}Seed from '${p.packageName}/seed'`)
    }
    lines.push('')
    lines.push('export const tinycldSeeds = [')
    for (const p of withSeeds) {
        const deps = (p.manifest.dependencies as string[] | undefined) ?? []
        const depsLiteral = deps.length > 0 ? jsonLiteral(deps) : '[]'
        lines.push(
            `    { manifest: { slug: ${jsonLiteral(p.slug)}, dependencies: ${depsLiteral} }, seed: ${ident(p.slug)}Seed },`
        )
    }
    lines.push('] as const')
    lines.push('')
    return lines.join('\n')
}
