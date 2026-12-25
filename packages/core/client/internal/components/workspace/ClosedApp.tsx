import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { appHref } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

interface ClosedAppProps {
    testID: string
    /** Why the app does not show. */
    text: string
    /** What the user can do about it. */
    detail?: string
    /** More ways on, below the one to the start page. */
    children?: ReactNode
}

/** What a user reads in the place of an app that is closed. */
export function ClosedApp({ testID, text, detail, children }: ClosedAppProps) {
    return (
        <View testID={testID} className="flex-1 items-center justify-center p-5">
            <Text
                accessibilityRole="header"
                className="pb-2 text-center text-lg text-muted-foreground"
            >
                {text}
            </Text>
            <Detail text={detail} />
            <WayOut label="Go to the start page" href={appHref('')} />
            {children}
        </View>
    )
}

function Detail({ text }: { text?: string }) {
    if (text === undefined) return null
    return (
        <Text className="max-w-[420px] pb-2 text-center text-sm text-muted-foreground">{text}</Text>
    )
}

export function WayOut({ label, href }: { label: string; href: Href }) {
    return (
        <PressableLink href={href} className="min-h-11 justify-center rounded-md px-3">
            <Text className="text-base font-semibold text-link">{label}</Text>
        </PressableLink>
    )
}
