import { newId } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { eq } from '@tanstack/db'
import { useLiveQuery } from '@tanstack/react-db'
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { PageHeading } from '@tinycld/core/client/components/PageHeading'
import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { packageHref } from '@tinycld/core/client/lib/org-routes'
import { PlainInput } from '@tinycld/core/client/ui/PlainInput'
import type { Href } from 'one'
import { useState } from 'react'
import { Text, View } from 'react-native'
import schema from '../schema'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

function usePages() {
    const { user } = useAuth()
    const pages = usePackage('livestub').collection(schema.pages)
    const { data } = useLiveQuery({
        queryKey: ['live-pages', user.id],
        query: q => q.from({ page: pages }).where(({ page }) => eq(page.owner, user.id)),
    })
    const [draft, setDraft] = useState('')
    const add = useMutation({
        mutationFn: function* (title: string) {
            yield pages.insert({ id: newId(), title, owner: user.id, access: 'edit' })
        },
        onSuccess: () => setDraft(''),
    })
    const submit = () => {
        const title = draft.trim()
        if (title && !add.isPending) add.mutate(title)
    }
    return { pages: data ?? [], draft, setDraft, submit }
}

export default function LivePages() {
    const { pages, draft, setDraft, submit } = usePages()
    const rows = pages.map(({ id, title }) => (
        <PressableLink
            key={id}
            testID={`live-open-${id}`}
            accessibilityLabel={`Open ${title}`}
            href={`${packageHref('livestub')}/${id}` as Href}
        >
            <Text className="text-link">{title}</Text>
        </PressableLink>
    ))
    return (
        <View className="flex-1 gap-3 bg-background p-4">
            <DocumentTitle title="Live pages" />
            <PageHeading className="text-lg font-semibold text-foreground">Live pages</PageHeading>
            <PlainInput
                className="rounded-lg border border-border p-3 text-foreground"
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={submit}
                accessibilityLabel="New page"
            />
            {rows}
        </View>
    )
}
