import { GroupGrantRow } from '@tinycld/core/client/components/groups/GroupGrantRow'
import { GroupPicker } from '@tinycld/core/client/components/groups/GroupPicker'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { GroupGrant, GroupRoleOption } from '@tinycld/core/client/lib/groups/types'
import { ButtonIcon, ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { UsersRound } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'

interface GroupShareSectionProps<Role extends string> {
    grants: GroupGrant<Role>[]
    isReady: boolean
    /** The load failed. Who has access is not known then, so the section offers no new grant. */
    isError: boolean
    /** Must have at least one. The picker starts with the last one. */
    roles: readonly GroupRoleOption<Role>[]
    canManage: boolean
    /** Whether the user can add a group. Without it, `canManage` says it. */
    canAdd?: boolean
    /** Whether the user can change the role of one grant that they manage. Without it, of each. */
    canChangeRole?: (grantId: string) => boolean
    isPending: boolean
    onAdd: (groupId: string, role: Role) => void
    onRoleChange: (grantId: string, role: Role) => void
    onRemove: (grantId: string) => void
}

/** The groups in the share dialog of a package. Give it the result of `useGroupGrants`, the roles and `canManage`. */
export function GroupShareSection<Role extends string>(props: GroupShareSectionProps<Role>) {
    const { grants, isReady, isError, roles, canManage, isPending, onAdd, ...rowActions } = props
    const { canAdd = canManage, ...listActions } = rowActions
    const [isPicking, setIsPicking] = useState(false)
    const isEmpty = isReady && !isError && grants.length === 0
    if (!canManage && isEmpty) return null
    const sharedGroupIds = new Set(grants.map(({ groupId }) => groupId))
    return (
        <View testID="group-share-section" className="mt-4 gap-2">
            <View className="flex-row items-center justify-between">
                <Text className="text-sm font-semibold text-foreground">Groups</Text>
                <AddGroupButton
                    isVisible={canAdd && !isError}
                    isDisabled={isPending}
                    onPress={() => setIsPicking(true)}
                />
            </View>
            <Note
                isVisible={isEmpty}
                text="No groups yet. Each member of a group that you add gets its role."
            />
            <Note isVisible={isError} text="The groups did not load." />
            <GrantList grants={grants} roles={roles} canManage={canManage} {...listActions} />
            <GroupPicker
                isVisible={isPicking && !isError}
                excludeIds={sharedGroupIds}
                roles={roles}
                onPick={onAdd}
                onClose={() => setIsPicking(false)}
            />
        </View>
    )
}

interface AddGroupButtonProps {
    isVisible: boolean
    isDisabled: boolean
    onPress: () => void
}

function AddGroupButton({ isVisible, isDisabled, onPress }: AddGroupButtonProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <ServerActionButton
            size="sm"
            variant="outline"
            className={touchTarget}
            onPress={onPress}
            isDisabled={isDisabled}
        >
            <ButtonIcon as={UsersRound} />
            <ButtonText>Add group</ButtonText>
        </ServerActionButton>
    )
}

function Note({ isVisible, text }: { isVisible: boolean; text: string }) {
    if (!isVisible) return null
    return <Text className="text-sm text-muted-foreground">{text}</Text>
}

type GrantListProps<Role extends string> = Pick<
    GroupShareSectionProps<Role>,
    'grants' | 'roles' | 'canManage' | 'canChangeRole' | 'onRoleChange' | 'onRemove'
>

function GrantList<Role extends string>({ grants, canChangeRole, ...row }: GrantListProps<Role>) {
    if (grants.length === 0) return null
    const rows = grants.map((grant, index) => (
        <View key={grant.grantId} className={index > 0 ? 'border-t border-border' : ''}>
            <GroupGrantRow grant={grant} {...row} canChangeRole={canChangeRole?.(grant.grantId)} />
        </View>
    ))
    return <View className="overflow-hidden rounded-xl border border-border">{rows}</View>
}
