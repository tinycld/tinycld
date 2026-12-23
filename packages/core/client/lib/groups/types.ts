// What the access table of a package must have for `useGroupGrants` and `GroupShareSection`. The other fields of its rows
// do not matter here.

/** A row is for a user or for a group: the other field is null. */
export interface GroupGrantRow<Role extends string = string> {
    id: string
    user: string | null
    group_id: string | null
    role: Role
}

/** A grant to a group as core makes it. `buildRow` of the package adds its own fields, such as the shared record. */
export interface NewGroupGrant<Role extends string> {
    id: string
    user: null
    group_id: string
    role: Role
}

export interface GroupRoleOption<Role extends string> {
    value: Role
    label: string
}

export interface GroupGrant<Role extends string> {
    grantId: string
    groupId: string
    role: Role
}
