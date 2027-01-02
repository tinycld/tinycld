import { errorToString } from '@tinycld/core/client/lib/errors'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import { Menu } from '@tinycld/core/client/ui/menu'
import { PromptDialog } from '@tinycld/core/client/ui/PromptDialog'
import { EllipsisVertical } from 'lucide-react-native'
import { type ReactNode, useState } from 'react'
import { type GestureResponderEvent, Pressable } from 'react-native'
import { type HubActions, useRenameReport } from '../../hooks/use-hub-actions'
import type { HubRow } from '../../hooks/use-reports-hub'
import { MAX_TITLE } from '../../lib/hub-rows'
import { REPORT_TAP_TARGET } from '../../lib/tap-target'
import { useReportUIStore } from '../../stores/report-ui-store'
import { UnpublishDialog } from '../share/UnpublishDialog'

function swallow(event: GestureResponderEvent) {
    event.stopPropagation()
}

// The menu's content is portaled, but React still bubbles its presses to the row's
// Pressable, which would open the report behind the action just chosen.
function PressBoundary({ children }: { children: ReactNode }) {
    return (
        <Pressable accessible={false} focusable={false} onPress={swallow}>
            {children}
        </Pressable>
    )
}

interface MenuItemSpec {
    id: string
    label: string
    isVisible: boolean
    /** A write: held while another write is pending, so a second press adds no copy. */
    isWrite?: boolean
    isDestructive?: boolean
    onSelect: () => void
}

interface HubRowMenuProps {
    row: HubRow
    actions: HubActions
    onOpen: () => void
}

// Each action shows only when the reader may take it; a shipped report offers Unpublish instead of Delete.
export function HubRowMenu({ row, actions, onOpen }: HubRowMenuProps) {
    const color = useThemeColor('muted-foreground')
    const openShare = useReportUIStore(s => s.openShare)
    // A modal toggle: local UI state
    const [dialog, setDialog] = useState<'rename' | 'unpublish' | 'delete' | null>(null)
    const { report, access } = row
    const close = () => setDialog(null)
    const unpublish = () => {
        close()
        actions.setPublished(report.id, false)
    }
    const specs: MenuItemSpec[] = [
        { id: 'open', label: 'Open', isVisible: true, onSelect: onOpen },
        {
            id: 'rename',
            label: 'Rename',
            isVisible: access.canEdit,
            onSelect: () => setDialog('rename'),
        },
        {
            id: 'duplicate',
            label: 'Duplicate',
            // The server refuses a copy of a report that cannot run
            isVisible: access.canCopy && !report.isBroken,
            isWrite: true,
            onSelect: () => actions.duplicate(report.id),
        },
        {
            id: 'share',
            label: 'Share',
            isVisible: access.canShare,
            onSelect: () => openShare(report.id),
        },
        {
            id: 'publish',
            label: 'Publish to everyone',
            isVisible: access.canPublish && !report.published,
            isWrite: true,
            onSelect: () => actions.setPublished(report.id, true),
        },
        {
            id: 'unpublish',
            label: 'Unpublish',
            isVisible: access.canPublish && report.published,
            isWrite: true,
            onSelect: access.losesOnUnpublish ? () => setDialog('unpublish') : unpublish,
        },
        {
            id: 'delete',
            label: 'Delete',
            isVisible: access.canDelete,
            isWrite: true,
            isDestructive: true,
            onSelect: () => setDialog('delete'),
        },
    ]
    const items = specs
        .filter(spec => spec.isVisible)
        .map(spec => (
            <Menu.Item
                key={spec.id}
                testID={`reports-hub-action-${spec.id}`}
                label={spec.label}
                isDestructive={spec.isDestructive}
                isDisabled={spec.isWrite === true && actions.isPending}
                onSelect={spec.onSelect}
            />
        ))
    const trigger = (
        <Pressable
            testID={`reports-hub-row-menu-${report.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Actions for ${report.title}`}
            onPress={swallow}
            className="items-center justify-center"
            style={{ width: REPORT_TAP_TARGET, minHeight: REPORT_TAP_TARGET }}
        >
            <EllipsisVertical size={18} color={color} />
        </Pressable>
    )
    const onConfirmDelete = () => {
        close()
        actions.remove(report.id)
    }
    return (
        <PressBoundary>
            <Menu
                title={report.title}
                placement="bottom-end"
                sheetSide="bottom"
                trigger={trigger}
                testID="reports-hub-row-actions"
            >
                {items}
            </Menu>
            <RenameDialog isVisible={dialog === 'rename'} row={row} onClose={close} />
            <UnpublishDialog
                isVisible={dialog === 'unpublish'}
                title={report.title}
                owner={report.owner}
                isSubmitting={actions.isPending}
                onClose={close}
                onConfirm={unpublish}
            />
            <ConfirmDialog
                isOpen={dialog === 'delete'}
                onClose={close}
                onConfirm={onConfirmDelete}
                title={`Delete “${report.title}”?`}
                message="Everyone it is shared with loses it. This cannot be undone."
                confirmLabel="Delete"
                confirmTestID="reports-hub-delete-confirm"
                isSubmitting={actions.isPending}
                isDestructive
            />
        </PressBoundary>
    )
}

interface RenameDialogProps {
    isVisible: boolean
    row: HubRow
    onClose: () => void
}

function RenameDialog({ isVisible, ...props }: RenameDialogProps) {
    if (!isVisible) return null
    return <OpenRenameDialog {...props} />
}

function OpenRenameDialog({ row, onClose }: Omit<RenameDialogProps, 'isVisible'>) {
    const rename = useRenameReport()
    const onSubmit = (title: string) =>
        rename.mutate({ id: row.report.id, title }, { onSuccess: onClose })
    return (
        <PromptDialog
            isOpen
            onClose={onClose}
            onSubmit={onSubmit}
            title="Rename report"
            defaultValue={row.report.title}
            maxLength={MAX_TITLE}
            required
            isSubmitting={rename.isPending}
            errorMessage={rename.error ? errorToString(rename.error) : null}
            confirmTestID="reports-hub-rename-confirm"
        />
    )
}
