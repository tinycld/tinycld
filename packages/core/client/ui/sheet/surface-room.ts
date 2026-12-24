import { createContext, useContext } from 'react'

/** The height of a dialog or a sheet, in px, when the keyboard leaves less than it wants. */
type SurfaceRoom = 'full' | 'small' | 'tiny'

// A field with its label is about 70 high. The title row and the buttons are about 125, and about 90 when they are small
const SMALL_PX = 280
const TINY_PX = 160

/** `cap`: the greatest height while the keyboard shows, or null. */
export function surfaceRoom(cap: number | null): SurfaceRoom {
    if (cap === null || cap >= SMALL_PX) return 'full'
    return cap < TINY_PX ? 'tiny' : 'small'
}

const SurfaceRoomContext = createContext<SurfaceRoom>('full')

export const SurfaceRoomProvider = SurfaceRoomContext.Provider

/**
 * On a phone on its side, the keyboard leaves no height for the fields of a surface. The title row and the buttons then
 * get small, and the title row goes away in a tiny room. The buttons stay: the user needs them. The elements around the
 * fields stay the same, so that a field keeps its text and its focus.
 */
export const useSurfaceRoom = () => useContext(SurfaceRoomContext)
