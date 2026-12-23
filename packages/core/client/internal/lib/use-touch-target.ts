import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'

/** The classes that make a small button large enough for a finger, 44 px, and none for a mouse. */
export const useTouchTarget = (): string => (useCoarsePointer() ? 'min-h-11 min-w-11' : '')
