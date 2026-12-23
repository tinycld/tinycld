// `react-native` of the unit tests for web. React Native Web drops `className`. The build adds it to each component, and a
// test that asks which edge a sheet is on needs it too. It also drops `accessibilityHint`, which only native has: a test
// reads it as `data-accessibility-hint`.
import { type ComponentType, createElement } from 'react'
import * as web from 'react-native-web'

export * from 'react-native-web'

interface Styled {
    className?: string
    style?: unknown
}

function withClassName<P extends object>(Component: ComponentType<P>) {
    return ({ className, style, ...rest }: Styled) => {
        const classStyle = className === undefined ? null : { $$css: true, className }
        return createElement(Component, { ...rest, style: [classStyle, style] } as unknown as P)
    }
}

export const View = withClassName(web.View)

// React Native Web does not have the function with options, which code for iOS calls
export const AccessibilityInfo = {
    ...web.AccessibilityInfo,
    announceForAccessibilityWithOptions: web.AccessibilityInfo.announceForAccessibility,
}

export function Pressable({ accessibilityHint, ...rest }: { accessibilityHint?: string }) {
    const hint = accessibilityHint === undefined ? {} : { dataSet: { accessibilityHint } }
    return createElement(web.Pressable, { ...rest, ...hint })
}
