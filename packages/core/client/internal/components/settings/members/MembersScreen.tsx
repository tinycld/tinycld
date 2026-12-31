import { AboveKeyboard } from '@tinycld/core/client/internal/components/AboveKeyboard'
import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    ListMessage,
    SearchField,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import {
    InviteDialog,
    NewLinkDialog,
} from '@tinycld/core/client/internal/components/settings/members/InviteDialog'
import { LimitReachedNotice } from '@tinycld/core/client/internal/components/settings/members/LimitReachedNotice'
import { MemberDrawer } from '@tinycld/core/client/internal/components/settings/members/MemberDrawer'
import { MemberList } from '@tinycld/core/client/internal/components/settings/members/MemberList'
import { useSecretDialogs } from '@tinycld/core/client/internal/components/settings/use-secret-dialogs'
import {
    actionsOn,
    type Member,
    useMembers,
    useRefreshMemberStates,
} from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { NewInvite } from '@tinycld/core/client/lib/members/use-invite-member'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useSeatUsage } from '@tinycld/core/client/lib/quota/use-seat-usage'
import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { UserRoundPlus } from 'lucide-react-native'
import { type Ref, useDeferredValue, useRef, useState } from 'react'
import { Platform, Text, View, type ViewInstance } from 'react-native'

export function MembersScreen() {
    return (
        <CoreSettingsScreen id="members" title="Members" help="core:organizations" isVirtualList>
            <MemberManager />
        </CoreSettingsScreen>
    )
}

const INVITE_SHORTCUT: ButtonShortcut = { keys: 'i', scope: 'list', group: 'Members' }

function findMembers(members: Member[], search: string) {
    const text = search.trim().toLowerCase()
    if (text === '') return members
    return members.filter(({ name, email }) =>
        `${name}\n${email ?? ''}`.toLowerCase().includes(text)
    )
}

function MemberManager() {
    const {
        members: liveMembers,
        isReady,
        isError,
        hasStates,
        statesFailed,
        retry,
        retryRows,
    } = useMembers()
    // The answer of the server can come before the live row goes
    const [removedId, setRemovedId] = useState<string>()
    const members = liveMembers.filter(({ id }) => id !== removedId)
    const refreshStates = useRefreshMemberStates()
    const seats = useSeatUsage()
    const { dialog, open, close, secret, openSecret, dropSecret } = useSecretDialogs<
        'invite' | 'link' | 'member',
        string,
        NewInvite
    >('invite')
    const [search, setSearch] = useState('')
    const inviteButton = useRef<ViewInstance>(null)
    const list = useRef<ViewInstance>(null)
    const focusInvite = () => {
        if (inviteButton.current) moveFocus(inviteButton.current)
    }
    // Android gives no cursor to a box with no name, and a box with a name hides its texts. So on native the list has
    // no name, and the button above its rows takes the place of the list
    const isWeb = Platform.OS === 'web'
    const focusList = () => {
        if (!isWeb) focusInvite()
        else if (list.current) moveFocus(list.current)
    }
    // Native only: web gives the focus back to the element that opened the drawer
    const openedRow = useRef<ViewInstance>(null)
    const openedId = dialog.kind === 'member' ? dialog.row : undefined
    const focusOpener = () => {
        if (openedRow.current) moveFocus(openedRow.current)
        else focusList()
    }
    const found = findMembers(members, useDeferredValue(search))

    const memberId = dialog.isOpen && dialog.kind === 'member' ? dialog.row : undefined
    // From the live rows: the drawer closes when another manager removes the member
    const member = members.find(({ id }) => id === memberId)
    const isMemberGone = memberId !== undefined && member === undefined
    const isAlone = members.length === 1
    const openMember = ({ id }: Member) => {
        // The person can have accepted the invite or changed the second factor a moment ago
        void refreshStates()
        open('member', id)
    }

    const header = (
        <View className="gap-3 pb-3">
            <InviteButton ref={inviteButton} onPress={() => open('invite')} />
            <LimitReachedNotice seats={seats} />
            <StatesFailure
                isVisible={statesFailed && !isError}
                hasStates={hasStates}
                onRetry={retry}
            />
            <SearchField
                label="Search members"
                placeholder="Search by name or email"
                value={search}
                onChange={setSearch}
            />
        </View>
    )
    return (
        <View className="flex-1">
            <View
                ref={list}
                tabIndex={-1}
                testID="members-list"
                role="region"
                accessibilityLabel={isWeb ? 'Members' : undefined}
                className="flex-1 web:outline-none"
            >
                <AboveKeyboard>
                    <MemberList
                        members={isError ? [] : found}
                        onOpen={openMember}
                        openedRow={openedRow}
                        openedId={openedId}
                        header={header}
                        empty={<NoRows isError={isError} isReady={isReady} onRetry={retryRows} />}
                        footer={<AloneHint isVisible={isReady && !isError && isAlone} />}
                    />
                </AboveKeyboard>
            </View>
            <InviteDialog
                key={`invite-${dialog.id}`}
                isOpen={dialog.isOpen && dialog.kind === 'invite'}
                onClose={close}
                isAtLimit={seats.isAtLimit}
                onInvited={made => openSecret('link', made)}
            />
            <NewLinkDialog
                key={`link-${dialog.id}`}
                invite={secret ?? undefined}
                isOpen={dialog.isOpen && dialog.kind === 'link'}
                onClose={close}
                onGone={dropSecret}
                // The form that opened it is gone
                onRestoreFocus={focusInvite}
            />
            <MemberDrawer
                member={member}
                actions={member ? actionsOn(member, members) : null}
                hasFailed={statesFailed}
                onRetry={retry}
                onClose={close}
                onRemoved={setRemovedId}
                isMemberGone={isMemberGone}
                focusList={focusList}
                focusOpener={focusOpener}
            />
        </View>
    )
}

function InviteButton({ ref, onPress }: { ref: Ref<ViewInstance>; onPress: () => void }) {
    const touchTarget = useTouchTarget()
    const scopeOwner = useShortcutScope('list')
    return (
        <View className="self-start">
            <ShortcutButton
                ref={ref}
                label="Invite"
                testID="members-invite"
                icon={UserRoundPlus}
                size="sm"
                className={touchTarget}
                shortcut={INVITE_SHORTCUT}
                scopeOwner={scopeOwner}
                onPress={onPress}
            />
        </View>
    )
}

interface StatesFailureProps {
    isVisible: boolean
    /** The list has the states of an earlier read. */
    hasStates: boolean
    onRetry: () => void
}

function StatesFailure({ isVisible, hasStates, onRetry }: StatesFailureProps) {
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    const text = hasStates
        ? 'The open invites in the list can be out of date, because the last update did not load.'
        : 'The list does not show who has an open invite, because that did not load.'
    return (
        <View testID="member-states-failure" className="flex-row items-center gap-3">
            <Text accessibilityRole="alert" className="min-w-0 flex-1 text-sm text-foreground">
                {text}
            </Text>
            <Button variant="outline" size="sm" className={touchTarget} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}

interface NoRowsProps {
    isError: boolean
    isReady: boolean
    onRetry: () => void
}

function NoRows({ isError, isReady, onRetry }: NoRowsProps) {
    if (isError) {
        return (
            <LoadFailure
                testID="members-failure"
                text="The members did not load."
                isVisible
                onRetry={onRetry}
            />
        )
    }
    if (!isReady) return null
    return <ListMessage text="No member found" />
}

function AloneHint({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <ListMessage text="You are the only member. Invite a person to work together." />
}
