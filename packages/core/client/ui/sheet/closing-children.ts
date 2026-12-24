import {
    contentUser,
    keepUntilBlur,
    staysUntilBlur,
} from '@tinycld/core/client/ui/overlay/kept-content'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'

/**
 * The children that a sheet shows. On Android, a sheet that closes shows the ones of its last open render until the blur
 * of its field is sent: an owner can give no field in the commit that closes (`PromptDialog`, a form whose record is
 * gone), and that field would go before its blur (see `afterBlur`).
 *
 * After it the live ones show, and not only at the end of the slide: a form that its owner takes away must start again at
 * the next open. An open before the blur shows the closed ones for one commit, for the same reason.
 */
export function useClosingChildren(isOpen: boolean, children: ReactNode): ReactNode {
    // `live` is also the state of each system but Android
    const [phase, setPhase] = useState<'live' | 'open' | 'closing'>('live')
    const ofOpen = useRef({ children, user: contentUser() })
    const ofClosed = useRef(children)
    const isClosing = !isOpen && phase !== 'live'
    const isOpenAgain = isOpen && phase === 'closing'
    const beforeBlur = isClosing ? ofOpen.current.children : ofClosed.current

    useLayoutEffect(() => {
        if (isOpen) ofOpen.current = { children, user: contentUser() }
        else ofClosed.current = children
    })
    useLayoutEffect(() => {
        if (Platform.OS !== 'android') return
        if (isOpen) return setPhase('open')
        if (phase === 'live') return
        if (!staysUntilBlur(ofOpen.current.user)) return setPhase('live')
        setPhase('closing')
        return keepUntilBlur(() => setPhase('live'))
    }, [isOpen, phase])

    return isClosing || isOpenAgain ? beforeBlur : children
}
