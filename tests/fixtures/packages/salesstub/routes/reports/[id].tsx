import { ReportScreen } from '@tinycld/core/client/reports/screens/ReportScreen'
import { useParams } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A report of the package, on the route of the package. */
export default function SalesStubReport() {
    const { id = '' } = useParams<{ id: string }>()
    return <ReportScreen id={id} basePath="salesstub/reports" />
}
