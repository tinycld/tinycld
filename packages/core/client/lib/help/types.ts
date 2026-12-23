import type { PackageHelpTopic } from 'ferrobase:packages'

/** `<package>:<topic>`, for example `core:servers`. */
export type HelpTopicId = `${string}:${string}`

/** A topic with no body: the body is a file of its own, which loads when a reader opens the topic. */
export interface HelpTopic extends PackageHelpTopic {
    readonly id: HelpTopicId
}

/** The topics of one package. */
export interface HelpGroup {
    /** The name of the package. */
    readonly name: string
    /** The name for the user. */
    readonly label: string
    readonly topics: readonly HelpTopic[]
}

/** The default export of an entry of the slot `core.issueAddress`: where the user reports an issue of the package. */
export interface IssueAddress {
    /** The address of the repository. The new issue is at `<url>/issues/new`. */
    url: string
    /** The file name of an issue template of the repository, for example `bug.yml`. */
    template?: string
}
