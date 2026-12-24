import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useEffect, useRef } from 'react'
import { type HostInstance, Text } from 'react-native'

// The types of `Text` have no `tabIndex`. The browser gives the focus only to an element that has one.
const FOCUSABLE = { tabIndex: -1 } as const

/**
 * The one heading of a page of the setup. It takes the focus when the page opens, so a screen reader reads it, and the
 * next Tab goes to the first field.
 */
export function PageHeading({ text, className = '' }: { text: string; className?: string }) {
    const ref = useRef<HostInstance>(null)
    useEffect(() => {
        if (ref.current) moveFocus(ref.current)
    }, [])
    return (
        <Text
            ref={ref}
            accessibilityRole="header"
            aria-level={1}
            className={`text-3xl font-bold text-foreground web:outline-none ${className}`}
            {...FOCUSABLE}
        >
            {text}
        </Text>
    )
}
