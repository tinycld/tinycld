import { type SlotEntry, slot } from 'ferrobase:packages'
import { useQuery } from '@tanstack/react-query'
import { lazyPart } from '@tinycld/core/client/internal/file-viewer/lazy-part'
import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import { isRecord } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import type { ReportPanelProps } from '@tinycld/core/client/reports/hooks/use-panel-title'
import type { ReportPanelContribution } from '@tinycld/core/client/reports/lib/report-panels'
import { type ComponentType, createElement } from 'react'
import { RecordPanelLoading } from '../components/RecordPanelLoading'
import type { PanelKey } from '../lib/record-panel'

export interface RegisteredPanel extends PanelKey {
    Component: ComponentType<ReportPanelProps>
}

type Entry = SlotEntry<ReportPanelContribution>

// The path is matched against a row's `open` segment by segment.
const PANEL_PATH = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/

// A loaded panel is one object for the session, so the table's links keep their identity
const loaded = new Map<Entry, RegisteredPanel>()

/** The types of a package say nothing about a package that was built with others, so each part is checked here. */
async function panelOf(entry: Entry): Promise<RegisteredPanel> {
    const value: unknown = (await entry.load()).default
    if (!isRecord(value)) throw new Error('The default export of the entry is no object')
    const { path, load } = value as unknown as ReportPanelContribution
    if (typeof path !== 'string' || !PANEL_PATH.test(path)) {
        throw new Error(`The path of the panel is not segments of letters, digits, _ and -`)
    }
    if (typeof load !== 'function') throw new Error('The `load` of the panel is no function')
    return {
        slug: entry.package,
        path,
        Component: lazyPart(load, createElement(RecordPanelLoading)),
    }
}

/** It never rejects: an entry that fails must not stop the others. A later call loads only the ones that failed. */
async function loadEntry(entry: Entry): Promise<RegisteredPanel | null> {
    const known = loaded.get(entry)
    if (known) return known
    try {
        const panel = await panelOf(entry)
        loaded.set(entry, loaded.get(entry) ?? panel)
        return loaded.get(entry) ?? panel
    } catch (error) {
        log.error('reports.record-panel', error, { package: entry.package })
        return null
    }
}

export async function loadPanels(entries: readonly Entry[]): Promise<RegisteredPanel[]> {
    const found = await Promise.all(entries.map(loadEntry))
    const byKey = new Map<string, RegisteredPanel>()
    for (const panel of found) {
        const key = `${panel?.slug}/${panel?.path}`
        if (panel && !byKey.has(key)) byKey.set(key, panel)
    }
    return [...byKey.values()]
}

const NO_PANELS: RegisteredPanel[] = []
const packageOf = (panel: RegisteredPanel) => panel.slug

/**
 * The record panels that the packages give. Empty until their entries have loaded, so a row then opens its record as a
 * screen. A package that is closed for this user has no panel.
 */
export function useReportPanels(): readonly RegisteredPanel[] {
    const query = useQuery({
        queryKey: ['reports', 'panels'],
        queryFn: () => loadPanels(slot('core.reportPanels')),
        refetchOnWindowFocus: false,
        // The entries are a part of the app: no server answers this
        networkMode: 'always',
    })
    return useOpenPackages(query.data ?? NO_PANELS, packageOf)
}
