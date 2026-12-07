/// <reference path="../pb_data/types.d.ts" />
// A label is personal (user = its owner) or shared with the whole organization
// (user = ""). 1870000000 gave every rule to any signed-in non-guest, so any
// member could read every other member's personal labels and rename or delete
// them, and could rename or delete a shared label for everybody.
//
// Now:
//   - a personal label is its owner's alone: only they see, change or delete it;
//   - a shared label is read (and applied) by every non-guest member, but only
//     an owner or admin creates, renames or deletes one, because a change
//     reaches everybody's items;
//   - nobody moves a label between personal and shared by an update.
//
// The same shape as classifier_labels (2090000013), whose org rows point at
// shared labels. Rules are restated as literals; down restores 1870000000's.
const SIGNED_IN = '@request.auth.id != "" && @request.auth.disabled != true'
const MEMBER = `${SIGNED_IN} && @request.auth.role != "guest"`
const ADMIN = `${SIGNED_IN} && (@request.auth.role = "owner" || @request.auth.role = "admin")`

const READ = `${MEMBER} && (user = "" || user = @request.auth.id)`
const CREATE = `(${ADMIN} && @request.body.user = "") || (${MEMBER} && @request.body.user = @request.auth.id)`
const MANAGE = `(${ADMIN} && user = "") || (${MEMBER} && user = @request.auth.id)`
const UPDATE = `(${MANAGE}) && (@request.body.user:isset = false || @request.body.user = user)`

const BEFORE = '@request.auth.id != "" && @request.auth.role != "guest"'

migrate(
    app => {
        const labels = app.findCollectionByNameOrId('labels')
        labels.listRule = READ
        labels.viewRule = READ
        labels.createRule = CREATE
        labels.updateRule = UPDATE
        labels.deleteRule = MANAGE
        app.save(labels)
    },
    app => {
        const labels = app.findCollectionByNameOrId('labels')
        labels.listRule = BEFORE
        labels.viewRule = BEFORE
        labels.createRule = BEFORE
        labels.updateRule = BEFORE
        labels.deleteRule = BEFORE
        app.save(labels)
    }
)
