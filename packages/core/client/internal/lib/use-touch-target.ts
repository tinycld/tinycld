import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'

/** The classes that make a small button large enough for a finger, 44 px, and none for a mouse. */
export const useTouchTarget = (): string => (useCoarsePointer() ? 'min-h-11 min-w-11' : '')

const FINGER_HEIGHT = { minHeight: 44 } as const

/**
 * `useTouchTarget` for an input, as a style: `PlainInput` sets its least height in a style, which wins over a class. It
 * gives no least width, so the input keeps its own.
 */
export const useTouchInputStyle = () => (useCoarsePointer() ? FINGER_HEIGHT : undefined)
