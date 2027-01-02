import {
    type Change,
    changeBody,
    findTrigger,
    insertMention,
    type MentionSuggestion,
    type Selection,
    shownTextOf,
    type Trigger,
} from '@tinycld/core/client/internal/lib/comments/mention-edit'
import { isComposingKey, type PressedKey } from '@tinycld/core/client/internal/lib/is-composing-key'
import { useLayoutEffect, useRef, useState } from 'react'
import {
    Platform,
    type TextInputInstance,
    type TextInputKeyPressEvent,
    type TextInputSelectionChangeEvent,
} from 'react-native'

interface MentionTextArgs {
    /** The body, with the tokens. */
    value: string
    onChange: (body: string) => void
}

const NO_SELECTION: Selection = { start: 0, end: 0 }

/** The shown text of a body, its caret, and the search that the user types after `@`. */
export function useMentionText({ value, onChange }: MentionTextArgs) {
    const input = useRef<TextInputInstance>(null)
    const text = shownTextOf(value)
    // The place of the change is known only with the selection from before it. It comes in an event that does not render
    const selection = useRef<Selection>({ start: text.length, end: text.length })
    const [caret, setCaret] = useState<number | null>(null)
    const [isFocused, setIsFocused] = useState(false)
    /** The place of the `@` whose list the user closed. */
    const [closedAt, setClosedAt] = useState<number | null>(null)
    const waitingCaret = useRef<number | null>(null)

    const select = (next: Selection) => {
        selection.current = next
        // With a selected text, there is no place for a search
        setCaret(next.start === next.end ? next.end : null)
    }
    const take = ({ body, caret: next }: Change, isShown: boolean) => {
        select({ start: next, end: next })
        if (!isShown) waitingCaret.current = next
        onChange(body)
    }

    // The field puts the caret at the end of a text that it did not type itself
    useLayoutEffect(() => {
        const next = waitingCaret.current
        if (next === null || !input.current) return
        waitingCaret.current = null
        placeCaret(input.current, next)
    })

    const trigger = isFocused && caret !== null ? findTrigger(value, caret) : null
    return {
        text,
        /** The search with an open list. */
        trigger: trigger !== null && trigger.from !== closedAt ? trigger : null,
        closeList: () => setClosedAt(trigger?.from ?? null),
        pick(at: Trigger, person: MentionSuggestion) {
            take(insertMention(value, at, person), false)
        },
        inputProps: {
            ref: input,
            onChangeText(next: string) {
                const change = changeBody(value, selection.current, next)
                // Another `@`, later also in the same place, gets its list again
                const search = findTrigger(change.body, change.caret)
                if (search?.from !== closedAt) setClosedAt(null)
                take(change, shownTextOf(change.body) === next)
            },
            onSelectionChange: (event: TextInputSelectionChangeEvent) =>
                select(event.nativeEvent.selection ?? NO_SELECTION),
            onFocus: () => setIsFocused(true),
            onBlur: () => setIsFocused(false),
        },
    }
}

function placeCaret(input: TextInputInstance, caret: number) {
    // On web, the instance is the element
    if (Platform.OS === 'web')
        (input as unknown as HTMLTextAreaElement).setSelectionRange(caret, caret)
    else input.setSelection(caret, caret)
}

interface MentionKeys {
    candidates: readonly MentionSuggestion[]
    selected: number
    onSelect: (index: number) => void
    onPick: (person: MentionSuggestion) => void
    onSubmit: () => void
    submitOnEnter: boolean
}

/** The keys of the field. Escape is not here: the list is a layer, so the key closes only the list. */
export function onMentionKey(event: TextInputKeyPressEvent, keys: MentionKeys): void {
    const native: PressedKey = event.nativeEvent
    if (isComposingKey(native)) return
    const { candidates, selected, onSelect } = keys
    const count = candidates.length
    const isModified = native.metaKey === true || native.ctrlKey === true
    const isEnter = native.key === 'Enter'
    if (isEnter && isModified) keys.onSubmit()
    else if (count > 0 && native.key === 'ArrowDown') onSelect((selected + 1) % count)
    else if (count > 0 && native.key === 'ArrowUp') onSelect((selected - 1 + count) % count)
    else if (count > 0 && !native.shiftKey && (isEnter || native.key === 'Tab'))
        keys.onPick(candidates[selected])
    else if (isEnter && keys.submitOnEnter && !native.shiftKey) keys.onSubmit()
    else return
    event.preventDefault()
}
