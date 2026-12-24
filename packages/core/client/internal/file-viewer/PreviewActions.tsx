import {
    type Breakpoint,
    useBreakpoint,
} from '@tinycld/core/client/components/workspace/useBreakpoint'
import type { FilePreviewSource, PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import {
    type GivenAction,
    usePreviewsStore,
} from '@tinycld/core/client/internal/file-viewer/previews-store'
import { ToolbarButton } from '@tinycld/core/client/internal/file-viewer/ToolbarButton'
import { Menu } from '@tinycld/core/client/ui/menu'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { MoreHorizontal } from 'lucide-react-native'
import { memo, useCallback, useLayoutEffect, useState } from 'react'

/** How many buttons fit beside the name of the file, the arrows, the download and the close. The menu counts as one. */
const PLACES: Record<Breakpoint, number> = { mobile: 2, tablet: 3, desktop: 4 }

interface PreviewActionsProps {
    source: FilePreviewSource
    onClose: () => void
    /** The actions of the place that shows the preview. They come first. */
    ownActions?: PreviewAction[]
}

/** The buttons of the actions for `source`. The ones that do not fit are in a menu. */
export function PreviewActions({ source, onClose, ownActions = [] }: PreviewActionsProps) {
    const { givenActions, hooks } = useGivenActions(source)
    const places = PLACES[useBreakpoint()]
    const file = fileOf(source)
    const own = ownActions
        .filter(action => isFor(action, file))
        .map(action => ({ key: `own ${action.id}`, action }))
    const all = [...own, ...givenActions].map(({ key, action }) => ({
        key,
        icon: action.icon,
        label: action.label,
        isDisabled: action.isPending,
        run: () => action.onPress(file, { close: onClose }),
    }))
    const shown = all.length > places ? all.slice(0, places - 1) : all
    const buttons = shown.map(({ key, run, ...button }) => (
        <ToolbarButton key={key} {...button} hasText onPress={run} />
    ))
    const rows = all
        .slice(shown.length)
        .map(({ key, run, ...row }) => <Menu.Item key={key} {...row} onSelect={run} />)
    return (
        <>
            {hooks}
            {buttons}
            <MoreActions isVisible={rows.length > 0}>{rows}</MoreActions>
        </>
    )
}

function MoreActions({ isVisible, children }: { isVisible: boolean; children: React.ReactNode }) {
    if (!isVisible) return null
    return (
        <Menu
            trigger={<ToolbarButton icon={MoreHorizontal} label="More actions" />}
            placement="bottom-end"
            // The sheet of a phone draws below this dialog, which has the full screen there
            presentation="popover"
        >
            {children}
        </Menu>
    )
}

/** An action compares the type with its own list, as the lookup of a viewer does. */
const fileOf = (source: FilePreviewSource): FilePreviewSource => ({
    ...source,
    mimeType: plainMimeType(source.mimeType),
})

const isFor = (action: PreviewAction, file: FilePreviewSource): boolean =>
    action.isApplicable?.(file) !== false

type OnAction = (id: string, action: PreviewAction | null) => void

/**
 * The actions that the packages give, when their entries are there. Each one is a hook, and a button can move between the
 * toolbar and the menu, which mounts only when it opens. So `hooks`, which draws nothing, calls each hook in one place.
 */
function useGivenActions(source: FilePreviewSource) {
    const { isReady, actions } = usePreviewsStore()
    const [results, setResults] = useState<ReadonlyMap<string, PreviewAction>>(new Map())
    const onAction = useCallback<OnAction>((id, action) => {
        setResults(before => {
            const after = new Map(before)
            if (action === null) after.delete(id)
            else after.set(id, action)
            return after
        })
    }, [])
    const hooks = (isReady ? actions : []).map(({ id, useAction }) => (
        <PartBoundary key={id} part={id} fallback={null}>
            <ActionHook id={id} useAction={useAction} source={source} onAction={onAction} />
        </PartBoundary>
    ))
    // The order of the packages, and not the one in which the hooks answered
    const givenActions = actions.flatMap(({ id }) => {
        const action = results.get(id)
        return action === undefined ? [] : [{ key: id, action }]
    })
    return { givenActions, hooks }
}

interface ActionHookProps extends GivenAction {
    source: FilePreviewSource
    onAction: OnAction
}

/**
 * A component for each action, because the action is a hook and the list can grow. `memo` is necessary: `onAction` renders
 * the parent, and with no `memo` that would call the hook and `onAction` again, with no end.
 */
const ActionHook = memo(function ActionHook({
    id,
    useAction: useNewest,
    source,
    onAction,
}: ActionHookProps) {
    // Kept for this mount: another function would call other hooks
    const [useAction] = useState(() => useNewest)
    const action = useAction()
    // Here and not in the parent: when the code of a package throws, only its own action goes away
    const shown = isFor(action, fileOf(source)) ? action : null
    // Before the paint, so no frame shows the state of the render before
    useLayoutEffect(() => onAction(id, shown), [id, shown, onAction])
    useLayoutEffect(() => () => onAction(id, null), [id, onAction])
    return null
})
