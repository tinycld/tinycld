import { describe, expect, it } from 'vitest'
import type { SerializableTriggerConfig } from './triggers'

// The page of the native editor receives the triggers as JSON. `use-native-rich-editor.ts` names each field of it, and
// so does the schema `trigger` in `webview/messages.ts`. A new field that is not there works on the web and does nothing on
// the phone, and nothing says so.
//
// This test holds the list of the fields. When it fails, add the field in the two files first, and then here.

const SERIALIZABLE_FIELDS = [
    'id',
    'char',
    'allItems',
    'limit',
    'insertTemplate',
    'insertsMentionNode',
] as const

describe('SerializableTriggerConfig', () => {
    it('carries exactly the fields the native init payload knows how to send', () => {
        // A total value: TypeScript fails to compile this if the type gains a
        // required field missing from SERIALIZABLE_FIELDS, and the runtime
        // assertion below catches an optional one.
        const complete: Required<SerializableTriggerConfig> = {
            id: 'recipes-mention',
            char: '@',
            allItems: [],
            limit: 6,
            insertTemplate: '[[@{id}]] ',
            insertsMentionNode: true,
        }

        expect(Object.keys(complete).sort()).toEqual([...SERIALIZABLE_FIELDS].sort())
    })
})
