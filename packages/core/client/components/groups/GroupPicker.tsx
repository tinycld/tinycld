import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { useLiveQuery } from '@tanstack/react-db'
import { SearchField } from '@tinycld/core/client/internal/components/settings/list-parts'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { pressedA11y } from '@tinycld/core/client/lib/a11y-state'
import type { GroupRoleOption } from '@tinycld/core/client/lib/groups/types'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { UsersRound } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

interface GroupPickerProps<Role extends string> {
    isVisible: boolean
    /** The groups that have access already. */
    excludeIds: ReadonlySet<string>
    /** Must have at least one. The picker starts with the last one. */
    roles: readonly GroupRoleOption<Role>[]
    onPick: (groupId: string, role: Role) => void
    onClose: () => void
}

/** A dialog that picks a group and its role. */
export function GroupPicker<Role extends string>({ isVisible, ...props }: GroupPickerProps<Role>) {
    if (!isVisible) return null
    return <OpenPicker {...props} />
}

type OpenPickerProps<Role extends string> = Omit<GroupPickerProps<Role>, 'isVisible'>

function OpenPicker<Role extends string>(props: OpenPickerProps<Role>) {
    const { excludeIds, roles, onPick, onClose } = props
    const [query, setQuery] = useState('')
    const [role, setRole] = useState<Role | undefined>(roles.at(-1)?.value)
    const pick = (groupId: string) => {
        if (role !== undefined) onPick(groupId, role)
        onClose()
    }
    return (
        <Dialog isOpen onClose={onClose} title="Add a group" size="md">
            <View className="px-5 pb-2">
                <SearchField label="Search groups" value={query} onChange={setQuery} autoFocus />
            </View>
            {/* The roles scroll too: above the keyboard of a phone on its side, they would leave no room for the groups */}
            <Dialog.Body contentClassName="pb-3">
                <View className="px-5 pt-1 pb-2">
                    <RolePicker roles={roles} selected={role} onChange={setRole} />
                </View>
                <Results query={query} excludeIds={excludeIds} onPick={pick} />
            </Dialog.Body>
        </Dialog>
    )
}

interface RolePickerProps<Role extends string> {
    roles: readonly GroupRoleOption<Role>[]
    selected: Role | undefined
    onChange: (role: Role) => void
}

function RolePicker<Role extends string>({ roles, selected, onChange }: RolePickerProps<Role>) {
    const minHeight = useTouchTarget() || 'min-h-8'
    const options = roles.map(({ value, label }) => {
        const [box, text] =
            value === selected
                ? ['border-primary bg-primary', 'text-primary-foreground']
                : ['border-border bg-background', 'text-foreground']
        return (
            <Pressable
                key={value}
                testID={`group-picker-role-${value}`}
                accessibilityRole="button"
                {...pressedA11y(value === selected)}
                onPress={() => onChange(value)}
                className={`${minHeight} justify-center rounded-md border px-3 web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring ${box}`}
            >
                <Text className={`text-sm ${text}`}>{label}</Text>
            </Pressable>
        )
    })
    return <View className="flex-row flex-wrap gap-2">{options}</View>
}

interface ResultsProps {
    query: string
    excludeIds: ReadonlySet<string>
    onPick: (groupId: string) => void
}

function Results({ query, excludeIds, onPick }: ResultsProps) {
    const groups = useFerrobaseCollection({ collection: ferrobaseSchema.user_groups })
    const { data, isReady, isLoadingError, isCrashed } = useLiveQuery({
        queryKey: ['groups-by-name'],
        query: q => q.from({ group: groups }).orderBy(({ group }) => group.name),
    })
    if (isLoadingError || isCrashed) return <Note text="The groups did not load." />
    if (!isReady) return null
    const free = data.filter(({ id }) => !excludeIds.has(id))
    if (free.length === 0) return <Note text="There is no other group" />
    const text = query.trim().toLowerCase()
    const found = free.filter(({ name }) => name.toLowerCase().includes(text))
    if (found.length === 0) return <Note text="No group found" />
    return found.map(({ id, name, description }) => (
        <GroupRow key={id} id={id} name={name} description={description} onAdd={() => onPick(id)} />
    ))
}

const Note = ({ text }: { text: string }) => (
    <Text className="px-5 py-6 text-sm text-muted-foreground">{text}</Text>
)

interface GroupRowProps {
    id: string
    name: string
    description: string | null
    onAdd: () => void
}

function GroupRow({ id, name, description, onAdd }: GroupRowProps) {
    const iconColor = useThemeColor('muted-foreground')
    const touchTarget = useTouchTarget()
    return (
        <View
            testID={`group-picker-row-${id}`}
            className="min-h-14 flex-row items-center gap-3 px-5 py-1.5"
        >
            <UsersRound size={20} color={iconColor} />
            <View className="min-w-0 flex-1">
                <Text className="text-base text-foreground" numberOfLines={1}>
                    {name}
                </Text>
                <Description text={description} />
            </View>
            <ServerActionButton
                size="sm"
                variant="outline"
                className={touchTarget}
                accessibilityLabel={`Add ${name}`}
                onPress={onAdd}
            >
                <ButtonText>Add</ButtonText>
            </ServerActionButton>
        </View>
    )
}

function Description({ text }: { text: string | null }) {
    if (!text) return null
    return (
        <Text className="text-sm text-muted-foreground" numberOfLines={1}>
            {text}
        </Text>
    )
}
