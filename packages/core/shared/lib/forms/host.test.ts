import { widgetHost } from '@tinycld/core/shared/internal/lib/forms/fixtures/widget'
import { describe, expect, it } from 'vitest'
import { hostAllowsKind, KIND_NAMES, validateDefinitionForHost } from './definition'
import { defaultDefinitionFor, hostDefSchema, resolveFragment } from './host'

describe('hostDefSchema', () => {
    it('accepts the widget host', () => {
        expect(hostDefSchema.safeParse(widgetHost).success).toBe(true)
    })
    it('accepts copyColumns on files and defaults it to empty', () => {
        const files = {
            collection: 'gizmos/files',
            recordColumn: 'widget',
            fieldColumn: 'field',
            sizeColumn: 'size',
            uploaderColumn: 'uploaded_by',
        }
        const parsed = hostDefSchema.parse({
            ...widgetHost,
            files: { ...files, copyColumns: { project: 'owner' } },
        })
        expect(parsed.files?.copyColumns).toEqual({ project: 'owner' })
        const bare = hostDefSchema.parse({ ...widgetHost, files })
        expect(bare.files?.copyColumns).toEqual({})
    })
    it('insertCustomBefore must name a built-in', () => {
        const r = hostDefSchema.safeParse({ ...widgetHost, insertCustomBefore: 'nope' })
        expect(r.success).toBe(false)
        expect(JSON.stringify(r.error?.issues)).toContain('insertCustomBefore')
        expect(
            hostDefSchema.parse({ ...widgetHost, insertCustomBefore: 'notes' }).insertCustomBefore
        ).toBe('notes')
    })
    it('rejects a key without a colon', () => {
        expect(hostDefSchema.safeParse({ ...widgetHost, key: 'widget' }).success).toBe(false)
    })
    it('accepts a rows builtin with no mapper', () => {
        expect(widgetHost.builtin.some(b => b.storage === 'rows')).toBe(true)
        expect(hostDefSchema.safeParse(widgetHost).success).toBe(true)
    })
    it('rejects a collaborative builtin when the host has no fragment template', () => {
        const r = hostDefSchema.safeParse({ ...widgetHost, collaborative: undefined })
        expect(r.success).toBe(false)
        expect(JSON.stringify(r.error?.issues)).toContain(
            'collaborative builtins need a collaborative fragment template'
        )
    })
    it('rejects a duplicate builtin key', () => {
        const r = hostDefSchema.safeParse({
            ...widgetHost,
            builtin: [...widgetHost.builtin, widgetHost.builtin[0]],
        })
        expect(r.success).toBe(false)
        expect(JSON.stringify(r.error?.issues)).toContain('duplicate built-in key name')
    })
    it('rejects a section with storage other than none', () => {
        const builtin = widgetHost.builtin.map(b =>
            b.key === 'comments' ? { ...b, storage: 'column' } : b
        )
        expect(hostDefSchema.safeParse({ ...widgetHost, builtin }).success).toBe(false)
    })
})

describe('defaultDefinitionFor', () => {
    it('places every builtin on one page in declared order', () => {
        const def = defaultDefinitionFor(widgetHost)
        expect(def.pages).toEqual([{ key: 'main', title: 'Widget' }])
        expect(def.fields.map(f => f.key)).toEqual([
            'name',
            'notes',
            'due',
            'owner',
            'tasks',
            'comments',
        ])
        expect(def.fields.every(f => f.kind === 'builtin' && f.page === 'main')).toBe(true)
        expect(def.fields[0]).toMatchObject({
            required: true,
            label: 'Name',
            width: 'full',
            hidden: false,
        })
    })
})

describe('validateDefinitionForHost', () => {
    const ok = defaultDefinitionFor(widgetHost)
    it('accepts the default definition', () => {
        expect(validateDefinitionForHost(ok, widgetHost)).toEqual([])
    })
    it('refuses a file field for a host with no file storage', () => {
        const file = {
            key: 'scan',
            kind: 'file' as const,
            page: 'main',
            label: 'Scan',
            width: 'full' as const,
            required: false,
            hidden: false,
            multiple: false,
            accept: [],
            maxSizeMb: 10,
        }
        const def = { ...ok, fields: [...ok.fields, file] }
        expect(validateDefinitionForHost(def, widgetHost)).toEqual([])
        const bare = { ...widgetHost, files: undefined }
        expect(validateDefinitionForHost(def, bare)).toEqual([
            {
                path: ['fields', ok.fields.length, 'kind'],
                message: `${widgetHost.label} has no file storage, so it cannot have a File field`,
            },
        ])
        expect(hostAllowsKind(bare, 'file')).toBe(false)
        expect(hostAllowsKind(bare, 'text')).toBe(true)
        expect(hostAllowsKind(widgetHost, 'file')).toBe(true)
    })
    it('refuses a kind of field that the app cannot show yet', () => {
        for (const kind of ['richtext', 'markdown'] as const) {
            const base = { key: 'later', page: 'main', label: 'Later', hidden: false }
            const later = { ...base, kind, width: 'full' as const, required: false }
            const def = { ...ok, fields: [...ok.fields, { ...later, multiple: false }] }
            expect(validateDefinitionForHost(def as typeof ok, widgetHost)).toEqual([
                {
                    path: ['fields', ok.fields.length, 'kind'],
                    message: `${KIND_NAMES[kind]} fields are not available yet`,
                },
            ])
            expect(hostAllowsKind(widgetHost, kind)).toBe(false)
        }
    })
    it('permits a Person field and column only where the host permits persons', () => {
        const base = { page: 'main', width: 'full' as const, required: false, hidden: false }
        const who = { ...base, key: 'who', kind: 'user' as const, label: 'Who', multiple: false }
        const column = { key: 'by', kind: 'user', label: 'By', required: false, hidden: false }
        const crew = { ...base, key: 'crew', kind: 'table', label: 'Crew', columns: [column] }
        const def = { ...ok, fields: [...ok.fields, who, crew] } as typeof ok
        expect(validateDefinitionForHost(def, widgetHost)).toEqual([])
        const noPersons = { ...widgetHost, kinds: ['text' as const, 'table' as const] }
        const at = ok.fields.length
        expect(validateDefinitionForHost(def, noPersons)).toEqual(
            expect.arrayContaining([
                {
                    path: ['fields', at, 'kind'],
                    message: `Person fields are not allowed in ${widgetHost.label}`,
                },
                {
                    path: ['fields', at + 1, 'columns', 0, 'kind'],
                    message: `Person columns are not allowed in ${widgetHost.label}`,
                },
            ])
        )
    })
    it('reports a missing builtin', () => {
        const def = { ...ok, fields: ok.fields.filter(f => f.key !== 'due') }
        expect(validateDefinitionForHost(def, widgetHost)).toEqual([
            { path: ['fields'], message: 'missing built-in field due' },
        ])
    })
    it('reports a custom key that collides with a host column', () => {
        const def = {
            ...ok,
            fields: [
                ...ok.fields,
                {
                    key: 'position',
                    kind: 'text' as const,
                    page: 'main',
                    label: 'P',
                    width: 'full' as const,
                    required: false,
                    hidden: false,
                },
            ],
        }
        expect(validateDefinitionForHost(def, widgetHost)[0]?.message).toBe(
            'position is a column of the record and cannot be a custom field'
        )
    })
    it('reports a hidden required builtin', () => {
        const def = {
            ...ok,
            fields: ok.fields.map(f => (f.key === 'name' ? { ...f, hidden: true } : f)),
        }
        expect(validateDefinitionForHost(def, widgetHost)[0]?.message).toBe(
            'name is required by the record and cannot be hidden'
        )
    })
    it('reports an operator the builtin kind does not support', () => {
        const def = {
            ...ok,
            rules: [
                {
                    key: 'r',
                    match: 'all' as const,
                    when: [{ field: 'due', op: 'contains' as const, value: 'x' }],
                    actions: [{ action: 'hide' as const, field: 'owner' }],
                },
            ],
        }
        expect(validateDefinitionForHost(def, widgetHost)[0]?.message).toBe(
            'contains is not valid for a date field'
        )
    })
    it('reports a builtin ref whose key is not a host builtin', () => {
        const def = {
            ...ok,
            fields: [
                ...ok.fields,
                {
                    key: 'ghost',
                    kind: 'builtin' as const,
                    page: 'main',
                    label: 'G',
                    width: 'full' as const,
                    required: false,
                    hidden: false,
                },
            ],
        }
        expect(validateDefinitionForHost(def, widgetHost)[0]?.message).toBe(
            'ghost is not a built-in field of Widget'
        )
    })
})

describe('hostDefSchema files', () => {
    it('defaults the name and file columns', () => {
        expect(widgetHost.files).toMatchObject({ nameColumn: 'name', fileColumn: 'file' })
        const parsed = hostDefSchema.parse({
            ...widgetHost,
            files: { ...widgetHost.files, nameColumn: 'title', fileColumn: 'blob' },
        })
        expect(parsed.files).toMatchObject({ nameColumn: 'title', fileColumn: 'blob' })
    })
})

describe('resolveFragment', () => {
    it('substitutes record, format and key', () => {
        expect(resolveFragment('widget:{record}:{format}:{key}', 'abc', 'notes', 'md')).toBe(
            'widget:abc:md:notes'
        )
    })
})

describe('host kinds and built-ins', () => {
    const base = {
        key: 'gizmos:note',
        label: 'Note',
        collection: 'gizmos/notes',
        formColumn: 'form',
        fieldsColumn: 'values',
        columns: ['id', 'form', 'values'],
    }

    it('accepts a host with no built-ins', () => {
        expect(hostDefSchema.safeParse({ ...base, builtin: [] }).success).toBe(true)
    })

    it('asks for the address of each collection', () => {
        const files = {
            collection: 'gizmos/files',
            recordColumn: 'note',
            fieldColumn: 'field',
            sizeColumn: 'size',
            uploaderColumn: 'uploaded_by',
        }
        const host = { ...base, builtin: [], files }
        const paths = (input: unknown) =>
            hostDefSchema.safeParse(input).error?.issues.map(i => i.path.join('.')) ?? []
        expect(paths(host)).toEqual([])
        expect(paths({ ...host, collection: 'gizmos_notes' })).toEqual(['collection'])
        expect(paths({ ...host, files: { ...files, collection: 'gizmos_files' } })).toEqual([
            'files.collection',
        ])
    })

    it('rejects a kinds entry that is not a custom kind', () => {
        const r = hostDefSchema.safeParse({ ...base, builtin: [], kinds: ['text', 'nope'] })
        expect(r.success).toBe(false)
    })
})

describe('a text built-in with a maxLength', () => {
    const plaque = {
        key: 'gizmos:plaque',
        label: 'Plaque',
        collection: 'gizmos/plaques',
        formColumn: 'form',
        fieldsColumn: 'fields',
        columns: ['serial', 'lit', 'form', 'fields'],
    }
    const serial = { key: 'serial', label: 'Serial', kind: 'text', storage: 'column' }
    const lit = { key: 'lit', label: 'Lit', kind: 'toggle', storage: 'column' }
    const issuePaths = (builtin: unknown[]) =>
        (hostDefSchema.safeParse({ ...plaque, builtin }).error?.issues ?? []).map(issue =>
            issue.path.join('.')
        )

    it('parses and keeps the limit on a text built-in', () => {
        const parsed = hostDefSchema.parse({
            ...plaque,
            builtin: [{ ...serial, maxLength: 40 }, lit],
        })
        expect(parsed.builtin[0].maxLength).toBe(40)
    })

    it('refuses a maxLength on a toggle built-in at that built-in', () => {
        const r = hostDefSchema.safeParse({
            ...plaque,
            builtin: [serial, { ...lit, maxLength: 40 }],
        })
        expect(r.success).toBe(false)
        expect(r.error?.issues).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    path: ['builtin', 1, 'maxLength'],
                    message: 'maxLength is for a text built-in',
                }),
            ])
        )
    })

    it('refuses a maxLength of 0 and of 10001', () => {
        expect(issuePaths([{ ...serial, maxLength: 0 }])).toContain('builtin.0.maxLength')
        expect(issuePaths([{ ...serial, maxLength: 10001 }])).toContain('builtin.0.maxLength')
    })
})
