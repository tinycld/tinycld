import { usePageHeading } from '@tinycld/core/client/internal/lib/page-focus'
import { Text, type TextProps } from 'react-native'

/**
 * The main heading of a page: its name. Each page has one. After a change of page, the shell gives it the focus, and a
 * screen reader says it. The other titles of the page are a `Text` with the role `header`.
 *
 *     <PageHeading className="text-lg font-semibold text-foreground">Notes</PageHeading>
 */
export function PageHeading(props: Omit<TextProps, 'ref' | 'role' | 'accessibilityRole'>) {
    const ref = usePageHeading()
    return <Text {...props} ref={ref} accessibilityRole="header" />
}
