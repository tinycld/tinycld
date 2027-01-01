import {
    type PopoverRect,
    type TriggerPopoverPayload,
    type TriggerPopoverSelection,
    triggerPopoverKind,
    UI_POPOVER_EXITED,
    UI_POPOVER_RESULT,
    UI_POPOVER_UPDATE,
    UI_SHOW_POPOVER,
} from '@tinycld/core/client/lib/editor/message-bus/popover-protocol'
import {
    makeMessage,
    type RawEditorMessage,
} from '@tinycld/core/client/lib/editor/message-bus/types'
import {
    type SerializableTriggerConfig,
    type TriggerItem,
    triggerPluginKey,
} from '@tinycld/core/client/lib/editor/rich/triggers'
import type { EditorView } from '@tiptap/pm/view'
import type { exitSuggestion, SuggestionOptions } from '@tiptap/suggestion'
import * as z from 'zod/mini'
import { decode } from './messages'

export interface TriggerBridgeDeps {
    post: (message: object) => void
    /** Calls the listener with each message of the host. Returns the end of that. */
    listen: (listener: (message: RawEditorMessage) => void) => () => void
    newRequestId: (triggerId: string) => string
    exitSuggestion: typeof exitSuggestion
    /** Goes with each message, so that the host does not answer for another editor of the screen. */
    editorInstanceId: string
}

const selectionSchema: z.ZodMiniType<TriggerPopoverSelection> = z.object({ itemId: z.string() })
const resultSchema = z.discriminatedUnion('action', [
    z.object({ action: z.literal('select'), payload: selectionSchema }),
    z.object({ action: z.literal('dismiss') }),
])

/** A DOMRect changes with the page, so its numbers are copied. */
function rectOf(rect: DOMRect | null | undefined): PopoverRect | null {
    if (!rect) return null
    const { top, left, width, height } = rect
    return { top, left, width, height, scrollX: window.scrollX, scrollY: window.scrollY }
}

/**
 * The list of a trigger, such as the one of `@`, in the page. The host draws it, because a list in the page would end at
 * the edge of the web view.
 *
 * The filter, the active row and the insert stay in the page. The range of the typed query changes with each key press,
 * and only the page knows it. The keys stay here too, because the list of the host has no focus.
 */
export function createTriggerBridgeRender(
    { id }: Pick<SerializableTriggerConfig, 'id'>,
    { post: postToHost, listen, newRequestId, exitSuggestion, editorInstanceId }: TriggerBridgeDeps
): NonNullable<SuggestionOptions<TriggerItem>['render']> {
    return () => {
        let requestId: string | null = null
        // The plugin makes a new one at each change, with the range of that moment
        let command: ((item: TriggerItem) => void) | null = null
        let items: TriggerItem[] = []
        let query = ''
        let selectedIndex = 0
        let view: EditorView | null = null
        let stopListening = () => {}

        const post = (type: string, payload: object) => {
            if (requestId === null) return
            postToHost(makeMessage('ui', type, { ...payload, editorInstanceId }, requestId))
        }
        const contents = () => ({
            payload: { items, query, selectedIndex } satisfies TriggerPopoverPayload,
        })
        const select = (index: number) => {
            selectedIndex = index
            post(UI_POPOVER_UPDATE, contents())
        }
        const dismiss = () => {
            if (view) exitSuggestion(view, triggerPluginKey(id))
        }

        function receive(message: RawEditorMessage) {
            if (message.namespace !== 'ui' || message.type !== UI_POPOVER_RESULT) return
            if (requestId === null || message.requestId !== requestId) return
            const result = decode(resultSchema, message.payload)
            if (result?.action === 'dismiss') dismiss()
            if (result?.action !== 'select') return
            const picked = items.find(item => item.id === result.payload.itemId)
            if (picked) command?.(picked)
        }

        return {
            onStart: props => {
                command = props.command
                items = props.items
                query = props.query
                selectedIndex = 0
                view = props.editor.view
                const rect = rectOf(props.clientRect?.())
                // With no place, the host would draw the list in the corner of the screen
                if (!rect) return
                requestId = newRequestId(id)
                stopListening = listen(receive)
                post(UI_SHOW_POPOVER, { kind: triggerPopoverKind(id), rect, ...contents() })
            },

            onUpdate: props => {
                command = props.command
                items = props.items
                query = props.query
                // The active row stays while the user types more of the name
                select(Math.min(selectedIndex, Math.max(0, items.length - 1)))
            },

            onKeyDown: ({ event }) => {
                if (requestId === null) return false
                if (event.key === 'Escape') {
                    dismiss()
                    event.preventDefault()
                    return true
                }
                if (items.length === 0) return false
                if (event.key === 'ArrowDown') select((selectedIndex + 1) % items.length)
                else if (event.key === 'ArrowUp') {
                    select((selectedIndex - 1 + items.length) % items.length)
                } else if (event.key === 'Enter' || event.key === 'Tab') {
                    command?.(items[selectedIndex])
                } else return false
                event.preventDefault()
                return true
            },

            onExit: () => {
                post(UI_POPOVER_EXITED, {})
                stopListening()
                stopListening = () => {}
                requestId = null
                command = null
                items = []
                query = ''
                view = null
            },
        }
    }
}
