import { useEffect, useRef } from 'react'

const OUTSIDE = {
    position: 'absolute',
    left: -10000,
    width: 1,
    height: 1,
    overflow: 'hidden',
} as const

/**
 * A program that fills each input of a page fills this one too, and the server drops its answers with no message. So
 * nothing that a person does may write here: no key, no press, and no program that fills forms for a person.
 *
 * With `inert`, a program that types with real key events cannot fill it either: the other checks of the server stay.
 */
export function TrapField({ onChangeText }: { onChangeText: (text: string) => void }) {
    const input = useRef<HTMLInputElement>(null)
    // Not `onChange`: React gives no event for a script that sets `value` and then sends the event
    useEffect(() => {
        const node = input.current
        if (!node) return
        const onInput = () => onChangeText(node.value)
        node.addEventListener('input', onInput)
        node.addEventListener('change', onInput)
        return () => {
            node.removeEventListener('input', onInput)
            node.removeEventListener('change', onInput)
        }
    }, [onChangeText])
    return (
        <div inert aria-hidden style={OUTSIDE}>
            <input
                ref={input}
                type="text"
                // No word that a browser knows as data of a person
                name="topic"
                autoComplete="off"
                tabIndex={-1}
                // Known names of password managers, some of which fill a field also with `autocomplete="off"`
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                data-form-type="other"
                data-testid="web-form-hp"
            />
        </div>
    )
}
