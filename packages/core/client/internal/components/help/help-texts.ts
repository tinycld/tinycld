/** Also for a topic that is hidden: the reader cannot do what it explains. */
export const UNKNOWN_TOPIC = 'This topic does not exist or does not apply here.'

/** For a package that is not installed, and for one with no topic for this user. */
export const NO_PACKAGE_HELP = 'There is no help for this app here.'

export const packageHelpTitle = (label: string) => `${label} help`

export const noMatch = (query: string) => `No topics match “${query.trim()}”.`

export const SEARCHING = 'Searching…'
