import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { GroupDrawer } from '@tinycld/core/client/internal/components/settings/groups/GroupDrawer'
import { GroupFormDialog } from '@tinycld/core/client/internal/components/settings/groups/GroupFormDialog'
import { GroupList } from '@tinycld/core/client/internal/components/settings/groups/GroupList'
import { useGroups } from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { Plus } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { ScrollView, View, type ViewInstance } from 'react-native'

export function GroupsScreen() {
    return (
        <CoreSettingsScreen id="groups" title="Groups" help="core:groups">
            <ScrollView contentContainerClassName="p-4">
                <View className="w-full max-w-[640px] self-center">
                    <GroupManager />
                </View>
            </ScrollView>
        </CoreSettingsScreen>
    )
}

function GroupManager() {
    const { groups, isReady, isError } = useGroups()
    const { dialog, open, close } = useDialogs<'create' | 'group', string>('create')
    const touchTarget = useTouchTarget()
    const newButton = useRef<ViewInstance>(null)
    const openedRow = useRef<ViewInstance>(null)

    const isCreating = dialog.kind === 'create'
    const groupId = isCreating ? undefined : dialog.row
    // From the live rows: the drawer closes when another manager deletes the group
    const group = dialog.isOpen ? groups.find(({ id }) => id === groupId) : undefined
    const openGroup = (id: string) => open('group', id)

    return (
        <View className="gap-3">
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={newButton as unknown as Ref<never>}
                size="sm"
                className={`self-start ${touchTarget}`}
                onPress={() => open('create')}
            >
                <ButtonIcon as={Plus} />
                <ButtonText>New group</ButtonText>
            </Button>
            <GroupList
                groups={groups}
                isReady={isReady}
                isError={isError}
                onOpen={openGroup}
                openedRow={openedRow}
                openedId={groupId}
            />
            <GroupFormDialog
                key={dialog.id}
                title="New group"
                isOpen={dialog.isOpen && isCreating}
                onClose={close}
                onSaved={openGroup}
            />
            <GroupDrawer
                group={group}
                onClose={close}
                // The row is gone after a delete
                onRestoreFocus={() => (openedRow.current ?? newButton.current)?.focus()}
            />
        </View>
    )
}
