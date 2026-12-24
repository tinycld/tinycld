import { CoreSettingsScreen } from '@tinycld/core/client/internal/components/settings/CoreSettingsScreen'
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
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import {
    actionsOn,
    type Member,
    useMembers,
    useRefreshMemberStates,
} from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { NewInvite } from '@tinycld/core/client/lib/members/use-invite-member'
import { useSeatUsage } from '@tinycld/core/client/lib/quota/use-seat-usage'
import { useShortcutScope } from '@tinycld/core/client/lib/shortcuts'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ButtonShortcut, ShortcutButton } from '@tinycld/core/client/ui/shortcut-button'
import { UserRoundPlus } from 'lucide-react-native'
import { type Ref, useDeferredValue, useRef, useState } from 'react'
import { Text, View, type ViewInstance } from 'react-native'

export function MembersScreen() {
    return (
        <CoreSettingsScreen id="members" title="Members" help="core:organizations" isVirtualList>
            <MemberManager />
        </CoreSettingsScreen>
    )
}

const INVITE_SHORTCUT: ButtonShortcut = { keys: 'i', scope: 'list', group: 'Members' }

/** What a dialog is about: the id of a member, or the invite that the form just sent. */
type Opened = { memberId: string } | { invite: NewInvite }

function findMembers(members: Member[], search: string) {
    const text = search.trim().toLowerCase()
    if (text === '') return members
    return members.filter(({ name, email }) =>
        `${name}\n${email ?? ''}`.toLowerCase().includes(text)
    )
}

function MemberManager() {
    const { members, isReady, isError, hasStates, statesFailed, retry } = useMembers()
    const refreshStates = useRefreshMemberStates()
    const seats = useSeatUsage()
    const { dialog, open, close, dropRow } = useDialogs<'invite' | 'link' | 'member', Opened>(
        'invite'
    )
    const [search, setSearch] = useState('')
    const inviteButton = useRef<ViewInstance>(null)
    const found = findMembers(members, useDeferredValue(search))

    const row = dialog.row
    const invite = row && 'invite' in row ? row.invite : undefined
    const memberId = dialog.isOpen && row && 'memberId' in row ? row.memberId : undefined
    // From the live rows: the drawer closes when another manager removes the member
    const member = members.find(({ id }) => id === memberId)
    const isAlone = members.length === 1
    const openMember = ({ id }: Member) => {
        // The person can have accepted the invite or changed the second factor a moment ago
        void refreshStates()
        open('member', { memberId: id })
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
            <MemberList
                members={isError ? [] : found}
                onOpen={openMember}
                header={header}
                empty={<NoRows isError={isError} isReady={isReady} />}
                footer={<AloneHint isVisible={isReady && !isError && isAlone} />}
            />
            <InviteDialog
                key={`invite-${dialog.id}`}
                isOpen={dialog.isOpen && dialog.kind === 'invite'}
                onClose={close}
                isAtLimit={seats.isAtLimit}
                onInvited={made => open('link', { invite: made })}
            />
            <NewLinkDialog
                key={`link-${dialog.id}`}
                invite={invite}
                isOpen={dialog.isOpen && dialog.kind === 'link'}
                onClose={close}
                onGone={dropRow}
                // The form that opened it is gone
                onRestoreFocus={() => inviteButton.current?.focus()}
            />
            <MemberDrawer
                member={member}
                actions={member ? actionsOn(member, members) : null}
                hasFailed={statesFailed}
                onRetry={retry}
                onClose={close}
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

function NoRows({ isError, isReady }: { isError: boolean; isReady: boolean }) {
    if (isError) return <ListMessage text="The members did not load." />
    if (!isReady) return null
    return <ListMessage text="No member found" />
}

function AloneHint({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <ListMessage text="You are the only member. Invite a person to work together." />
}
