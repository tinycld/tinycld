import { ReportScreen } from '@tinycld/core/client/reports/screens/ReportScreen'
import { useParams } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ReportPage() {
    const { id = '' } = useParams<{ id: string }>()
    // Each report is its own screen: a drill or a copy starts with no state of the one before
    return <ReportScreen key={id} id={id} />
}
