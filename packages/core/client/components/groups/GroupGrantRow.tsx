import { RowAction } from '@tinycld/core/client/internal/components/RowAction'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { GroupGrant, GroupRoleOption } from '@tinycld/core/client/lib/groups/types'
import { memberLabel, useGroupSummary } from '@tinycld/core/client/lib/groups/use-group-summary'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Menu } from '@tinycld/core/client/ui/menu'
import { ChevronDown, UsersRound, X } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

interface GroupGrantRowProps<Role extends string> {
    grant: GroupGrant<Role>
    roles: readonly GroupRoleOption<Role>[]
    canManage: boolean
    /** False shows the role as text to a user who can manage the grant and not change its role. */
    canChangeRole?: boolean
    onRoleChange: (grantId: string, role: Role) => void
    onRemove: (grantId: string) => void
}

/** A group with its role, in the share dialog of a package. */
export function GroupGrantRow<Role extends string>(props: GroupGrantRowProps<Role>) {
    const { grant, roles, canManage, onRoleChange, onRemove } = props
    const { canChangeRole = canManage } = props
    const { name, memberCount, isReady, isError } = useGroupSummary(grant.groupId)
    const iconColor = useThemeColor('muted-foreground')
    // A guest can read a grant, but no group
    const isKnown = name !== '' && !isError
    const isLoading = !isReady && !isError
    const unknownTitle = isLoading ? '' : 'A group'
    const title = isKnown ? name : unknownTitle
    const nameInButtons = isKnown ? name : 'this group'
    const detail = isKnown ? memberLabel(memberCount) : ''
    return (
        <View
            testID={`group-grant-row-${grant.groupId}`}
            className="min-h-14 flex-row items-center gap-3 px-3 py-1.5"
        >
            <UsersRound size={20} color={iconColor} />
            <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground" numberOfLines={1}>
                    {title}
                </Text>
                <Text className="text-sm text-muted-foreground" numberOfLines={1}>
                    {detail}
                </Text>
            </View>
            <RoleControl
                name={nameInButtons}
                roles={roles}
                current={grant.role}
                canManage={canChangeRole}
                onSelect={role => onRoleChange(grant.grantId, role)}
            />
            <RemoveButton
                isVisible={canManage}
                name={nameInButtons}
                onPress={() => onRemove(grant.grantId)}
            />
        </View>
    )
}

interface RoleControlProps<Role extends string> {
    name: string
    roles: readonly GroupRoleOption<Role>[]
    current: Role
    canManage: boolean
    onSelect: (role: Role) => void
}

function RoleControl<Role extends string>(props: RoleControlProps<Role>) {
    const { name, roles, current, canManage, onSelect } = props
    const mutedColor = useThemeColor('muted-foreground')
    const minHeight = useTouchTarget() || 'min-h-8'
    const currentLabel = roles.find(({ value }) => value === current)?.label ?? current
    if (!canManage) return <Text className="text-sm text-muted-foreground">{currentLabel}</Text>
    const items = roles.map(({ value, label }) => (
        <Menu.Item
            key={value}
            label={label}
            isSelected={value === current}
            onSelect={() => onSelect(value)}
        />
    ))
    const trigger = (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Role of ${name}: ${currentLabel}`}
            className={`${minHeight} flex-row items-center gap-1 rounded-md border border-border bg-background px-2.5 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
        >
            <Text className="text-sm text-foreground">{currentLabel}</Text>
            <ChevronDown size={14} color={mutedColor} />
        </Pressable>
    )
    return (
        <Menu trigger={trigger} placement="bottom-end" title="Role">
            {items}
        </Menu>
    )
}

interface RemoveButtonProps {
    isVisible: boolean
    name: string
    onPress: () => void
}

function RemoveButton({ isVisible, name, onPress }: RemoveButtonProps) {
    if (!isVisible) return null
    return <RowAction label={`Remove ${name}`} icon={X} onPress={onPress} />
}
