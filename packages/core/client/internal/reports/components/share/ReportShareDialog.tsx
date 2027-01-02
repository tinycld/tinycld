import { GroupShareSection } from '@tinycld/core/client/components/groups/GroupShareSection'
import { useTouchInputStyle } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import { type PickItem, PickMenu } from '@tinycld/core/client/ui/pick-menu'
import { Switch } from '@tinycld/core/client/ui/switch'
import { Trash2 } from 'lucide-react-native'
import { type ReactNode, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { type ReportShares, useReportShares } from '../../hooks/use-report-shares'
import { SHARE_ROLES, type ShareRole } from '../../lib/access'
import { REPORT_TAP_TARGET } from '../../lib/tap-target'
import { useReportUIStore } from '../../stores/report-ui-store'
import { MessageBody } from '../MessageBody'
import { RemoveShareDialog } from './RemoveShareDialog'
import { UnpublishDialog } from './UnpublishDialog'

type DirectShare = ReportShares['direct'][number]
type Candidate = ReportShares['people']['candidates'][number]

function roleLabel(role: ShareRole): string {
    return SHARE_ROLES.find(r => r.value === role)?.label ?? role
}

function roleItems(current: ShareRole, onPick: (role: ShareRole) => void): PickItem[] {
    return SHARE_ROLES.map(r => ({
        id: r.value,
        label: r.label,
        isSelected: r.value === current,
        onSelect: () => onPick(r.value),
    }))
}

function UserName({ userId, className }: { userId: string; className: string }) {
    const { record } = useRecord(useUsers(), userId)
    return (
        <Text numberOfLines={1} className={className}>
            {record?.name ?? ''}
        </Text>
    )
}

function SearchRow({ share }: { share: ReportShares }) {
    const muted = useThemeColor('muted-foreground')
    const touchStyle = useTouchInputStyle()
    return (
        <View className="flex-row items-center gap-2 px-5 pb-3">
            <PlainInput
                value={share.search}
                onChangeText={share.setSearch}
                placeholder="Add people by name"
                placeholderTextColor={muted}
                accessibilityLabel="Add people by name"
                testID="report-share-search"
                className="flex-1 rounded-md border border-border px-3 py-2 text-sm text-foreground"
                style={touchStyle}
            />
            <PickMenu
                label={roleLabel(share.role)}
                purpose="Role for people you add"
                items={roleItems(share.role, share.setRole)}
                testID="report-share-role"
            />
        </View>
    )
}

function CandidateRow({ candidate, onPick }: { candidate: Candidate; onPick: () => void }) {
    return (
        <Pressable
            testID={`report-share-candidate-${candidate.id}`}
            accessibilityRole="button"
            onPress={onPick}
            className="justify-center rounded-md px-2"
            style={{ minHeight: REPORT_TAP_TARGET }}
        >
            <Text className="text-sm text-foreground">{candidate.name}</Text>
        </Pressable>
    )
}

function Candidates({ share }: { share: ReportShares }) {
    const { candidates, hasFailed, retry } = share.people
    const rows = candidates.map(candidate => (
        <CandidateRow
            key={candidate.id}
            candidate={candidate}
            onPick={() => share.add(candidate.id)}
        />
    ))
    return (
        <>
            <MessageBody
                isVisible={hasFailed}
                testID="report-share-people-error"
                message="The people did not load."
                action={{ label: 'Retry', testID: 'report-share-people-retry', onPress: retry }}
            />
            <CandidateList isVisible={rows.length > 0}>{rows}</CandidateList>
        </>
    )
}

function CandidateList({ isVisible, children }: { isVisible: boolean; children: ReactNode }) {
    if (!isVisible) return null
    return <View className="gap-1 pb-3">{children}</View>
}

function DirectRole({ share, row }: { share: ReportShares; row: DirectShare }) {
    if (!share.canChange(row.id)) {
        return <Text className="text-sm text-muted-foreground">{roleLabel(row.role)}</Text>
    }
    return (
        <PickMenu
            label={roleLabel(row.role)}
            purpose="Role"
            items={roleItems(row.role, next => share.changeRole(row.id, next))}
            testID={`report-share-row-role-${row.id}`}
        />
    )
}

interface RemoveShareProps {
    isVisible: boolean
    rowId: string
    name: string
    onPress: () => void
}

function RemoveShare({ isVisible, rowId, name, onPress }: RemoveShareProps) {
    const color = useThemeColor('muted-foreground')
    if (!isVisible) return null
    return (
        <Pressable
            testID={`report-share-row-remove-${rowId}`}
            accessibilityRole="button"
            accessibilityLabel={`Remove access of ${name}`}
            onPress={onPress}
            className="items-center justify-center"
            style={{ width: REPORT_TAP_TARGET, height: REPORT_TAP_TARGET }}
        >
            <Trash2 size={16} color={color} />
        </Pressable>
    )
}

function DirectRow({ share, row }: { share: ReportShares; row: DirectShare }) {
    const { record } = useRecord(useUsers(), row.user)
    const name = record?.name ?? 'this person'
    return (
        <View
            testID={`report-share-row-${row.id}`}
            className="flex-row items-center gap-2"
            style={{ minHeight: REPORT_TAP_TARGET }}
        >
            <UserName userId={row.user} className="min-w-0 flex-1 text-sm text-foreground" />
            <DirectRole share={share} row={row} />
            <RemoveShare
                isVisible={share.access.canShare}
                rowId={row.id}
                name={name}
                onPress={() => share.remove(row.id)}
            />
        </View>
    )
}

function People({ share }: { share: ReportShares }) {
    const rows = share.direct.map(row => <DirectRow key={row.id} share={share} row={row} />)
    return (
        <View className="gap-1">
            <Text className="text-xs font-semibold uppercase text-muted-foreground">
                People with access
            </Text>
            <View className="flex-row items-center gap-2" style={{ minHeight: REPORT_TAP_TARGET }}>
                <UserName userId={share.owner} className="min-w-0 flex-1 text-sm text-foreground" />
                <Text className="text-sm text-muted-foreground">Owner</Text>
            </View>
            {rows}
        </View>
    )
}

function PublishRow({ share }: { share: ReportShares }) {
    const [isAsking, setIsAsking] = useState(false)
    if (!share.access.canPublish) return null
    const onChange = (published: boolean) => {
        // An editor can remove their own share here, and then has the report only because it is published
        if (!published && share.access.losesOnUnpublish) setIsAsking(true)
        else share.setPublished(published)
    }
    const guests = share.guestsRead ? 'Guests with access to the app see it too.' : 'Guests do not.'
    const close = () => setIsAsking(false)
    const onConfirm = () => {
        close()
        share.setPublished(false)
    }
    return (
        <View className="flex-row items-center gap-3 border-t border-border pt-3">
            <View className="min-w-0 flex-1">
                <Text className="text-sm font-medium text-foreground">Publish to everyone</Text>
                <Text className="text-xs text-muted-foreground">
                    Every member sees it under Published. {guests}
                </Text>
            </View>
            <Switch
                value={share.published}
                onValueChange={onChange}
                accessibilityLabel="Publish to everyone"
                testID="report-share-publish"
            />
            <UnpublishDialog
                isVisible={isAsking}
                title={share.title}
                owner={share.owner}
                isSubmitting={false}
                onClose={close}
                onConfirm={onConfirm}
            />
        </View>
    )
}

function Sharing({ share }: { share: ReportShares }) {
    if (share.state !== 'ready') return null
    return (
        <>
            <Candidates share={share} />
            <People share={share} />
            <GroupShareSection
                grants={share.groups.grants}
                isReady={share.groups.isReady}
                isError={share.groups.isError}
                roles={SHARE_ROLES}
                canManage={share.access.canShare}
                canAdd={share.canAddGroup}
                canChangeRole={share.canChange}
                isPending={share.groups.isPending}
                onAdd={share.groups.onAdd}
                onRoleChange={share.groups.onRoleChange}
                onRemove={share.groups.onRemove}
            />
            <PublishRow share={share} />
            <RemoveShareDialog
                loss={share.removeLoss}
                onClose={share.cancelRemove}
                onConfirm={share.confirmRemove}
            />
            <Text testID="report-share-note" className="text-sm text-muted-foreground">
                Each person sees only the data they can access.
            </Text>
        </>
    )
}

function Search({ share }: { share: ReportShares }) {
    if (share.state !== 'ready' || !share.access.canShare) return null
    return <SearchRow share={share} />
}

function OpenShareDialog({ reportId, onClose }: { reportId: string; onClose: () => void }) {
    const share = useReportShares(reportId)
    const title = share.state === 'ready' ? `Share “${share.title}”` : 'Share'
    return (
        <Dialog isOpen onClose={onClose} title={title} size="lg" testID="report-share-dialog">
            <Search share={share} />
            <Dialog.Body contentClassName="px-5 gap-4">
                <MessageBody
                    isVisible={share.state === 'missing'}
                    testID="report-share-gone"
                    message="You no longer have access to this report"
                />
                <MessageBody
                    isVisible={share.state === 'error'}
                    testID="report-share-error"
                    message="Could not load the report"
                    action={{ label: 'Retry', testID: 'report-share-retry', onPress: share.retry }}
                />
                <Sharing share={share} />
            </Dialog.Body>
            <Dialog.Footer>
                <Dialog.ActionButton
                    label="Done"
                    onPress={onClose}
                    requiresServer={false}
                    testID="report-share-done"
                />
            </Dialog.Footer>
        </Dialog>
    )
}

// Mounted once for each screen; opened from the hub or a report through the store.
export function ReportShareDialog() {
    const reportId = useReportUIStore(s => s.shareReportId)
    const closeShare = useReportUIStore(s => s.closeShare)
    if (!reportId) return null
    return <OpenShareDialog reportId={reportId} onClose={closeShare} />
}
