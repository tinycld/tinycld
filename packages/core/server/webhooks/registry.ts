import { addSource, type WebhookSource } from '@tinycld/core/server/internal/webhooks/entries'

export type { WebhookSource } from '@tinycld/core/server/internal/webhooks/entries'

/**
 * Receives the webhooks of an outside server at `POST /api/core/webhooks/<name>`. Call it at the top of the server entry
 * of the package. The name has letters, digits and `-` only. An error in the source stops the load of the server code.
 */
export function provideWebhookSource(name: string, source: WebhookSource): void {
    addSource(name, source)
}
