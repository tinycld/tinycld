import { useEffect } from 'react'
import { useEditorSingleton } from './editor-singleton'

/**
 * Loads the editor of the app before someone edits. The layout of a section with editors calls it, so that the first
 * press does not wait. The editor stays when the section goes away.
 */
export function useEditorNeeded(): void {
    const declareNeed = useEditorSingleton()?.declareNeed
    useEffect(() => {
        declareNeed?.()
    }, [declareNeed])
}
