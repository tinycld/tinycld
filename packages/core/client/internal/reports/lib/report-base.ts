import { packages } from 'ferrobase:packages'
import { recordHrefOf } from '@tinycld/core/client/internal/reports/lib/record-href'
import type { Href } from 'one'
import { createContext, createElement, type ReactNode, use } from 'react'

/**
 * The address of a path under a report base: `reports/…` is a page of the app, and `<package>/…` is a page of that
 * package, which the build places. It throws for a package with no page: the host gave a wrong `basePath`.
 */
export function reportHref(path: string): Href {
    const href = recordHrefOf(path, name => packages.find(entry => entry.name === name)?.mount)
    if (href === null) throw new Error(`"${path}" is not a page of the app or of a package`)
    return href as Href
}

/** The route the report view lives under when its host names no other: core's own. */
export const REPORTS_BASE = 'reports'

// Scoped to one mounted report view, so two views on two routes never share a base.
const ReportBase = createContext<string>(REPORTS_BASE)

/** Sets the route a report view's drills and Back links are built under. */
export function ReportBaseProvider({ base, children }: { base: string; children: ReactNode }) {
    return createElement(ReportBase.Provider, { value: base }, children)
}

/**
 * The route the report view is drawn under, without the app prefix: `<base>/<id>`
 * is a report and `<base>` is the list its Back link opens. A host's base starts
 * with the name of its package. A host that draws
 * ReportScreen on its own route passes it as `basePath` and owns both routes.
 */
export function useReportBase(): string {
    return use(ReportBase)
}
