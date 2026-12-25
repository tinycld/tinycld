/**
 * The messages between the rich text editor and its page, with a check of their shape. `protocol.ts` has those that each
 * page has. The host and the page import this file, so it uses nothing of React Native and nothing of the DOM.
 *
 * A generation is one edit of one surface. Each message about a text has it, because a message can come when the other
 * side is at the next one already.
 */
import {
    MAX_NAME_LENGTH,
    NAMES_SHOWN,
} from '@tinycld/core/client/internal/lib/file-drop/dropped-files'
import * as z from 'zod/mini'

const generation = z.number()
const contentFormat = z.enum(['html', 'markdown'])

const trigger = z.object({
    id: z.string(),
    char: z.string(),
    limit: z.optional(z.number()),
    insertTemplate: z.string(),
    insertsMentionNode: z.optional(z.boolean()),
})

const triggerItem = z.object({
    id: z.string(),
    label: z.string(),
    secondary: z.optional(z.string()),
})

const configSchema = z.object({
    placeholder: z.string(),
    characterLimit: z.optional(z.number()),
    editable: z.boolean(),
    /** The name for a screen reader. */
    label: z.optional(z.string()),
    /** Without the names of the people: those come later, and change. */
    triggers: z.array(trigger),
    hasSubmitShortcut: z.boolean(),
    hasLinkShortcut: z.boolean(),
    /** The custom properties of the style sheet: the colors and the type scale. */
    variables: z.record(z.string(), z.string()),
    editorInstanceId: z.string(),
})
export type PageConfig = z.infer<typeof configSchema>

const sharedUser = z.object({ id: z.string(), name: z.string(), color: z.string() })

const contentSchema = z.discriminatedUnion('is', [
    z.object({ is: z.literal('text'), format: contentFormat, text: z.string() }),
    /** The text of a page that is gone. Each part is a document of ProseMirror in JSON. */
    z.object({ is: z.literal('last'), document: z.string(), start: z.string() }),
    z.object({
        is: z.literal('shared'),
        field: z.string(),
        /** The document at this moment, from `encodeUpdate`. */
        state: z.string(),
        /** The other people, from `encodeUpdate`. */
        peers: z.optional(z.string()),
        user: z.optional(sharedUser),
    }),
])
export type PageContent = z.infer<typeof contentSchema>

export const initSchema = z.object({ generation, config: configSchema, content: contentSchema })
export type PageInit = z.infer<typeof initSchema>

/** Host to page: another configuration of the same generation. The text, the caret and the start stay. */
export const APP_CONFIGURE = 'configure'
export const configureSchema = z.object({ generation, config: configSchema })

/** Host to page: the names for one trigger, such as the people of `@`. The page filters them itself. */
export const APP_TRIGGER_ITEMS = 'trigger-items'
export const triggerItemsSchema = z.object({ triggerId: z.string(), items: z.array(triggerItem) })

/** Page to host: the page needs the address of a stored file. `isRetry`: the last address did not work. */
export const APP_IMAGE_WANTED = 'image-wanted'
export const imageWantedSchema = z.object({ id: z.string(), isRetry: z.boolean() })

/** Host to page: the signed address, or null when this user cannot see the file. */
export const APP_IMAGE_ADDRESS = 'image-address'
export const imageAddressSchema = z.object({ id: z.string(), address: z.nullable(z.string()) })

/** Page to host: the editor of the generation is there. */
export const APP_EDITOR_MOUNTED = 'editor-mounted'
export const mountedSchema = z.object({ generation })

/** A text as the editor writes it. Null for a format that cannot hold it. */
const writtenText = z.object({ html: z.nullable(z.string()), markdown: z.nullable(z.string()) })
export type WrittenText = z.infer<typeof writtenText>

/**
 * Page to host, at the start and soon after each change. When this page stops, the next one goes on with `document` and
 * `start`. The host saves the written texts when the surface goes away before that: it cannot write a document itself.
 */
export const APP_LAST_TEXT = 'last-text'
export const lastTextSchema = z.object({
    generation,
    document: z.string(),
    start: z.string(),
    written: writtenText,
    writtenStart: writtenText,
})
export type LastText = z.infer<typeof lastTextSchema>

/** Page to host: a key that the host handles. */
export const APP_KEY = 'key'
export const keySchema = z.object({ generation, key: z.enum(['submit', 'link', 'escape']) })

/** Page to host: a press on a link in a text that the user cannot change. */
export const APP_LINK = 'link'
export const linkPressSchema = z.object({ address: z.string() })

/** Page to host: the files of a paste or a drop that the page does not take, from `notAddedOf`, which cuts them. */
export const APP_FILES_LEFT = 'files-left'
export const filesLeftSchema = z.object({
    names: z.array(z.string().check(z.maxLength(MAX_NAME_LENGTH))).check(z.maxLength(NAMES_SHOWN)),
    count: z.number(),
    hasFolder: z.boolean(),
    hasLostPictures: z.boolean(),
})

/**
 * Page to host: an error in the page, which nobody would see there. `doing` is a fixed text, and `name` is the type of
 * the error. The message and the stack of an error can have a part of the text of the user, so they stay in the page.
 */
export const APP_PAGE_ERROR = 'page-error'
export const pageErrorSchema = z.object({ doing: z.string(), name: z.string() })

/** The messages of `document`: the host asks, and the page does it in one step and answers with `result`. */
export const DOCUMENT_READ = 'read'
export const readSchema = z.object({
    generation,
    wanted: z.array(z.enum(['html', 'markdown', 'text', 'start-html', 'start-markdown'])),
    /** See `readToSave` of `RichEditorHandle`. */
    isSave: z.boolean(),
    isLast: z.boolean(),
})
export type ReadRequest = z.infer<typeof readSchema>

export const DOCUMENT_SET = 'set'
export const setSchema = z.object({ generation, format: contentFormat, text: z.string() })

/** See `replaceStart` of `RichEditorHandle`. */
export const DOCUMENT_REPLACE = 'replace'
export const replaceSchema = z.object({
    generation,
    format: contentFormat,
    html: z.string(),
    unreadable: z.optional(z.string()),
})

/** The place of the selection. */
export const DOCUMENT_SELECTION = 'selection'
export const selectionSchema = z.object({ generation })

export const DOCUMENT_RESULT = 'result'
export const readResultSchema = z.object({
    /** One for each part of `wanted`. A part that the editor cannot write is null. */
    texts: z.array(z.nullable(z.string())),
})
export const replaceResultSchema = z.object({
    text: z.nullable(z.string()),
    hasTyped: z.boolean(),
    isRefused: z.optional(z.boolean()),
})
export const selectionResultSchema = z.object({ from: z.number(), to: z.number() })

/** The payload in its type, or null when it has another shape. */
export function decode<T>(schema: z.ZodMiniType<T>, payload: unknown): T | null {
    const result = schema.safeParse(payload)
    return result.success ? result.data : null
}
