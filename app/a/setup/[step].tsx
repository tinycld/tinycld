import { SetupStepScreen } from '@tinycld/core/client/internal/components/setup/SetupStepScreen'
import { useParams } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function SetupStep() {
    const { step = 'next' } = useParams<{ step: string }>()
    return <SetupStepScreen param={step} />
}
