import type { CoreSettingsLink } from '@tinycld/core/client/internal/components/settings/links/link'
import { holdsGroup } from '@tinycld/core/client/internal/lib/operator/setting-state'
import {
    audienceOf,
    mayOpen,
    type SettingsAudience,
} from '@tinycld/core/client/internal/lib/settings-audience'
import type { LucideIcon } from 'lucide-react-native'

export interface SettingsRow {
    testID: string
    label: string
    /** The address below `/a/settings/`. */
    path: string
    icon?: LucideIcon
}

export interface SettingsSection {
    key: string
    title: string
    rows: SettingsRow[]
}

/** The part of an installed package that the settings page reads. */
interface PackageWithSettings {
    name: string
    nav: { label: string } | null
    settings: readonly { id: string; label: string }[]
}

const TEST_ID_PART: Record<SettingsAudience, string> = {
    account: 'account',
    organization: 'org',
    system: 'system',
}

/** The groups of the settings page for this role, in their order. A group with no row is not there. */
export function settingsSections(
    role: string | null,
    links: readonly CoreSettingsLink[],
    packages: readonly PackageWithSettings[],
    operatorGroups: readonly string[] = []
): SettingsSection[] {
    const isMember = role !== null && role !== 'guest'
    const visible = links.filter(
        link =>
            mayOpen(audienceOf(link.id), role) &&
            (link.isForGuests !== false || isMember) &&
            (link.operatorGroups?.every(group => holdsGroup(operatorGroups, group)) ?? true) &&
            (link.isVisible?.() ?? true)
    )
    const coreSection = (title: CoreSettingsLink['group']): SettingsSection => ({
        key: title,
        title,
        rows: visible
            .filter(link => link.group === title)
            .map(({ id, label, path, icon }) => ({
                testID: `settings-link-${id}`,
                label,
                path,
                icon,
            })),
    })
    const packageSections = packages.map(({ name, nav, settings }) => ({
        key: `package:${name}`,
        title: nav?.label ?? name,
        rows: settings
            .filter(screen => mayOpen(audienceOf(screen.id), role))
            .map(({ id, label }) => ({
                testID: `settings-${TEST_ID_PART[audienceOf(id)]}-${name}-${id}`,
                label,
                path: `${name}/${id}`,
            })),
    }))
    return [
        coreSection('Account'),
        coreSection('This device'),
        coreSection('Organization'),
        coreSection('System'),
        ...packageSections,
        coreSection('About'),
    ].filter(section => section.rows.length > 0)
}
