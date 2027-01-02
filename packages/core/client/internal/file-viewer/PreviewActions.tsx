import {
    type Breakpoint,
    useBreakpoint,
} from '@tinycld/core/client/components/workspace/use-breakpoint'
import type { FilePreviewSource, PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { ActionDialog } from '@tinycld/core/client/internal/file-viewer/ActionDialog'
import { PartBoundary } from '@tinycld/core/client/internal/file-viewer/PartBoundary'
import {
    type GivenAction,
    usePreviewsStore,
} from '@tinycld/core/client/internal/file-viewer/previews-store'
import { ToolbarButton } from '@tinycld/core/client/internal/file-viewer/ToolbarButton'
import { useActionDialog } from '@tinycld/core/client/internal/file-viewer/use-action-dialog'
import { Menu } from '@tinycld/core/client/ui/menu'
import { moveFocusIn } from '@tinycld/core/client/ui/overlay/focus'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { MoreHorizontal } from 'lucide-react-native'
import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Platform, type ViewInstance } from 'react-native'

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
    const actions = [...own, ...givenActions]
    const dialog = useActionDialog(
        file.fileId,
        actions.map(({ key }) => key)
    )
    const all = actions.map(({ key, action }) => ({
        key,
        icon: action.icon,
        label: action.label,
        isDisabled: action.isPending,
        run: () => {
            if (action.dialog === undefined) action.onPress(file, { close: onClose })
            else dialog.open({ key, label: action.label, dialog: action.dialog })
        },
    }))
    const shown = all.length > places ? all.slice(0, places - 1) : all
    const hasMenu = all.length > shown.length
    const { firstButton, noteFocus } = useFocusAfterMenu(hasMenu)
    // A disabled button takes no focus
    const firstEnabled = shown.find(({ isDisabled }) => !isDisabled)
    const buttons = shown.map(action => {
        const { key, run, ...button } = action
        const ref = action === firstEnabled ? firstButton : undefined
        return <ToolbarButton key={key} {...button} ref={ref} hasText onPress={run} />
    })
    const inMenu = all.slice(shown.length)
    const rows = inMenu.map(({ key, run, ...row }) => (
        <Menu.Item key={key} {...row} onSelect={run} />
    ))
    const marks = inMenu.map(({ key }) => <LeavesMenu key={key} onLeave={noteFocus} />)
    return (
        <>
            {hooks}
            {buttons}
            {/* Before the menu: React then calls `onLeave` while the row and the menu are still on the page */}
            {marks}
            <MoreActions isVisible={hasMenu}>{rows}</MoreActions>
            <ActionDialog
                opened={dialog.opened}
                file={file}
                onOpen={dialog.open}
                onClose={dialog.close}
            />
        </>
    )
}

interface NotedFocus {
    element: Element
    /** The menu or the sheet around it. */
    surface: HTMLElement | null
}

/**
 * An action can leave the menu, and with the last one the menu goes away. When the focus goes with it, another row gets it,
 * or the first button when there is no menu: with no focus in the dialog, the keyboard is on the page behind it. Only on the
 * web.
 */
function useFocusAfterMenu(hasMenu: boolean) {
    const firstButton = useRef<ViewInstance>(null)
    const noted = useRef<NotedFocus | null>(null)
    const noteFocus = useCallback(() => {
        if (Platform.OS !== 'web') return
        const element = document.activeElement
        if (element === null) return
        const surface = element.closest<HTMLElement>('[role="menu"], [role="dialog"]')
        noted.current = { element, surface }
    }, [])
    // In each commit, after `noteFocus` in the same one
    useLayoutEffect(() => {
        const focus = noted.current
        noted.current = null
        if (Platform.OS !== 'web' || focus === null || focus.element.isConnected) return
        // Another layer or a field took the focus in this commit
        const active = document.activeElement
        if (active !== null && active !== document.body) return
        if (!hasMenu) firstButton.current?.focus()
        else if (focus.surface?.isConnected) moveFocusIn(focus.surface)
    })
    return { firstButton, noteFocus }
}

/** Draws nothing. It is there while an action is in the menu, open or not, so it goes away only when the action leaves. */
function LeavesMenu({ onLeave }: { onLeave: () => void }) {
    useLayoutEffect(() => onLeave, [onLeave])
    return null
}

function MoreActions({ isVisible, children }: { isVisible: boolean; children: React.ReactNode }) {
    if (!isVisible) return null
    return (
        <Menu
            trigger={<ToolbarButton icon={MoreHorizontal} label="More actions" />}
            placement="bottom-end"
            // The name of the sheet on a phone
            title="More actions"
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
