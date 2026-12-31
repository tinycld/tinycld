# Forms in a package

A package can give a kind of record a form that an owner or an admin can change. Such a kind is a **form host**. The package owns its records, their rows and their screens. Core owns the forms, the builder, the checks and the computed values.

The example is `tests/fixtures/packages/formsstub`: the host Widget, and the host Order with a table. The code of each step is in the recipes of `CONVERSION.md`. This page does not repeat them.

A web form is a host of core. A package has no web form of its own.

## What there is

| Part | Where |
|---|---|
| The declaration of a host | `FormHostDefInput` of `@tinycld/core/shared/lib/forms/host` |
| Server code for a host | `@tinycld/core/server/forms` |
| The hosts and the forms, in the client | `useFormHosts` of `client/lib/forms/use-form-hosts`, `useFormsOfHost` of `client/lib/forms/use-forms-of-host` |
| The components of a host | `FormHostUi` and `FormHostContribution` of `client/lib/forms/host-ui` |
| The renderer and the hooks of a record | `FormRenderer`, `useFormCreate`, `useFormEdit`, `useAutoPatch` of `@tinycld/core/client/ui/forms` |
| The save of a new record with files | `useSaveRecordWithFiles` of `@tinycld/core/client/ui/forms` |
| The builder | Settings, then Forms. A package adds nothing to it |

Core makes the default form of a host when a client or a write first needs it.

## The order of work

1. **The schema.** Each record has a relation to `core/forms` and a JSON column for the custom fields. The rows of a table are in a collection of your package, and so are the rows of the files (see "The files"). A computed column over rows needs a field rule. See "Form hosts" in "Registry registration", "Computed field" and "Package access".
2. **The declaration,** in `shared/`, because the server and the client both read it. See "Form hosts".
3. **The server code.** Give the host to `bindFormHost`, which binds all its hooks. Check the rows of each table with `hostRowProblem`. See "Form hosts". Test that the server refuses a wrong write of a client.
4. **The client slot** `core.formHosts`. See "Form hosts".
5. **The screen of a new record:** `useFormCreate`, `FormRenderer` and one `atomic`. For a host with files, `useSaveRecordWithFiles` makes the `atomic`. See "Form hosts", "Form over a stored row" and "Files of a record with a form".
6. **The screen of a stored record.** See "Edit form of a form host".
7. **The help** of your package, and e2e specs for the screens.

The storage limit counts the files that your package names as a source. See "Storage limit".

## The declaration

`packages/core/shared/lib/forms/host.ts` is the full schema. A built-in is a field that the record itself has.

| Property | Meaning |
|---|---|
| `storage` | `column`: a column of the record. `rows`: rows of your own collection. `none`: a `section`, which stores nothing |
| `kind` | A kind of a custom field, `custom` (your component draws it) or `section` |
| `required` | The record needs it, so no admin can hide it |
| `locked` | An optional built-in that the record depends on. An admin can move and rename it, and cannot hide it |
| `component` | The name of a component in `FormHostUi.components` |
| `maxLength` | The most characters of a text built-in |
| `columns` | The columns of a table |

`kinds` of the host limits the custom field kinds that an admin can add. `layout` gives the pages, widths and rules of the default form.

## Computed values and tables

A `computed` field and a computed column have a formula. A formula is a closed tree, not JSON Logic: a number, `var`, `add`, `sub`, `mul`, `div`, `round`, `min`, `max`, `sumOf` (a column of a table) and `count` (the rows of a table).

- A number is itself, `true` is 1 and each other value is 0. A division by zero is 0.
- A result is rounded half away from zero, at the `decimals` of the field (0 to 6).
- The page and the server use the same code. The server computes each value again at each write, and writes over the value of a client.
- A value that reads a table of your package that the write does not have stays as it was. So does a computed column over rows: the hooks of your rows compute it. A custom table that the write does not have has no rows, so its sum is 0.
- A definition with two formulas that read each other is refused.

The rows of a table of your package are not in the write of the record, so your package checks and computes them. `hostRowProblem` checks only the kind of a row and its required cells. A blank cell is no value, an empty text or only spaces. Your package checks the options of a choice list and the limits of a number itself.

### Columns of a host table

A host column has the properties of a custom column, and some that only a host can set. A custom column that an admin edits drops these.

| Property | Meaning |
|---|---|
| `component` | The component that draws the cell |
| `flex` | The weight of the column on the wide grid, more than 0 and at most 12. The default is 1 |
| `minWidth` | The least width on the wide grid, 1 to 400 px |
| `align` | The position of the header text: `start`, `center` or `end` |

`addOnSubmit` is a property of each column: Enter in that cell of the last row adds a row.

The grid changes to cards below `NARROW_BELOW` of `@tinycld/core/client/ui/forms`, so the least widths, the gaps and the row menu must fit that width. A row that you draw below the grid takes its sizes from `@tinycld/core/client/ui/forms/fields/table-layout`: `TABLE_GRID_GAP`, `FIELD_CELL_BORDER_WIDTH` and `TABLE_ROW_MENU_WIDTH`. The cards do not use `flex`, `minWidth` or `align`.

### Row kinds

A table can have `rowKinds`, such as an item line and a description line. A row stores its kind in its `kind` cell, so the collection of the rows needs that column. It draws and checks only the columns of its kind.

| Property of a kind | Meaning |
|---|---|
| `key`, `label`, `addLabel` | The name, and the label of the action that adds a row |
| `columns` | The columns that a row of this kind draws, in order |
| `required` | Columns that this kind must fill, in addition to the `required` of each column |
| `span` | The one cell of the kind takes the full row |
| `columnAt` | A column of this kind, and the column of the first kind in whose position it draws |
| `shortcut` | The keys that add a row of this kind below the row with the focus |

A hidden, toggle or computed column is never required.

### Keys of a table

`rowShortcuts` gives the table the keys that move, duplicate and remove a row. `insertShortcuts` names keys that your screen binds itself for "Insert line above" and "Insert line below": the row menu only shows them. `FormHostUi.canRemoveRow` keeps a row that other records name.

## What a package reads on the server

All of these are in `@tinycld/core/server/forms`.

- `ensureDefaultForm(db, host)`: the id of the default form, which it makes when there is none. `db` must be a transaction.
- `hostRecordFiles(db, host, recordId)`: the files of the file fields of one record. See "The files".
- `publicFormDefinition(db, formId)`: the form of a record, for a share page. Call it in your public route with `ctx.admin.db`, only after your check of the link, and only with the form of the shared record. It gives `null` for no such form, a host that is not installed and a form that cannot be read. See "Share links" for the route.

## The files

A host with `files` names the collection that keeps one row for each file of a file field, and the columns of that row. `bindFormHost` checks the files, `FormRenderer` shows them on a stored record, and `useSaveRecordWithFiles` saves them with a new record. A host with no `files` cannot have a File field. See `formsstub` and "Files of a record with a form" in `CONVERSION.md`.

For a host with files, a `beforeCommit` hook of yours that writes the record comes before `bindFormHost`.

Rich text and Markdown fields are not built yet. No custom field has these kinds. Do not declare a built-in of these kinds: the form shows "This field is not available yet." for it.

## Persons

A form has a Person field (one person, or a list) and a table can have a Person column (one person in a cell). A host with no `kinds` permits both. A host with `kinds` permits both only with `'user'` in the list. A form that a visitor without an account gets must have `kinds` without `'user'`, as the web form host does.

A built-in Person field is a `kind: 'user'` entry on a column of your record. Declare that column as `relation('users', { onDelete: 'setNull' })`, or with `multiple` for a list. The same applies to a `user` column of a table whose rows are records of your collection: the client writes it as any other cell, so the relation and the rules of your collection are what check it. For custom fields and custom tables, core checks each new person at a write.

The list of a picker comes from `usePersons()`. The name of a chosen person comes from `users`, so a person who left keeps the name.

## Limits

The time of a `before` hook sets these limits. The constants are in `packages/core/shared/internal/lib/forms/`: `definition-size.ts` (the size of a form) and `record-size.ts` (the custom fields of a record). The builder, the form of a record and the hooks use them. A package does not check them itself.
