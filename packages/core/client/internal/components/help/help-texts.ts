/** Also for a topic that is hidden: the reader cannot do what it explains. */
export const UNKNOWN_TOPIC = 'This topic does not exist or does not apply here.'

/** For a package that is not installed, and for one with no topic for this user. */
export const NO_PACKAGE_HELP = 'There is no help for this app here.'

export const packageHelpTitle = (label: string) => `${label} help`

interface EmptySearch {
    query: string
    isLoading: boolean
    isIncomplete: boolean
}

/** What a search with no topic says. A text that did not load can have the words, so the search then says that too. */
export function noTopicText({ query, isLoading, isIncomplete }: EmptySearch): string {
    if (isLoading) return 'Searching…'
    const noMatch = `No topics match “${query.trim()}”`
    return isIncomplete ? `${noMatch}, but the text of some topics did not load.` : `${noMatch}.`
}
