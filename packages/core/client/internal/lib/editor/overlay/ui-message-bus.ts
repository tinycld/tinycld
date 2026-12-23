import type { EditorMessage } from '@tinycld/core/client/lib/editor/message-bus/types'

// The messages of the native editors to the code that draws their popovers. A screen can have more than one editor, each
// with its own subscriber, so a message goes only to the subscriber of its editor.

type Handler = (message: EditorMessage) => void

interface Subscription {
    handler: Handler
    instanceId?: string
}

const subscriptions = new Set<Subscription>()

/** The editor that sent the message. A message without one is for all, such as the end of a popover at a scroll. */
function senderOf(message: EditorMessage): string | undefined {
    const payload = message.payload as { editorInstanceId?: unknown } | null | undefined
    const id = payload?.editorInstanceId
    return typeof id === 'string' ? id : undefined
}

/** Without `instanceId` the handler gets the messages of each editor. The return ends the subscription. */
export function subscribeUiMessage(handler: Handler, instanceId?: string): () => void {
    const subscription: Subscription = { handler, instanceId }
    subscriptions.add(subscription)
    return () => {
        subscriptions.delete(subscription)
    }
}

/** An error of one handler comes after the others have the message. */
export function publishUiMessage(message: EditorMessage): void {
    const sender = senderOf(message)
    const errors: unknown[] = []
    for (const { handler, instanceId } of [...subscriptions]) {
        if (sender !== undefined && instanceId !== undefined && instanceId !== sender) continue
        try {
            handler(message)
        } catch (error) {
            errors.push(error)
        }
    }
    if (errors.length > 0) throw errors[0]
}

/** Only for tests. */
export function resetUiMessageBus(): void {
    subscriptions.clear()
}
