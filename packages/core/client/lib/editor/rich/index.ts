/**
 * The public parts of the shared rich text editor. A feature imports from
 * `@tinycld/core/client/lib/editor/rich`.
 */

export { getEditorMarkdown } from '@tinycld/core/client/internal/lib/editor/rich/editor-markdown'
export type { RichEditorCollabOptions } from '@tinycld/core/client/internal/lib/editor/rich/extensions'
export { buildRichEditorExtensions } from '@tinycld/core/client/internal/lib/editor/rich/extensions'
export {
    findDamagedTableRows,
    repairMarkdown,
} from '@tinycld/core/client/internal/lib/editor/rich/markdown-repair'
export type {
    EditorContentFormat,
    UseRichEditorOptions,
} from '@tinycld/core/client/internal/lib/editor/rich/options'
export { setContentWhenReady } from '@tinycld/core/client/internal/lib/editor/rich/set-content-when-ready'
export type {
    SerializableTriggerConfig,
    TriggerAnchor,
    TriggerConfig,
    TriggerItem,
    TriggerState,
} from './triggers'
export {
    CLOSED_TRIGGER_STATE,
    createTriggerExtension,
    filterTriggerItems,
    renderInsertTemplate,
    triggerPluginKey,
} from './triggers'
