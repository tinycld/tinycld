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
import { choiceA11y } from '@tinycld/core/client/lib/a11y-state'
import { useServerActionState } from '@tinycld/core/client/lib/use-writes-available'
import {
    ACCESS_LEVELS,
    type AccessLevel,
    hasEachPackage,
} from '@tinycld/core/shared/internal/lib/package-access'
import { Pressable, Text, View } from 'react-native'

const LEVEL_LABELS: Readonly<Record<AccessLevel, string>> = {
    full: 'Full',
    readonly: 'Read-only',
    none: 'None',
}

const CHOICES: readonly AccessChoice[] = ['default', ...ACCESS_LEVELS]

export function PackageAccessSection({ member }: { member: Member }) {
    const { packages, isReady, isError } = useMemberPackages(member)
    return (
        <MemberSection title="Access to apps">
            <PackageLevels
                member={member}
                packages={packages}
                isReady={isReady}
                isError={isError}
            />
        </MemberSection>
    )
}

interface PackageLevelsProps {
    member: Member
    packages: MemberPackage[]
    isReady: boolean
    isError: boolean
}

function PackageLevels({ member, packages, isReady, isError }: PackageLevelsProps) {
    if (packages.length === 0) return <SectionText>No apps are installed.</SectionText>
    if (hasEachPackage(member.role)) {
        return <SectionText>An owner and an admin always have full access to each app.</SectionText>
    }
    if (isError) return <SectionText>The access of this person did not load.</SectionText>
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
    const options = CHOICES.map(option => (
        <LevelOption
            key={option}
            testID={`package-access-${name}-${option}`}
            label={
                option === 'default'
                    ? `Default (${LEVEL_LABELS[defaultLevel]})`
                    : LEVEL_LABELS[option]
            }
            isChosen={option === choice}
            isDisabled={isDisabled}
            hint={accessibilityHint}
            onChoose={() => setAccess.mutate({ pkg: name, choice: option })}
        />
    ))
    return (
        <View className="gap-1.5">
            <Text className="text-sm font-medium text-foreground">{label}</Text>
            <View
                accessibilityRole="radiogroup"
                accessibilityLabel={`Access to ${label}`}
                className="flex-row flex-wrap gap-1.5"
            >
                {options}
            </View>
        </View>
    )
}

interface LevelOptionProps {
    testID: string
    label: string
    isChosen: boolean
    isDisabled: boolean
    hint: string | undefined
    onChoose: () => void
}

function LevelOption({ testID, label, isChosen, isDisabled, hint, onChoose }: LevelOptionProps) {
    const touchTarget = useTouchTarget()
    const choose = () => {
        if (!isChosen) onChoose()
    }
    return (
        <Pressable
            testID={testID}
            {...choiceA11y('radio', isChosen, isDisabled)}
            accessibilityLabel={label}
            accessibilityHint={hint}
            disabled={isDisabled}
            onPress={choose}
            className={`items-center justify-center rounded-md border px-3 py-1.5 web:focus-visible:ring-2 web:focus-visible:ring-ring ${touchTarget} ${isDisabled ? 'opacity-60' : ''} ${isChosen ? 'border-primary bg-primary' : 'border-border bg-background'}`}
        >
            <Text
                className={`text-sm font-medium ${isChosen ? 'text-primary-foreground' : 'text-foreground'}`}
            >
                {label}
            </Text>
        </Pressable>
    )
}
