import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { GroupDrawer } from '@tinycld/core/client/internal/components/settings/groups/GroupDrawer'
import { GroupFormDialog } from '@tinycld/core/client/internal/components/settings/groups/GroupFormDialog'
import { GroupList } from '@tinycld/core/client/internal/components/settings/groups/GroupList'
import { useGroups } from '@tinycld/core/client/internal/components/settings/groups/use-groups'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { Button, ButtonIcon, ButtonText } from '@tinycld/core/client/ui/button'
import { Plus } from 'lucide-react-native'
import { type Ref, useRef } from 'react'
import { View, type ViewInstance } from 'react-native'

export function GroupsScreen() {
    return (
        <CoreSettingsScreen id="groups" title="Groups" help="core:groups">
            <GroupManager />
        </CoreSettingsScreen>
    )
}

function GroupManager() {
    const { groups, isReady, isError, retry } = useGroups()
    // Two, so that the new group does not change the `key` of the form: the form must close, and not go away with its focus
    const form = useDialogs('create')
    const drawer = useDialogs<'group', string>('group')
    const touchTarget = useTouchTarget()
    const newButton = useRef<ViewInstance>(null)
    const openedRow = useRef<ViewInstance>(null)

    const groupId = drawer.dialog.row
    // From the live rows: the drawer closes when another manager deletes the group
    const group = drawer.dialog.isOpen ? groups.find(({ id }) => id === groupId) : undefined
    const openGroup = (id: string) => drawer.open('group', id)
    const focusOpener = () => {
        const target = openedRow.current ?? newButton.current
        if (target) moveFocus(target)
    }
    const openCreated = (id: string) => {
        form.close()
        openGroup(id)
    }

    return (
        <View className="gap-3">
            <Button
                // The type of the library says that the ref gets the props, and it gets the view
                ref={newButton as unknown as Ref<never>}
                size="sm"
                className={`self-start ${touchTarget}`}
                onPress={() => form.open('create')}
            >
                <ButtonIcon as={Plus} />
                <ButtonText>New group</ButtonText>
            </Button>
            <GroupList
                groups={groups}
                isReady={isReady}
                isError={isError}
                onRetry={retry}
                onOpen={openGroup}
                openedRow={openedRow}
                openedId={groupId}
            />
            <GroupFormDialog
                key={form.dialog.id}
                title="New group"
                isOpen={form.dialog.isOpen}
                onClose={form.close}
                onSaved={openCreated}
            />
            <GroupDrawer
                group={group}
                onClose={drawer.close}
                // The row is gone after a delete
                onRestoreFocus={focusOpener}
            />
        </View>
    )
}
