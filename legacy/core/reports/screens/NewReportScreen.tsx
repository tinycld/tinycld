import { useLocalSearchParams } from 'expo-router'
import { ReportBuilderPanel } from '../components/builder/ReportBuilderPanel'
import { HostedRedirect } from '../components/HostedRedirect'
import { ReportView } from '../components/ReportView'
import { useBackToReports } from '../hooks/useBackToReports'
import { useReportBuilder } from '../hooks/useReportBuilder'
import { useReportCatalog } from '../hooks/useReportCatalog'
import { useReportTermsGate } from '../hooks/useReportTermsGate'
import { useReportView } from '../hooks/useReportView'
import type { ReportAccess } from '../lib/access'
import type { Catalog } from '../lib/builder/columns'
import { newReportStep } from '../lib/hub-rows'
import { REPORTS_BASE, ReportBaseProvider } from '../lib/report-base'
import { hostedNewReportPath } from '../lib/report-hosts'
import type { CatalogSource } from '../lib/types'
import { NEW_REPORT_KEY } from '../stores/report-ui-store'
import { catalogFrameState, ReportFrame } from './ReportScreen'

// A draft the reader is making: theirs to design and save, not yet shareable.
const DRAFT_ACCESS: ReportAccess = {
    isOwner: true,
    canEdit: true,
    canShare: false,
    canPublish: false,
    canDelete: false,
    isShipped: false,
}

interface NewReportProps {
    catalog: Catalog
    base: CatalogSource
    onBack: () => void
}

function NewReport({ catalog, base, onBack }: NewReportProps) {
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
        <ReportView model={model} side={<ReportBuilderPanel builder={builder} preview={model} />} />
    )
}

/**
 * `basePath` is the route this screen is drawn under, without the org prefix, when
 * it is not core's own (see ReportScreen). Core's own route moves a hosted source
 * to its package's New report route.
 */
export function NewReportScreen({ basePath = REPORTS_BASE }: { basePath?: string }) {
    const { source } = useLocalSearchParams<{ source?: string }>()
    const hostedPath = basePath === REPORTS_BASE ? hostedNewReportPath(source) : null
    if (hostedPath) return <HostedRedirect path={hostedPath} />
    return (
        <ReportBaseProvider base={basePath}>
            <NewReportBody source={source} />
        </ReportBaseProvider>
    )
}

function NewReportBody({ source }: { source: string | undefined }) {
    const catalog = useReportCatalog()
    const onBack = useBackToReports()
    const terms = useReportTermsGate(source)
    const base = catalog.byKey.get(source ?? '')
    const step = newReportStep({ isCatalogReady: catalog.isReady, hasSource: !!base, terms })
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
    if (step === 'unknown-source' || !base) {
        return <ReportFrame title="New report" state="unknown-source" onBack={onBack} />
    }
    return <NewReport catalog={catalog.byKey} base={base} onBack={onBack} />
}
