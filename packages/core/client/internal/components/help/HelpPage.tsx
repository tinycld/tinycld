import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { AreaPage } from '@tinycld/core/client/internal/components/AreaPage'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import type { ReactNode } from 'react'
import { View } from 'react-native'

const BACK = { testID: 'help-back', label: 'Back to the help', href: appHref('help') }

interface HelpPageProps {
    /** The name of the page. The first page of the help has none. */
    title?: string
    children: ReactNode
}

/** The header and the scroll view of a page of the help. */
export function HelpPage({ title, children }: HelpPageProps) {
    return (
        <AreaPage area="Help" title={title} back={BACK}>
            <KeyboardScrollView contentContainerClassName="grow p-4">
                <View className="w-full max-w-[640px] grow gap-6 self-center">{children}</View>
            </KeyboardScrollView>
        </AreaPage>
    )
}
