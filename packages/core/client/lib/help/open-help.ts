import { helpLinkTarget } from '@ferrobase/client/packages'
import { useHelpStore } from '@tinycld/core/client/internal/lib/help/store'
import { noteHelpOpener } from '@tinycld/core/client/internal/lib/layer-opener'
import type { HelpTopicId } from '@tinycld/core/client/lib/help/types'

/** A link in the open drawer keeps the control that opened it. From the closed one, an older control is not the opener. */
function forgetOpener(): void {
    if (!useHelpStore.getState().isOpen) noteHelpOpener(undefined)
}

/** Opens a topic in the help drawer. For an event handler, and for code outside a component. */
export function openHelp(id: HelpTopicId): void {
    forgetOpener()
    useHelpStore.getState().open(id)
}

const isTopicId = (id: string): id is HelpTopicId => id.includes(':')

/**
 * Opens the topic of a `help://<package>:<topic>` link in the help drawer. For each other link it does nothing and
 * returns false.
 */
export function openHelpLink(href: string): boolean {
    const id = helpLinkTarget(href)
    if (id === null || !isTopicId(id)) return false
    openHelp(id)
    return true
}

/** Opens the list of the topics of a package in the help drawer. A topic that opens from the list has a way back to it. */
export function openHelpPackage(name: string): void {
    forgetOpener()
    useHelpStore.getState().openPackage(name)
}

export function closeHelp(): void {
    useHelpStore.getState().close()
}
