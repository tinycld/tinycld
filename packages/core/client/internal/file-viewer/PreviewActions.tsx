import type { FilePreviewSource, PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import {
    type GivenAction,
    usePreviewsStore,
} from '@tinycld/core/client/internal/file-viewer/previews-store'
import { ToolbarButton } from '@tinycld/core/client/internal/file-viewer/ToolbarButton'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { useState } from 'react'

interface ActionTarget {
    source: FilePreviewSource
    onClose: () => void
}

/** The buttons that the packages give for `source`, when their entries are there. */
export function PreviewActions(target: ActionTarget) {
    const { isReady, actions } = usePreviewsStore()
    if (!isReady) return null
    return actions.map(({ id, useAction }) => (
        <PartBoundary key={id} part={id} fallback={null}>
            <ActionOfPackage useAction={useAction} {...target} />
        </PartBoundary>
    ))
}

/** A component for each action, because the action is a hook and the list can grow. */
function ActionOfPackage({
    useAction: useNewest,
    ...target
}: ActionTarget & Pick<GivenAction, 'useAction'>) {
    // Kept for this mount: another function would call other hooks
    const [useAction] = useState(() => useNewest)
    return <ActionButton action={useAction()} {...target} />
}

export function ActionButton({
    action,
    source,
    onClose,
}: ActionTarget & { action: PreviewAction }) {
    // An action compares the type with its own list, as the lookup of a viewer does
    const file = { ...source, mimeType: plainMimeType(source.mimeType) }
    if (action.isApplicable?.(file) === false) return null
    return (
        <ToolbarButton
            icon={action.icon}
            label={action.label}
            hasText
            isDisabled={action.isPending}
            onPress={() => action.onPress(file, { close: onClose })}
        />
    )
}
