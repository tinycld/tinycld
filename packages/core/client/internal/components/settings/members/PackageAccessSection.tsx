import { LoadFailure } from '@tinycld/core/client/internal/components/settings/LoadFailure'
import {
    MemberSection,
    SectionText,
    UnavailableReason,
} from '@tinycld/core/client/internal/components/settings/members/MemberSection'
import {
    type AccessChoice,
    type MemberPackage,
    useMemberPackages,
    useSetPackageAccess,
} from '@tinycld/core/client/internal/components/settings/members/use-package-access'
import type { Member } from '@tinycld/core/client/internal/lib/members/use-members'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import { ChoiceGroup } from '@tinycld/core/client/ui/choice'
import {
    ACCESS_LEVELS,
    hasEachPackage,
    type PackageGrant,
} from '@tinycld/core/shared/internal/lib/package-access'
import { Text, View } from 'react-native'

const LEVEL_LABELS: Readonly<Record<PackageGrant, string>> = {
    full: 'Full',
    readonly: 'Read-only',
    none: 'None',
    // Only as the default: a guest with no row
    shared: 'Shared only',
}

const CHOICES: readonly AccessChoice[] = ['default', ...ACCESS_LEVELS]

export function PackageAccessSection({ member }: { member: Member }) {
    const { packages, isReady, isError, retry } = useMemberPackages(member)
    return (
        <MemberSection title="Access to apps">
            <PackageLevels
                member={member}
                packages={packages}
                isReady={isReady}
                isError={isError}
                onRetry={retry}
            />
        </MemberSection>
    )
}

interface PackageLevelsProps {
    member: Member
    packages: MemberPackage[]
    isReady: boolean
    isError: boolean
    onRetry: () => void
}

function PackageLevels(props: PackageLevelsProps) {
    const { member, packages, isReady, isError, onRetry } = props
    if (packages.length === 0) return <SectionText>No apps are installed.</SectionText>
    if (hasEachPackage(member.role)) {
        return <SectionText>An owner and an admin always have full access to each app.</SectionText>
    }
    if (isError) {
        return (
            <LoadFailure
                testID="package-access-failure"
                text="The access of this person did not load."
                isVisible
                onRetry={onRetry}
            />
        )
    }
    if (!isReady) return null
    const rows = packages.map(entry => (
        <PackageRow key={entry.name} userId={member.id} entry={entry} />
    ))
    return (
        <View className="gap-4">
            <AccessUnavailable />
            {rows}
        </View>
    )
}

function AccessUnavailable() {
    const { accessibilityHint } = useServerActionState()
    return <UnavailableReason text={accessibilityHint} testID="package-access-unavailable" />
}

function PackageRow({ userId, entry }: { userId: string; entry: MemberPackage }) {
    const { name, label, choice, defaultLevel } = entry
    const setAccess = useSetPackageAccess(userId)
    const { isDisabled, accessibilityHint } = useServerActionState({
        isDisabled: setAccess.isPending,
    })
    const touchTarget = useTouchTarget()
    const options = CHOICES.map(option => {
        const isChosen = option === choice
        const levelLabel =
            option === 'default' ? `Default (${LEVEL_LABELS[defaultLevel]})` : LEVEL_LABELS[option]
        return {
            value: option,
            label: levelLabel,
            hint: accessibilityHint,
            testID: `package-access-${name}-${option}`,
            // The space before the ring: the fill of the chosen level has the color of the ring
            className: `items-center justify-center rounded-md border px-3 py-1.5 web:focus-visible:ring-offset-2 web:focus-visible:ring-offset-background ${touchTarget} ${isDisabled ? 'opacity-60' : ''} ${isChosen ? 'border-primary bg-primary' : 'border-border bg-background'}`,
            content: <LevelText label={levelLabel} isChosen={isChosen} />,
        }
    })
    return (
        <View className="gap-1.5">
            <Text className="text-sm font-medium text-foreground">{label}</Text>
            <ChoiceGroup
                label={`Access to ${label}`}
                options={options}
                value={choice}
                onChoose={option => setAccess.mutate({ pkg: name, choice: option })}
                // Each choice saves at once: on the way to another level, the person would lose the app for a moment
                arrowKeys="move"
                isDisabled={isDisabled}
                className="flex-row flex-wrap gap-1.5"
            />
        </View>
    )
}

function LevelText({ label, isChosen }: { label: string; isChosen: boolean }) {
    return (
        <Text
            className={`text-sm font-medium ${isChosen ? 'text-primary-foreground' : 'text-foreground'}`}
        >
            {label}
        </Text>
    )
}
