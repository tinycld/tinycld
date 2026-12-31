import {
    and,
    bool,
    collection,
    date,
    file,
    int,
    json,
    relation,
    text,
} from '@ferrobase/client/schema'
import { DEFINITION_MAX_BYTES } from '../shared/internal/lib/forms/definition-size'
import { ANSWERS_BYTES } from '../shared/internal/lib/web-forms/answers-column'
import type { FormDefinition } from '../shared/lib/forms/definition'
import { isOwnerOrAdmin } from './roles'

export const forms = {
    forms: collection({
        fields: {
            host: text({ required: true }),
            name: text({ required: true }),
            slug: text({ required: true }),
            definition: json<FormDefinition>({ required: true, maxBytes: DEFINITION_MAX_BYTES }),
            is_default: bool({ required: true, default: false }),
            archived: bool({ required: true, default: false }),
            position: int({ required: true, default: 0 }),
        },
        indexes: [{ fields: ['host', 'slug'], unique: true }, { fields: ['host', 'position'] }],
        rules: {
            // Each signed-in user, also a guest: a screen needs the definition to draw a record
            read: () => and(),
            create: isOwnerOrAdmin,
            update: isOwnerOrAdmin,
            delete: isOwnerOrAdmin,
        },
    }),
    form_publications: collection({
        fields: {
            form: relation('forms', { required: true, onDelete: 'cascade' }),
            token: text({ required: true, default: '' }),
            enabled: bool({ required: true, default: false }),
            allowed_domains: text({ required: true, default: '' }),
            require_pow: bool({ required: true, default: false }),
            confirmation: text({ required: true, default: '' }),
            retention_days: int({ required: true, default: 90 }),
            max_upload_mb: int({ required: true, default: 25 }),
        },
        indexes: [
            { fields: ['form'], unique: true },
            { fields: ['token'], unique: true },
        ],
        rules: {
            read: isOwnerOrAdmin,
            create: isOwnerOrAdmin,
            update: isOwnerOrAdmin,
            delete: isOwnerOrAdmin,
        },
    }),
    // The answers come from visitors, so only server code writes them
    form_submissions: collection({
        fields: {
            form: relation('forms', { required: true, onDelete: 'restrict' }),
            publication: relation('form_publications', { required: true, onDelete: 'restrict' }),
            answers: json<Record<string, unknown>>({ required: true, maxBytes: ANSWERS_BYTES }),
            client_id: text({ required: true }),
            // Stays empty: no code stores an address of a visitor, and none must start
            ip_hash: text(),
            user_agent: text(),
            created: date({ required: true }),
        },
        indexes: [
            { fields: ['publication', 'client_id'], unique: true },
            { fields: ['form', 'created'] },
            // With the `id`, the job of the retention days finds the old rows with no read of their answers
            { fields: ['publication', 'created', 'id'] },
        ],
        rules: { read: isOwnerOrAdmin, delete: isOwnerOrAdmin },
    }),
    form_submission_files: collection({
        fields: {
            submission: relation('form_submissions', { required: true, onDelete: 'cascade' }),
            field: text({ required: true }),
            file: file({ required: true, maxBytes: 100 * 1024 * 1024 }),
            size: int({ required: true }),
            name: text({ required: true }),
            uploaded_by: relation('users', { onDelete: 'setNull' }),
        },
        // `size`: the recount of the storage needs it
        indexes: [{ fields: ['submission'] }, { fields: ['size'] }],
        rules: { read: isOwnerOrAdmin, delete: isOwnerOrAdmin },
    }),
}
