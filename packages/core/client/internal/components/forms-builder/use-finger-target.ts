import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'

/** The classes that give a small control of the builder a target of 44 pt, where the pointer is a finger. */
export const useFingerTarget = () =>
    useCoarsePointer() ? 'min-h-11 min-w-11 items-center justify-center' : ''
