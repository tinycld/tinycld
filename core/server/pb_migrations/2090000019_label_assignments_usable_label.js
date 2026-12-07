/// <reference path="../pb_data/types.d.ts" />
// A label assignment applies a label to the caller's own item. Until now the
// rules checked only that the assignment row was the caller's
// (2040000001), so a member who learned the id of another member's personal
// label could still apply it. A personal label is its owner's alone
// (2090000018), so an assignment now also requires the label to be one the
// caller may use: shared (user = "") or their own.
//
// Create reads the new row's label. Update reads the stored label, and, when
// the body moves the assignment to another label, that label too (through an
// aliased @collection join, because a relation cannot be traversed from
// @request.body). Rules are restated as literals; down restores 2040000001's.
const GUARD = '@request.auth.id != ""'
const OWN_ROW = 'user = @request.auth.id'
const USABLE_LABEL = '(label.user = "" || label.user = @request.auth.id)'
const USABLE_NEW_LABEL =
    '(@request.body.label:isset = false || (' +
    '@collection.labels:newlabel.id ?= @request.body.label && ' +
    '(@collection.labels:newlabel.user ?= "" || @collection.labels:newlabel.user ?= @request.auth.id)))'

const CREATE = `${GUARD} && ${OWN_ROW} && ${USABLE_LABEL}`
const UPDATE = `${GUARD} && ${OWN_ROW} && ${USABLE_LABEL} && ${USABLE_NEW_LABEL}`
const BEFORE = `${GUARD} && ${OWN_ROW}`

migrate(
    app => {
        const assignments = app.findCollectionByNameOrId('label_assignments')
        assignments.createRule = CREATE
        assignments.updateRule = UPDATE
        app.save(assignments)
    },
    app => {
        const assignments = app.findCollectionByNameOrId('label_assignments')
        assignments.createRule = BEFORE
        assignments.updateRule = BEFORE
        app.save(assignments)
    }
)
