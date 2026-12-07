/// <reference path="../pb_data/types.d.ts" />
// 2090000019 let an assignment use a shared label or the caller's own. A
// guest cannot read any label (2090000018's read rule is for non-guest
// members only), yet could still apply a shared label over REST by its id.
// An assignment now also requires a non-guest caller, the same as reading a
// label. Rules are restated as literals; down restores 2090000019's.
const GUARD = '@request.auth.id != ""'
const MEMBER = '@request.auth.role != "guest"'
const OWN_ROW = 'user = @request.auth.id'
const USABLE_LABEL = '(label.user = "" || label.user = @request.auth.id)'
const USABLE_NEW_LABEL =
    '(@request.body.label:isset = false || (' +
    '@collection.labels:newlabel.id ?= @request.body.label && ' +
    '(@collection.labels:newlabel.user ?= "" || @collection.labels:newlabel.user ?= @request.auth.id)))'

const CREATE = `${GUARD} && ${MEMBER} && ${OWN_ROW} && ${USABLE_LABEL}`
const UPDATE = `${GUARD} && ${MEMBER} && ${OWN_ROW} && ${USABLE_LABEL} && ${USABLE_NEW_LABEL}`
const BEFORE_CREATE = `${GUARD} && ${OWN_ROW} && ${USABLE_LABEL}`
const BEFORE_UPDATE = `${GUARD} && ${OWN_ROW} && ${USABLE_LABEL} && ${USABLE_NEW_LABEL}`

migrate(
    app => {
        const assignments = app.findCollectionByNameOrId('label_assignments')
        assignments.createRule = CREATE
        assignments.updateRule = UPDATE
        app.save(assignments)
    },
    app => {
        const assignments = app.findCollectionByNameOrId('label_assignments')
        assignments.createRule = BEFORE_CREATE
        assignments.updateRule = BEFORE_UPDATE
        app.save(assignments)
    }
)
