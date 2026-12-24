import { isValidElement, type ReactNode } from 'react'

interface NamedProps {
    accessibilityLabel?: string
    'aria-label'?: string
    label?: unknown
    children?: ReactNode
}

/**
 * The name that a trigger has for a screen reader, read from its props: native has no document to read it from. So the
 * text that a component writes inside itself is not found, only its `label`.
 */
export function triggerName(trigger: ReactNode): string | undefined {
    if (!isValidElement<NamedProps>(trigger)) return undefined
    const { accessibilityLabel, 'aria-label': ariaLabel, label, children } = trigger.props
    const ownName = accessibilityLabel ?? ariaLabel
    if (ownName) return ownName
    if (typeof label === 'string' && label) return label
    return textOf(children).replace(/\s+/g, ' ').trim() || undefined
}

/** A space around each element: "Filter" beside a badge with "3" is "Filter 3". The parts of one text stay as they are. */
function textOf(node: ReactNode): string {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(textOf).join('')
    return isValidElement<NamedProps>(node) ? ` ${textOf(node.props.children)} ` : ''
}
