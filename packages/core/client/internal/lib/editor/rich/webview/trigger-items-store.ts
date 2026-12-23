import type { TriggerItem } from '@tinycld/core/client/lib/editor/rich/triggers'
import { setMentionLabels } from '../mention-node'

/**
 * The names of each trigger in the page. The host sends them after the editor is there, and again when they change. The
 * list of a trigger reads them at each key press, so no editor is built again for them.
 */
const items = new Map<string, TriggerItem[]>()

export function setTriggerItems(triggerId: string, next: TriggerItem[]): void {
    items.set(triggerId, next)
    // A mention in the text shows the name from the same list
    setMentionLabels(triggerId, next)
}

export function getTriggerItems(triggerId: string): TriggerItem[] {
    return items.get(triggerId) ?? []
}
