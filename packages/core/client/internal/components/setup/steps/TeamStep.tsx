import { Avatar } from '@tinycld/core/client/components/Avatar'
import { InviteForm } from '@tinycld/core/client/components/members/InviteForm'
import { InviteLinkPanel } from '@tinycld/core/client/components/members/InviteLinkPanel'
import { SlotEntries } from '@tinycld/core/client/components/SlotEntries'
import { SetupContinueButton } from '@tinycld/core/client/components/setup/wizard/SetupContinueButton'
import { StepHeading } from '@tinycld/core/client/components/setup/wizard/StepHeading'
import { LoadingOrFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import { roleLabel } from '@tinycld/core/client/internal/components/settings/members/MemberBadges'
import {
    compareNames,
    type MemberRow,
    memberName,
    useMemberRows,
} from '@tinycld/core/client/internal/lib/members/use-members'
import { SETUP_INVITE_SEND_TEST_ID } from '@tinycld/core/client/internal/lib/setup/step-ids'
import { useShownSecret } from '@tinycld/core/client/internal/lib/use-shown-secret'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import type { InviteRole } from '@tinycld/core/client/lib/members/invite-schema'
import { type NewInvite, useInviteMember } from '@tinycld/core/client/lib/members/use-invite-member'
import { useSeatUsage } from '@tinycld/core/client/lib/quota/use-seat-usage'
import type { SetupStepProps } from '@tinycld/core/client/lib/setup/types'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { ButtonText, ServerActionButton } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

/** The first team has no guest: a guest is a person from outside, who sees only what somebody shares. */
const TEAM_ROLES: readonly InviteRole[] = ['admin', 'member']

/** The person who sees the step is one of the people. */
const hasTeam = (people: readonly unknown[] | undefined) => (people?.length ?? 0) > 1

export function useIsStepDone(): boolean | undefined {
    const { data, isReady, isError } = useMemberRows()
    // The step then shows the failure, and the setup does not wait for an answer
    if (isError) return false
    return isReady ? hasTeam(data) : undefined
}

export function useIsStepVisible(): boolean | undefined {
    const { isAdmin, isReady, isError } = useCurrentRole()
    if (isError) return false
    return isReady ? isAdmin : undefined
}

/** Continue waits for a second person, so that a press which was meant for Invite does not end the step. */
export default function TeamStep({ next }: SetupStepProps) {
    const people = useMemberRows()
    const seats = useSeatUsage()
    const { secret: invite, show } = useShownSecret<NewInvite>()
    const touchTarget = useTouchTarget()
    const { isAtLimit } = seats
    const form = useInviteMember({
        isAtLimit,
        onInvited: show,
        roles: TEAM_ROLES,
        isForMany: true,
    })
    // While an invite is on its way, its person can be in the list before the only copy of the link is here
    const canContinue = hasTeam(people.data) && !people.isError && !form.isBusy
    return (
        <View>
            <StepHeading
                title="Your team"
                lead="Invite the people who work with you. Each invite makes a link. Copy it before you go on: the app shows it only one time."
                helpTopic="core:organizations"
            />
            <SlotEntries name="core.setupTeam" />
            <NoSeat seats={seats} />
            <InviteForm form={form} hasAutoFocus={false} />
            <ServerActionButton
                testID={SETUP_INVITE_SEND_TEST_ID}
                variant="outline"
                className={`mb-6 self-start ${touchTarget}`}
                onPress={form.send}
                isDisabled={form.isBusy || isAtLimit}
            >
                <ButtonText>Invite</ButtonText>
            </ServerActionButton>
            <NewLink invite={invite} />
            <SectionHeading text="People in this organization" />
            <People people={people} />
            <SetupContinueButton onPress={next} isDisabled={!canContinue} />
        </View>
    )
}

function NoSeat({ seats }: { seats: ReturnType<typeof useSeatUsage> }) {
    const { used, limit, isAtLimit } = seats
    if (!isAtLimit) return null
    return (
        <Text testID="setup-no-seat" className="mb-4 text-sm text-foreground">
            {`No seat is free (${used} of ${limit} in use), so you cannot invite a member or an admin now.`}
        </Text>
    )
}

function SectionHeading({ text }: { text: string }) {
    return (
        <Text
            accessibilityRole="header"
            aria-level={2}
            className="text-sm font-semibold text-foreground"
        >
            {text}
        </Text>
    )
}

/** The link of the last invite. The next one takes its place. */
function NewLink({ invite }: { invite: NewInvite | null }) {
    if (invite === null) return null
    const { person, link } = invite
    return (
        <View className="mb-6 gap-3 rounded-xl border border-border p-4">
            <SectionHeading text={`Invite link for ${person.name || person.email}`} />
            <InviteLinkPanel key={person.id} person={person} link={link} />
        </View>
    )
}

function People({ people }: { people: ReturnType<typeof useMemberRows> }) {
    const { data, isReady, isError, retry } = people
    if (isError || !isReady) {
        return (
            <LoadingOrFailure
                testID="setup-people-failure"
                text="The list of the people did not load."
                isError={isError}
                onRetry={retry}
            />
        )
    }
    const rows = [...(data ?? [])]
        .sort(compareNames)
        .map(person => <Person key={person.id} person={person} />)
    return (
        <View testID="setup-people" role="list" className="mt-1">
            {rows}
        </View>
    )
}

function Person({ person }: { person: MemberRow }) {
    const name = memberName(person)
    return (
        <View role="listitem" className="flex-row items-center gap-3 py-2">
            <View aria-hidden>
                <Avatar user={{ ...person, name }} size={32} palette="soft" />
            </View>
            <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
                {name}
            </Text>
            <Text className="text-sm text-muted-foreground">{roleLabel(person)}</Text>
        </View>
    )
}
