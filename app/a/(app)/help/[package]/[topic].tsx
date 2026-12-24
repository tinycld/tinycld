import { HelpTopicScreen } from '@tinycld/core/client/internal/components/help/HelpTopicScreen'
import { useParams } from 'one'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function HelpTopic() {
    // As in the page of the package
    const params = useParams<{ package: string; topic: string }>()
    return <HelpTopicScreen id={`${params.package}:${params.topic}`} />
}
