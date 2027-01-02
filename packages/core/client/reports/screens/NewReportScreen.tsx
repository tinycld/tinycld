import { ReportBuilderPanel } from '@tinycld/core/client/internal/reports/components/builder/ReportBuilderPanel'
import { HostFrame } from '@tinycld/core/client/internal/reports/components/HostFrame'
import { PackageReportRedirect } from '@tinycld/core/client/internal/reports/components/PackageReportRedirect'
import {
    catalogFrameState,
    ReportFrame,
} from '@tinycld/core/client/internal/reports/components/ReportFrame'
import { ReportView } from '@tinycld/core/client/internal/reports/components/ReportView'
import { useBackToReports } from '@tinycld/core/client/internal/reports/hooks/use-back-to-reports'
import { useLatch } from '@tinycld/core/client/internal/reports/hooks/use-latch'
import { useReportBuilder } from '@tinycld/core/client/internal/reports/hooks/use-report-builder'
import { useReportHosts } from '@tinycld/core/client/internal/reports/hooks/use-report-hosts'
import { useReportTermsGate } from '@tinycld/core/client/internal/reports/hooks/use-report-terms-gate'
import { useReportView } from '@tinycld/core/client/internal/reports/hooks/use-report-view'
import type { ReportAccess } from '@tinycld/core/client/internal/reports/lib/access'
import type { Catalog } from '@tinycld/core/client/internal/reports/lib/builder/columns'
import { newReportStep } from '@tinycld/core/client/internal/reports/lib/hub-rows'
import {
    REPORTS_BASE,
    ReportBaseProvider,
} from '@tinycld/core/client/internal/reports/lib/report-base'
import { NEW_REPORT_KEY } from '@tinycld/core/client/internal/reports/stores/report-ui-store'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import { useReportCatalog } from '@tinycld/core/client/reports/hooks/use-report-catalog'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'
import { useParams } from 'one'

// A draft the reader is making: theirs to design and save, not yet shareable.
const DRAFT_ACCESS: ReportAccess = {
    isOwner: true,
    canEdit: true,
    canShare: false,
    canPublish: false,
    losesOnUnpublish: false,
    canDelete: false,
    canCopy: true,
    isShipped: false,
}

const LOST_SOURCE = 'This kind of report cannot be opened now. Your changes are kept here.'

interface NewReportProps {
    catalog: Catalog
    base: CatalogSource
    lost: string | null
    onBack: () => void
}

function NewReport({ catalog, base, lost, onBack }: NewReportProps) {
    const builder = useReportBuilder({ mode: 'new', catalog, base, record: null, spec: null })
    const model = useReportView({
        reportKey: NEW_REPORT_KEY,
        title: builder.title || 'New report',
        defs: builder.previewSpec?.params ?? [],
        source: builder.previewSpec ? { kind: 'draft', spec: builder.previewSpec } : null,
        access: DRAFT_ACCESS,
        broken: null,
        isEditing: true,
        onBack,
        spec: builder.previewSpec,
    })
    return (
        <ReportView
            model={model}
            side={<ReportBuilderPanel builder={builder} preview={model} lost={lost} />}
        />
    )
}

/**
 * `basePath` is the route this screen is drawn under, without the app prefix, when
 * it is not core's own (see ReportScreen). Core's own route moves a hosted source
 * to its package's New report route.
 */
export function NewReportScreen({ basePath = REPORTS_BASE }: { basePath?: string }) {
    const { source } = useParams<{ source?: string }>()
    const hosts = useReportHosts()
    const isCoreRoute = basePath === REPORTS_BASE
    const onBack = useBackToReports()
    const host = hosts.sourceHost(source)
    // Not the builder without the entry of the package of the source
    if (host.status !== 'ready') {
        const retry = () => hosts.retry(source)
        const frame = { title: 'New report', onRetry: retry, onBack }
        return <HostFrame status={host.status} {...frame} />
    }
    if (isCoreRoute && host.path) {
        const from = `${appHref(REPORTS_BASE)}/new`
        return <PackageReportRedirect from={from} path={host.path} />
    }
    return (
        <ReportBaseProvider base={basePath}>
            <NewReportBody key={source} source={source} />
        </ReportBaseProvider>
    )
}

function NewReportBody({ source }: { source: string | undefined }) {
    const catalog = useReportCatalog()
    const onBack = useBackToReports()
    const terms = useReportTermsGate(source)
    const base = catalog.byKey.get(source ?? '')
    const step = newReportStep({ isCatalogReady: catalog.isReady, hasSource: !!base, terms })
    // An open builder stays with its draft when the catalog or the terms of the source change
    const opened = useLatch(step === 'build' && base ? { catalog: catalog.byKey, base } : null)
    if (opened) {
        const lost = step === 'build' ? null : LOST_SOURCE
        return <NewReport {...opened} lost={lost} onBack={onBack} />
    }
    if (step === 'catalog') {
        return (
            <ReportFrame
                title="New report"
                state={catalogFrameState(catalog)}
                onBack={onBack}
                onRetry={catalog.retry}
            />
        )
    }
    if (step === 'wait') return <ReportFrame title="New report" state="loading" onBack={onBack} />
    return <ReportFrame title="New report" state="unknown-source" onBack={onBack} />
}
