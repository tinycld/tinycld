// The schema of `widgets` in `use-group-grants.test.ts`. "Access of a user or a group" in `CONVERSION.md` shows its rules.
import {
    and,
    type CollectionDefinition,
    collection,
    defineSchema,
    enumOf,
    eq,
    exists,
    ferrobaseTables,
    or,
    type RowProxy,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const { group_members } = ferrobaseTables

const partFields = {
    title: text({ required: true }),
    owner: relation('users', { required: true, onDelete: 'cascade' }),
}

const accessFields = {
    part: relation('parts', { required: true, onDelete: 'cascade' }),
    user: relation('users', { onDelete: 'cascade' }),
    group_id: relation('user_groups', { onDelete: 'cascade' }),
    role: enumOf(['editor', 'viewer'], { required: true }),
}

const ownsPart = (row: RowProxy<typeof accessFields>) =>
    exists(parts, part => and(eq(part.id, row.part), eq(part.owner, user.id)))

const part_access = collection({
    fields: accessFields,
    indexes: [
        { fields: ['part', 'user'], unique: true },
        { fields: ['part', 'group_id'], unique: true },
    ],
    rules: {
        read: row =>
            or(
                ownsPart(row),
                eq(row.user, user.id),
                exists(group_members, member =>
                    and(eq(member.group_id, row.group_id), eq(member.user, user.id))
                )
            ),
        create: ownsPart,
        update: ownsPart,
        delete: ownsPart,
    },
})

// The rules of the two collections name each other, so TypeScript needs one type
const parts: CollectionDefinition<typeof partFields> = collection({
    fields: partFields,
    rules: {
        read: row =>
            or(
                eq(row.owner, user.id),
                exists(part_access, access =>
                    and(eq(access.part, row.id), eq(access.user, user.id))
                ),
                exists(part_access, access => eq(access.part, row.id), {
                    through: [
                        group_members,
                        (member, access) =>
                            and(eq(member.group_id, access.group_id), eq(member.user, user.id)),
                    ],
                })
            ),
        create: row => eq(row.owner, user.id),
        update: row => eq(row.owner, user.id),
        delete: row => eq(row.owner, user.id),
    },
})

const tags = collection({
    fields: { user: relation('users'), group_id: relation('user_groups') },
    rules: { read: () => and() },
})

export default defineSchema({ parts, part_access, tags })
