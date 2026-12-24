import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { HelpBody } from '@tinycld/core/client/internal/components/help/HelpBody'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { useHelpBody } from '@tinycld/core/client/internal/lib/help/use-help-body'
import type { HelpTopic } from '@tinycld/core/client/lib/help/types'

/** The text of a topic, while it loads and when it did not load too. It does not scroll. */
export function HelpTopicView({ topic }: { topic: HelpTopic }) {
    const { body, imageUri, isError, retry } = useHelpBody(topic)
    if (body !== null) return <HelpBody body={body} imageUri={imageUri} />
    if (isError) {
        return <LoadFailure testID="help-topic-failure" what="topic" isVisible onRetry={retry} />
    }
    return <LoadingState />
}
