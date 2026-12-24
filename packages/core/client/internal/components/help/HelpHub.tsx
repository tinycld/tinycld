import { HelpPage } from '@tinycld/core/client/internal/components/help/HelpPage'
import { noTopicText } from '@tinycld/core/client/internal/components/help/help-texts'
import { TopicLinks } from '@tinycld/core/client/internal/components/help/TopicRow'
import {
    ListMessage,
    SearchField,
} from '@tinycld/core/client/internal/components/settings/list-parts'
import { useHelpSearch } from '@tinycld/core/client/internal/lib/help/use-help-search'
import { useHelpGroups } from '@tinycld/core/client/internal/lib/help/use-help-topics'
import { useState } from 'react'
import { View } from 'react-native'

/** The first page of the help: each topic that the user can read, and a field that finds one. */
export function HelpHub() {
    const [query, setQuery] = useState('')
    const isSearching = query.trim() !== ''
    return (
        <HelpPage>
            <SearchField label="Search help topics" value={query} onChange={setQuery} />
            <View testID="help-topics" className="gap-6">
                <AllTopics isVisible={!isSearching} />
                <FoundTopics isVisible={isSearching} query={query} />
            </View>
        </HelpPage>
    )
}

function AllTopics({ isVisible }: { isVisible: boolean }) {
    const groups = useHelpGroups()
    if (!isVisible) return null
    if (groups.length === 0) return <ListMessage text="No help topics are available." />
    const lists = groups.map(({ name, label, topics }) => (
        <TopicLinks key={name} title={label} topics={topics} />
    ))
    return <>{lists}</>
}

function FoundTopics({ isVisible, query }: { isVisible: boolean; query: string }) {
    const { topics, ...state } = useHelpSearch(query, { isActive: isVisible })
    if (!isVisible) return null
    if (topics.length === 0) return <ListMessage text={noTopicText({ query, ...state })} />
    return <TopicLinks title="Topics" topics={topics} />
}
