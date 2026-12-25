import { packages } from 'ferrobase:packages'
import { useSetPageParams } from '@tinycld/core/client/internal/lib/page-params'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { useDetailSurface } from '@tinycld/core/client/lib/use-detail-surface'
import type { ResultColumn, ResultRow } from '@tinycld/core/shared/internal/reports/types'
import { type Href, useParams } from 'one'
import { useCallback, useMemo, useRef } from 'react'
import { drillHref, firstOf, isDrillShown, shownDrillParams, useOpenDrill } from '../lib/drill'
import { figureKey, rowFocusKey } from '../lib/figure-focus'
import { recordHrefOf } from '../lib/record-href'
import { isRowShown, recordPanelParams, rowOpensInPanel } from '../lib/record-panel'
import { reportHref, useReportBase } from '../lib/report-base'
import type { ReportHosts } from '../lib/report-hosts-of'
import { RECORD_KEY, type SearchParams } from '../lib/view-url'
import { type ReportUIScope, useReportUIStore } from '../stores/report-ui-store'
import { useReportHosts } from './useReportHosts'
import { useReportPanels } from './useReportPanels'
import { useStable } from './useStable'

/** The report a view shows, for its figures' drills, and whether its screen hosts a drill panel. */
export interface RowDrill {
    sourceId: string
    hasPanel: boolean
    /** The view that draws the figures: it files them apart from the other view's. */
    scope: ReportUIScope
}

/** What a table's figures and rows open. */
export interface RowLinks {
    figureHref(column: ResultColumn, row: ResultRow): Href | null
    onFigure(column: ResultColumn, row: ResultRow): void
    figureKey(column: ResultColumn, row: ResultRow): string
    isFigureShown(column: ResultColumn, row: ResultRow): boolean
    rowHref(row: ResultRow): Href | null
    onRow(row: ResultRow): void
    /** The row label's key (rowFocusKey): the record panel's close sends the focus back there. */
    rowKey(row: ResultRow): string
    /** The record panel shows this row's record, opened by a press on this row (R11). */
    isRowShown(row: ResultRow): boolean
}

const mountOf = (name: string) => packages.find(entry => entry.name === name)?.mount

/** The address of a row's record, or null when its package has no page here. */
const recordHref = (hosts: ReportHosts, path: string) =>
    recordHrefOf(hosts.openTargetOf(path), mountOf) as Href | null

/**
 * A record's own screen. A row press and the record panel's Open as full screen both open it. It does nothing until the
 * hosts are there: the address of a record can need the rewrite of its package.
 */
export function useOpenRecordScreen(): (path: string) => void {
    const hosts = useReportHosts()
    return useCallback(
        (path: string) => {
            const href = hosts && recordHref(hosts, path)
            if (href) openPage(href)
        },
        [hosts]
    )
}

/**
 * A row press that opens its record beside the report (D5): a registered panel's
 * path, a wide window and a view that hosts the side panel. False: the row opens as
 * a screen.
 */
function useOpenRecordPanel(hasPanel: boolean) {
    const search = useParams<SearchParams>()
    const setParams = useSetPageParams()
    const surface = useDetailSurface()
    const panels = useReportPanels()
    const openRecord = useReportUIStore(s => s.openRecord)
    return (row: ResultRow): boolean => {
        const open = row.open
        if (!open || !rowOpensInPanel({ open, surface, hasPanel, panels })) return false
        setParams(recordPanelParams(open, search))
        openRecord(row.id)
        return true
    }
}

/**
 * The table's links, or undefined where figures and rows are plain (the builder's
 * preview passes no drill). They keep their identity while the drill keys, the
 * shown record and the pressed row stay, so FlashList redraws the rows (extraData)
 * only when a figure's or a row's mark may change.
 */
export function useRowLinks(drill: RowDrill | undefined): RowLinks | undefined {
    const base = useReportBase()
    const search = useParams<SearchParams>()
    const shown = useStable(shownDrillParams(search))
    const shownRecord = firstOf(search[RECORD_KEY])
    const openedRow = useReportUIStore(s => s.openedRow)
    const openDrill = useOpenDrill({
        sourceId: drill?.sourceId ?? '',
        hasPanel: drill?.hasPanel ?? false,
    })
    const openPanel = useOpenRecordPanel(drill?.hasPanel ?? false)
    // The presses read the newest handlers, so the links need not change with them.
    const openScreen = useOpenRecordScreen()
    const latest = useRef({ openDrill, openPanel, openScreen })
    latest.current = { openDrill, openPanel, openScreen }
    const hosts = useReportHosts()
    const sourceId = drill?.sourceId
    const scope = drill?.scope ?? 'main'
    const setDrillOrigin = useReportUIStore(s => s.setDrillOrigin)
    return useMemo<RowLinks | undefined>(() => {
        // Rows come from a run, which waits for the hosts
        if (sourceId === undefined || hosts === null) return undefined
        const record = { [RECORD_KEY]: shownRecord }
        return {
            figureHref: (column, row) => {
                const href = drillHref(column, row, sourceId, base)
                return href === null ? null : reportHref(href)
            },
            onFigure: (column, row) => {
                setDrillOrigin(figureKey(scope, column.id, row.id))
                latest.current.openDrill(column, row)
            },
            figureKey: (column, row) => figureKey(scope, column.id, row.id),
            isFigureShown: (column, row) => isDrillShown(column, row, shown),
            rowHref: row => (row.open ? recordHref(hosts, row.open) : null),
            onRow: row => {
                if (!row.open || latest.current.openPanel(row)) return
                latest.current.openScreen(row.open)
            },
            rowKey: row => rowFocusKey(scope, row.id),
            isRowShown: row => isRowShown(row, openedRow, record),
        }
    }, [sourceId, scope, shown, shownRecord, openedRow, base, setDrillOrigin, hosts])
}
