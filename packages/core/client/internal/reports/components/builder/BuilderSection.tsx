import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type { Problem } from '@tinycld/core/shared/internal/reports/types'
import { ChevronDown, ChevronRight } from 'lucide-react-native'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Pressable, Text, View, type ViewInstance } from 'react-native'
import type { Reveal } from '../../hooks/use-report-builder'
import { problemsFor, type BuilderSection as Section } from '../../lib/builder/errors'
import { describeProblem } from '../../lib/describe-problem'
import { REPORT_TAP_TARGET } from '../../lib/tap-target'

function SectionProblems({ section, problems }: { section: Section; problems: Problem[] }) {
    const mine = problemsFor(section, problems)
    if (mine.length === 0) return null
    const lines = mine.map(problem => (
        <Text key={problem.path} className="text-xs text-danger">
            {describeProblem(problem)}
        </Text>
    ))
    return (
        <View
            testID={`report-builder-problems-${section}`}
            accessibilityRole="alert"
            className="gap-1 pb-2"
        >
            {lines}
        </View>
    )
}

function SectionBody({ isVisible, children }: { isVisible: boolean; children: ReactNode }) {
    if (!isVisible) return null
    return <View className="gap-3 pb-3">{children}</View>
}

interface BuilderSectionProps {
    title: string
    section: Section
    problems: Problem[]
    isOpenAtStart?: boolean
    /** A refused submit: the section that it names opens and takes the focus. */
    reveal: Reveal | null
    children: ReactNode
}

// A folding part of the builder; its server problems stay in view while it is folded.
// The fold state is the section's own: nothing else reads it.
export function BuilderSection({
    title,
    section,
    problems,
    isOpenAtStart = false,
    reveal,
    children,
}: BuilderSectionProps) {
    const [isOpen, setIsOpen] = useState(isOpenAtStart)
    const revealed = reveal?.section === section ? reveal.nonce : null
    const [seen, setSeen] = useState<number | null>(null)
    if (revealed !== seen) {
        setSeen(revealed)
        if (revealed !== null) setIsOpen(true)
    }
    // The header takes the focus; a field of the section that can take it does so after
    const header = useRef<ViewInstance>(null)
    useEffect(() => {
        if (revealed !== null) header.current?.focus()
    }, [revealed])
    const color = useThemeColor('muted-foreground')
    const Caret = isOpen ? ChevronDown : ChevronRight
    return (
        <View className="border-b border-border">
            <Pressable
                ref={header}
                testID={`report-builder-section-${section}`}
                accessibilityRole="button"
                aria-expanded={isOpen}
                onPress={() => setIsOpen(open => !open)}
                className="flex-row items-center gap-2"
                style={{ minHeight: REPORT_TAP_TARGET }}
            >
                <Caret size={16} color={color} />
                <Text className="text-sm font-semibold text-foreground">{title}</Text>
            </Pressable>
            <SectionProblems section={section} problems={problems} />
            <SectionBody isVisible={isOpen}>{children}</SectionBody>
        </View>
    )
}
