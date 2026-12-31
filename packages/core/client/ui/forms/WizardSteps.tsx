import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { selectedA11y } from '@tinycld/core/client/lib/a11y-state'
import type { FormPage } from '@tinycld/core/shared/lib/forms/definition'
import { Text, View } from 'react-native'

export interface WizardStepsProps {
    pages: FormPage[]
    index: number
}

function toneFor(isCurrent: boolean, isDone: boolean) {
    if (isCurrent) return 'text-foreground font-semibold'
    return isDone ? 'text-foreground' : 'text-muted-foreground'
}

function Step({
    page,
    isCurrent,
    isDone,
}: {
    page: FormPage
    isCurrent: boolean
    isDone: boolean
}) {
    return (
        <Text
            className={`shrink min-w-0 text-xs mr-3 ${toneFor(isCurrent, isDone)}`}
            {...selectedA11y(isCurrent)}
        >
            {isCurrent ? '● ' : '○ '}
            {page.title}
        </Text>
    )
}

/**
 * The heading of the shown page. After Next, Back and a jump to an error it takes the focus, so that a screen reader says
 * where the user is. Not at its first appearance: the form can be in a frame of another site, or in a dialog.
 */
export function WizardPageTitle({ pages, index }: WizardStepsProps) {
    const page = pages[index]
    if (pages.length < 2 || !page) return null
    return (
        <ContentHeading
            step={page.key}
            takesFocusOnMount={false}
            aria-level={2}
            // Not in sight: the steps above show the title, and two times is one too many
            className="sr-only"
            testID="form-wizard-page-title"
        >
            {page.title}
        </ContentHeading>
    )
}

export function WizardSteps({ pages, index }: WizardStepsProps) {
    if (pages.length < 2) return null
    const steps = pages.map((p, i) => (
        <Step key={p.key} page={p} isCurrent={i === index} isDone={i < index} />
    ))
    return (
        <View
            className="flex-row flex-wrap mb-3"
            accessibilityRole="tablist"
            testID="form-wizard-steps"
        >
            {steps}
        </View>
    )
}
