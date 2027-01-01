import { TextAreaInput, TextInput, useWatch } from '@tinycld/core/client/ui/form'
import type { Problem } from '@tinycld/core/shared/internal/reports/types'
import { useEffect, useRef } from 'react'
import { Text, type TextInputInstance } from 'react-native'
import type { ReportBuilder } from '../../hooks/use-report-builder'
import { BuilderSection } from './BuilderSection'

// An open link is set in the spec only (Q10): the builder keeps it and says what it does.
function DetailOpenNote({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text testID="report-builder-detail-open" className="text-sm text-muted-foreground">
            Rows open their record
        </Text>
    )
}

// Open at start in both modes: the title is what an edit most often changes.
export function DetailsSection({
    builder,
    problems,
}: {
    builder: ReportBuilder
    problems: Problem[]
}) {
    const { control } = builder.form
    const detailOpen = useWatch({ control, name: 'detailOpen' })
    // The input takes no ref of the form, so the focus of a refused submit is set here. The text area takes none at
    // all: the header of its section has the focus then.
    const titleRef = useRef<TextInputInstance>(null)
    const { reveal } = builder
    useEffect(() => {
        if (reveal?.field === 'title') titleRef.current?.focus()
    }, [reveal])
    return (
        <BuilderSection
            title="Details"
            section="details"
            problems={problems}
            reveal={builder.reveal}
            isOpenAtStart
        >
            <TextInput
                name="title"
                control={control}
                label="Title"
                testID="report-builder-title"
                inputRef={titleRef}
                maxLength={200}
                autoFocus
            />
            <TextAreaInput
                name="description"
                control={control}
                label="Description"
                testID="report-builder-description"
            />
            <DetailOpenNote isVisible={detailOpen !== undefined} />
        </BuilderSection>
    )
}
