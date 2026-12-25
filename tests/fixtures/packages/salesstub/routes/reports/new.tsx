import { NewReportScreen } from '@tinycld/core/client/reports/screens/NewReportScreen'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

/** A new report of the package, on the route of the package. */
export default function SalesStubNewReport() {
    return <NewReportScreen basePath="salesstub/reports" />
}
