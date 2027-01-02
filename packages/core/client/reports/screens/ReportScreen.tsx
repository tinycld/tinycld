import { useSetPageParams } from '@tinycld/core/client/internal/lib/page-params'
import { EditReport } from '@tinycld/core/client/internal/reports/components/builder/EditReport'
import { HostFrame } from '@tinycld/core/client/internal/reports/components/HostFrame'
import { PackageReportRedirect } from '@tinycld/core/client/internal/reports/components/PackageReportRedirect'
import { ReportDrillPanel } from '@tinycld/core/client/internal/reports/components/ReportDrillPanel'
import {
    NOT_INSTALLED,
    ReportFrame,
} from '@tinycld/core/client/internal/reports/components/ReportFrame'
import { ReportView } from '@tinycld/core/client/internal/reports/components/ReportView'
import { ReportShareDialog } from '@tinycld/core/client/internal/reports/components/share/ReportShareDialog'
import {
    useBackToReports,
    useReportBack,
} from '@tinycld/core/client/internal/reports/hooks/use-back-to-reports'
import { useIsDrillPage } from '@tinycld/core/client/internal/reports/hooks/use-drill-panel'
import { useHubActions } from '@tinycld/core/client/internal/reports/hooks/use-hub-actions'
import { useReportHosts } from '@tinycld/core/client/internal/reports/hooks/use-report-hosts'
import { useReportRecord } from '@tinycld/core/client/internal/reports/hooks/use-report-record'
import { useReportTermsGate } from '@tinycld/core/client/internal/reports/hooks/use-report-terms-gate'
import { useReportView } from '@tinycld/core/client/internal/reports/hooks/use-report-view'
import { copyTitle, MAX_TITLE } from '@tinycld/core/client/internal/reports/lib/hub-rows'
import { HUB_BACK_LABEL } from '@tinycld/core/client/internal/reports/lib/report-back'
import {
    REPORTS_BASE,
    ReportBaseProvider,
    useReportBase,
} from '@tinycld/core/client/internal/reports/lib/report-base'
import { EDIT_KEY, FROM_KEY } from '@tinycld/core/client/internal/reports/lib/view-url'
import { useReportUIStore } from '@tinycld/core/client/internal/reports/stores/report-ui-store'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useReportCatalog } from '@tinycld/core/client/reports/hooks/use-report-catalog'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import {
    canCopyReport,
    UNREADABLE_SPEC,
} from '@tinycld/core/shared/internal/reports/definition/broken'
import type { ReportSpec } from '@tinycld/core/shared/internal/reports/definition/schema'
import { useParams } from 'one'
import { useState } from 'react'

type RecordModel = ReturnType<typeof useReportRecord>

interface ReportBack {
    label: string
    onBack: () => void
}

const sourceOf = (record: RecordModel) => record.record?.source || record.spec?.source

// The builder designs only a report it can read over an installed source, so Edit
// report is offered only then; a report whose source is gone says so instead.
function useDesignability(spec: ReportSpec | null, sourceKey: string | undefined) {
    const catalog = useReportCatalog()
    const isGone = catalog.isReady && sourceKey !== undefined && !catalog.byKey.has(sourceKey)
    return {
        canDesign: spec !== null && catalog.byKey.has(spec.source),
        missingNote: isGone ? NOT_INSTALLED : null,
    }
}

function SavedReportView({ record, back }: { record: RecordModel; back: ReportBack }) {
    const report = record.record
    const openShare = useReportUIStore(s => s.openShare)
    const actions = useHubActions()
    const sourceKey = sourceOf(record)
    const { canDesign, missingNote } = useDesignability(record.spec, sourceKey)
    const setParams = useSetPageParams()
    const isCovered = useIsDrillPage()
    // The Save as prompt is a modal toggle: local UI state.
    const [isSavingAs, setSavingAs] = useState(false)
    const canCopy =
        report !== undefined &&
        record.access.canCopy &&
        canCopyReport({ spec: report.spec, broken: report.broken })
    const model = useReportView({
        reportKey: report?.id ?? '',
        title: report?.title ?? '',
        defs: record.spec?.params ?? [],
        source: report && record.spec ? { kind: 'saved', reportId: report.id } : null,
        sourceKey,
        access: record.access,
        broken: record.broken ?? (record.spec ? null : UNREADABLE_SPEC),
        isEditing: false,
        onBack: back.onBack,
        backLabel: back.label,
        onEdit: canDesign ? () => setParams({ [EDIT_KEY]: '1' }) : undefined,
        missingNote,
        onShare: report ? () => openShare(report.id) : undefined,
        onSaveAs: canCopy ? () => setSavingAs(true) : undefined,
        spec: record.spec,
    })
    const onSaveCopy = (title: string) => {
        setSavingAs(false)
        if (report) actions.duplicate(report.id, title)
    }
    // The figure opens its report beside this one on a wide window (D4), else as a screen.
    const drill = report
        ? { sourceId: report.id, hasPanel: true, scope: 'main' as const }
        : undefined
    const side = report ? (
        <ReportDrillPanel sourceId={report.id} sourceTitle={report.title ?? ''} />
    ) : null
    return (
        <>
            <ReportView model={model} drill={drill} side={side} isCovered={isCovered} />
            <ReportShareDialog />
            <PromptDialog
                isOpen={isSavingAs}
                onClose={() => setSavingAs(false)}
                onSubmit={onSaveCopy}
                title="Save as"
                placeholder="Report title"
                confirmLabel="Save copy"
                defaultValue={copyTitle(report?.title ?? '')}
                maxLength={MAX_TITLE}
                required
            />
        </>
    )
}

export interface ReportScreenProps {
    id: string
    /** The back link's press, for a report not opened from another one. Default: back, else the list of reports. */
    onBack?: () => void
    /**
     * The route this screen is drawn under, without the app prefix, when it is not
     * core's own: a drill and a saved copy open `<basePath>/<id>`, and Back with no
     * history opens `<basePath>`. The host owns both routes. The copied share link
     * is core's route.
     */
    basePath?: string
}

export function ReportScreen({ id, onBack, basePath = REPORTS_BASE }: ReportScreenProps) {
    return (
        <ReportBaseProvider base={basePath}>
            <ReportByOrigin id={id} onBack={onBack} />
        </ReportBaseProvider>
    )
}

// A drilled report (`from`) names its source on its back link; the hub's reads
// Reports and reads no record.
function ReportByOrigin({ id, onBack }: { id: string; onBack?: () => void }) {
    const search = useParams<{ [FROM_KEY]?: string }>()
    const fromId = search[FROM_KEY]
    if (fromId) return <ReportFromSource id={id} fromId={fromId} />
    return <ReportFromHub id={id} onBack={onBack} />
}

function ReportFromSource({ id, fromId }: { id: string; fromId: string }) {
    const back = useReportBack(fromId)
    return <ReportScreenBody id={id} back={back} />
}

function ReportFromHub({ id, onBack }: { id: string; onBack?: () => void }) {
    const toReports = useBackToReports()
    return (
        <ReportScreenBody id={id} back={{ label: HUB_BACK_LABEL, onBack: onBack ?? toReports }} />
    )
}

function ReportScreenBody({ id, back }: { id: string; back: ReportBack }) {
    const record = useReportRecord(id)
    const source = sourceOf(record)
    const terms = useReportTermsGate(source)
    const base = useReportBase()
    const search = useParams<{ [EDIT_KEY]?: string }>()
    const frame = { onBack: back.onBack, backLabel: back.label }
    const hosts = useReportHosts()
    // Only core's own route moves a hosted report; a package route already is its home.
    const isCoreRoute = base === REPORTS_BASE
    const host = hosts.sourceHost(source, id)
    // Not the report without the entry of its package. A closed package says that the report is not there
    if (host.status !== 'ready' && terms !== 'closed') {
        const retry = () => hosts.retry(source)
        return <HostFrame title="" status={host.status} onRetry={retry} {...frame} />
    }
    if (isCoreRoute && host.status === 'ready' && host.path) {
        return <PackageReportRedirect from={`${appHref(REPORTS_BASE)}/${id}`} path={host.path} />
    }
    const shown = () => {
        if (record.state === 'loading' || terms === 'wait') {
            return <ReportFrame title="" state="loading" {...frame} />
        }
        if (record.state === 'error') {
            return <ReportFrame title="" state="error" onRetry={record.retry} {...frame} />
        }
        if (record.state === 'missing' || terms === 'closed') {
            return <ReportFrame title="" state="no-access" {...frame} />
        }
        return <SavedReportView record={record} back={back} />
    }
    // Not under the gates above: an open builder stays with its draft when one of them closes
    if (search[EDIT_KEY] === '1') {
        return <EditReport key={id} record={record} terms={terms} back={back} fallback={shown()} />
    }
    return shown()
}
