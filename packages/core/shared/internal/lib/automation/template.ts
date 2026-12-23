import { escapeMarkdown } from '@tinycld/core/shared/lib/markdown-escape'

// `{{name}}` or `{{fields.name}}`. A dot is only for that prefix.
const PLACEHOLDER = /\{\{[\t\n\f\r ]*((?:fields\.)?[a-zA-Z0-9_]+)[\t\n\f\r ]*\}\}/g

/** Whether a run fills a part of the text. */
export const hasPlaceholder = (text: string) => text.search(PLACEHOLDER) >= 0

/**
 * The text of a param with the values of the run. `valueFor` gives '' for a key
 * that the rule cannot read: a template must never show such a field.
 *
 * With `markdown`, each value reads as the text it is, so a value cannot add an
 * image or a link. `isMarkdownField` names the fields that hold markdown
 * already, which are copied as they are. A `fields.` value is what a person
 * typed into a form, so it is always escaped.
 */
export function renderTemplate(
    text: string,
    valueFor: (key: string) => string,
    options: { markdown?: boolean; isMarkdownField?: (key: string) => boolean } = {}
): string {
    return text.replace(PLACEHOLDER, (_placeholder, key: string) => {
        const value = valueFor(key)
        const isCopied = !key.startsWith('fields.') && options.isMarkdownField?.(key)
        return options.markdown && !isCopied ? escapeMarkdown(value) : value
    })
}
