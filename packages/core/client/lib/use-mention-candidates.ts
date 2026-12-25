import type { MentionSuggestion } from '@tinycld/core/client/internal/lib/comments/mention-edit'
import { useMentionSearch } from '@tinycld/core/client/internal/lib/comments/use-mention-search'

export type { MentionSuggestion }

/**
 * The people to offer after `@`: at most 20, with the text in the name or in the email before `@`. Those with a word that
 * starts with it are first. No guest, nobody who is disabled or deleted, and not the user. An empty text finds nobody,
 * and a guest finds nobody.
 *
 * The fields of the comments have this search already. It is for another field with mentions, and it works only below
 * `DataProvider`.
 */
export const useMentionCandidates = (
    search: string,
    options?: { disabled?: boolean }
): MentionSuggestion[] => useMentionSearch(search, options).candidates
