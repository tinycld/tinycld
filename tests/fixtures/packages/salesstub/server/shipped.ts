// The reports that the package ships, over the parts of a definition that the specs cover. A definition is the JSON
// text that a saved report holds.
import type { ShippedReport } from '@tinycld/core/server/reports/registry'

// The same day a year before the as-of day
const PRIOR_DAY = `{"op": "addMonths", "args": [{"param": "asOf"}, {"value": -12}]}`

// The cost of the sales of the reader on or before a day (a node)
const costTo = (
    day: string
) => `{"op": "coalesce", "args": [{"op": "lookup", "source": "salesstub.sales",
    "where": {"op": "lte", "args": [{"path": [{"field": "day"}]}, ${day}]},
    "value": {"path": [{"field": "cost"}]}, "pick": "sum"}, {"value": 0}]}`

// The sales of a team before the first day of the period, where its running balance starts. It is 0 with no such sale,
// and on All dates, whose start has no value
const TEAM_OPENING = `{"op": "coalesce", "args": [{"op": "lookup", "source": "salesstub.sales",
    "where": {"op": "and", "args": [
        {"op": "eq", "args": [{"path": [{"link": "team"}]}, {"record": "byTeam", "path": [{"field": "id"}]}]},
        {"op": "lt", "args": [{"path": [{"field": "day"}]}, {"param": "period", "bound": "from"}]}]},
    "value": {"path": [{"field": "amount"}]}, "pick": "sum"}, {"value": 0}]}`

// The screens of the package that a detail row opens
const SALE_OPEN = `{"op": "concat", "args": [{"value": "salesstub/sale/"}, {"path": [{"field": "id"}]}]}`
const PANEL_OPEN = `{"op": "concat", "args": [{"value": "salesstub/panel/"}, {"path": [{"field": "id"}]}]}`

type Head = Omit<ShippedReport, 'key' | 'spec' | 'revision'> & { revision?: number }

const report = (key: string, head: Head, spec: string): ShippedReport => ({
    key: `salesstub.${key}`,
    revision: 1,
    ...head,
    spec: JSON.parse(spec),
})

export const shippedReports: readonly ShippedReport[] = [
    // Over the calendar year: its basis line prints the chosen option, and its header line a value that the run looks up
    report(
        'calendar_year',
        { title: 'Stub calendar year', description: 'Each sale of a calendar year.' },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisCalendarYear"}},
                {"id": "basis", "type": "choice", "label": "Basis", "default": "accrual", "header": "{label} basis",
                    "options": [{"value": "accrual", "label": "Accrual"}, {"value": "cash", "label": "Cash"}]}
            ],
            "header": [
                {"text": "Stub floor: {value}", "value": {"op": "lookup", "source": "salesstub.floors",
                    "value": {"path": [{"field": "floor"}]}, "pick": "min"}}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "day", "label": "Day", "path": [{"field": "day"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}]}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "sort": [{"col": "day"}, {"col": "customer"}]
        }`
    ),
    // Its filter matches no sale, so it always shows its own empty text
    report(
        'empty_text',
        {
            title: 'Stub empty text',
            description: 'A report with its own text when nothing matches.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "emptyText": "No stub sales to show",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisCalendarYear"}}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}]}
            ],
            "filter": {"op": "and", "args": [
                {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
                {"op": "eq", "args": [{"path": [{"field": "customer"}]}, {"value": "No customer has this name"}]}
            ]}
        }`
    ),
    // Its formula uses `if`, which the builder cannot edit
    report(
        'larger_side',
        {
            title: 'Stub larger side',
            description: "Each sale's amount or cost, whichever is larger.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "columns": [
                {"id": "customer", "path": [{"field": "customer"}]},
                {"id": "amount", "path": [{"field": "amount"}]},
                {"id": "cost", "path": [{"field": "cost"}]},
                {"id": "larger", "label": "Larger", "formula": {"op": "if", "args": [
                    {"op": "gt", "args": [{"col": "amount"}, {"col": "cost"}]},
                    {"col": "amount"},
                    {"col": "cost"}
                ]}}
            ]
        }`
    ),
    // Not published. A record group with a label, a total of the rows shown, a sort formula, a detail label, a filter on a
    // day, and a choice from a source in groups by region
    report(
        'team_totals',
        {
            title: 'Stub team totals',
            revision: 3,
            unpublished: true,
            description: "Each team's sales booked on or before a day.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "asOf", "type": "asOf", "label": "As of", "default": {"preset": "today"}},
                {"id": "teams", "type": "choice", "label": "Teams", "multiple": true, "header": "Teams: {label}",
                 "optionsFrom": {"source": "salesstub.teams", "value": [{"field": "id"}], "label": [{"field": "name"}], "group": [{"field": "region"}], "groupLabel": "All {group} teams"}}
            ],
            "columns": [
                {"id": "team", "label": "Team", "path": [{"link": "team"}]},
                {"id": "region", "label": "Region", "formula": {"record": "byTeam", "path": [{"field": "region"}]}},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}], "aggregate": "sum", "total": "rows"}
            ],
            "filter": {"op": "and", "args": [
                {"op": "lte", "args": [{"path": [{"field": "booked"}]}, {"param": "asOf"}]},
                {"op": "in", "args": [{"path": [{"link": "team"}]}, {"param": "teams"}]}
            ]},
            "groups": [{"id": "byTeam", "col": "team", "label": {"record": "byTeam", "path": [{"field": "name"}]}}],
            "sort": [{"formula": {"record": "byTeam", "path": [{"field": "name"}]}}],
            "detail": {"label": {"op": "concat", "args": [{"path": [{"field": "customer"}]}, {"value": " · "}, {"path": [{"field": "booked"}]}]}}
        }`
    ),
    // Not published. An opening row for each team, a running balance from it, a rollup on the total row, a lookup that
    // reads the day and the team of its row, and a layout for a tablet
    report(
        'team_balance',
        {
            title: 'Stub team balance',
            unpublished: true,
            description: "Each team's sales with a running balance from before the period.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisFiscalYear"}},
                {"id": "teams", "type": "choice", "label": "Teams", "multiple": true,
                 "optionsFrom": {"source": "salesstub.teams", "value": [{"field": "id"}], "label": [{"field": "name"}]}}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "team", "label": "Team", "path": [{"link": "team"}], "detail": "blank"},
                {"id": "day", "label": "Day", "path": [{"field": "day"}]},
                {"id": "status", "label": "Status", "path": [{"field": "status"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}], "aggregate": "sum"},
                {"id": "cost", "label": "Cost", "path": [{"field": "cost"}], "aggregate": "sum"},
                {"id": "quantity", "label": "Quantity", "path": [{"field": "quantity"}], "aggregate": "sum"},
                {"id": "sameDay", "label": "Same day", "formula": {"op": "lookup", "source": "salesstub.sales",
                    "where": {"op": "and", "args": [
                        {"op": "eq", "args": [{"path": [{"link": "team"}]}, {"outer": [{"link": "team"}]}]},
                        {"op": "eq", "args": [{"path": [{"field": "day"}]}, {"outer": [{"field": "day"}]}]}]},
                    "value": {"path": [{"field": "id"}]}, "pick": "count"}},
                {"id": "balance", "label": "Balance",
                    "formula": {"op": "add", "args": [${TEAM_OPENING}, {"op": "runningSum", "args": [{"path": [{"field": "amount"}]}]}]},
                    "rollup": {"op": "add", "args": [${TEAM_OPENING}, {"op": "coalesce", "args": [{"op": "sum", "args": [{"path": [{"field": "amount"}]}]}, {"value": 0}]}]}}
            ],
            "filter": {"op": "and", "args": [
                {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
                {"op": "in", "args": [{"path": [{"link": "team"}]}, {"param": "teams"}]}
            ]},
            "groups": [{"id": "byTeam", "col": "team", "open": true, "subtotals": true,
                "label": {"record": "byTeam", "path": [{"field": "name"}]},
                "opening": {"label": "Before the period", "cells": {"balance": ${TEAM_OPENING}}}}],
            "sort": [{"col": "day"}, {"col": "customer"}],
            "display": {"layouts": [{"width": "tablet", "tracks": 12, "cells": [
                {"col": "customer", "line": 1, "span": 4},
                {"col": "day", "line": 1, "span": 2},
                {"col": "status", "line": 1, "span": 2},
                {"col": "amount", "line": 1, "span": 2},
                {"col": "balance", "line": 1, "span": 2},
                {"col": "cost", "line": 2, "span": 4},
                {"col": "quantity", "line": 2, "span": 4},
                {"col": "sameDay", "line": 2, "span": 4}
            ]}]}
        }`
    ),
    // Sections by a hidden status column, a skipped region level and a skipped desk level, headings that name the as-of
    // day and the same day a year before, a row in a section with its own cell for each column, derived columns, and a
    // phone layout with no percent
    report(
        'statement',
        {
            title: 'Stub statement',
            description: 'Sales on a day beside the same day a year earlier, by status.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [{"id": "asOf", "type": "asOf", "label": "As of", "default": {"preset": "today"}}],
            "columns": [
                {"id": "team", "label": "Team", "path": [{"link": "team"}]},
                {"id": "current", "label": "Current", "heading": {"param": "asOf"},
                 "formula": {"op": "coalesce", "args": [{"op": "sum", "args": [{"op": "if", "args": [
                    {"op": "lte", "args": [{"path": [{"field": "day"}]}, {"param": "asOf"}]}, {"path": [{"field": "amount"}]}, {"value": null}]}]}, {"value": 0}]}},
                {"id": "prior", "label": "Prior year", "heading": ${PRIOR_DAY},
                 "formula": {"op": "coalesce", "args": [{"op": "sum", "args": [{"op": "if", "args": [
                    {"op": "lte", "args": [{"path": [{"field": "day"}]}, ${PRIOR_DAY}]}, {"path": [{"field": "amount"}]}, {"value": null}]}]}, {"value": 0}]}},
                {"id": "change", "label": "Change", "formula": {"op": "sub", "args": [{"col": "current"}, {"col": "prior"}]}},
                {"id": "pct", "label": "% change", "format": "percent", "formula": {"op": "if", "args": [
                    {"op": "eq", "args": [{"col": "prior"}, {"value": 0}]}, {"value": null},
                    {"op": "mul", "args": [{"op": "div", "scale": 4, "args": [{"col": "change"},
                        {"op": "max", "args": [{"col": "prior"}, {"op": "sub", "args": [{"value": 0}, {"col": "prior"}]}]}]}, {"value": 100}]}]}},
                {"id": "side", "hidden": true, "path": [{"field": "status"}]},
                {"id": "cls", "hidden": true, "formula": {"op": "case", "args": [
                    {"op": "eq", "args": [{"path": [{"link": "team"}, {"field": "region"}]}, {"value": "north"}]}, {"value": 1},
                    {"op": "eq", "args": [{"path": [{"link": "team"}, {"field": "region"}]}, {"value": "south"}]}, {"value": 2},
                    {"value": null}]}},
                {"id": "knd", "hidden": true, "formula": {"op": "if", "args": [
                    {"op": "eq", "args": [{"path": [{"link": "team"}, {"field": "region"}]}, {"value": "south"}]}, {"value": 1}, {"value": null}]}}
            ],
            "groups": [
                {"id": "section", "col": "side", "open": true, "subtotals": true},
                {"id": "region", "col": "cls", "blank": "skip", "hideEmpty": true, "open": true, "subtotals": true,
                 "label": {"op": "case", "args": [{"op": "eq", "args": [{"col": "cls"}, {"value": 1}]}, {"value": "North"}, {"value": "South"}]}},
                {"id": "desk", "col": "knd", "blank": "skip", "hideEmpty": true, "open": true, "subtotals": true,
                 "label": {"value": "Southern desks"}},
                {"id": "byTeam", "col": "team", "label": {"record": "byTeam", "path": [{"field": "name"}]},
                 "having": {"op": "or", "args": [{"op": "ne", "args": [{"col": "current"}, {"value": 0}]}, {"op": "ne", "args": [{"col": "prior"}, {"value": 0}]}]}}
            ],
            "layout": [
                {"section": "open", "title": "Open sales", "key": "open"},
                {"section": "paid", "title": "Paid sales", "key": "paid"},
                {"row": "adjust", "label": "Adjustments", "within": "paid", "cells": {
                    "current": ${costTo('{"param": "asOf"}')},
                    "prior": ${costTo(PRIOR_DAY)}}},
                {"row": "all", "label": "All sales", "formula": {"op": "add", "args": [{"subtotal": "open"}, {"subtotal": "paid"}]}}
            ],
            "sort": [{"col": "cls"}, {"col": "knd"}, {"formula": {"record": "byTeam", "path": [{"field": "name"}]}}],
            "display": {
                "columns": {"team": {"minWidth": "12ch"}, "current": {"minWidth": "max-content"}, "prior": {"minWidth": "max-content"},
                    "change": {"minWidth": "max-content"}, "pct": {"minWidth": "max-content"}},
                "layouts": [
                    {"width": "mobile", "tracks": 3, "cells": [{"col": "team", "line": 1, "span": 3},
                        {"col": "current", "line": 2}, {"col": "prior", "line": 2}, {"col": "change", "line": 2}]},
                    {"width": "tablet", "minWidth": "600px", "tracks": 4, "cells": [{"col": "team", "line": 1, "span": 4},
                        {"col": "current", "line": 2}, {"col": "prior", "line": 2}, {"col": "change", "line": 2}, {"col": "pct", "line": 2}]}
                ]
            }
        }`
    ),
    // A percent of a section, each customer under its section, and a computed row. The period and the basis filter nothing:
    // they give the lines of the document header
    report(
        'period_statement',
        {
            title: 'Stub period statement',
            revision: 2,
            description: "Each customer's sales by status, as a share of the open sales.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisFiscalYear"}},
                {"id": "basis", "type": "choice", "label": "Basis", "default": "accrual", "header": "{label} basis",
                    "options": [{"value": "accrual", "label": "Accrual"}, {"value": "cash", "label": "Cash"}]}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}], "aggregate": "sum"},
                {"id": "share", "label": "% of open", "formula": {"op": "percentOfSection", "args": [{"col": "amount"}], "subtotal": "open", "scale": 1}},
                {"id": "side", "hidden": true, "path": [{"field": "status"}]}
            ],
            "groups": [
                {"id": "section", "col": "side", "open": true, "subtotals": true},
                {"id": "byCustomer", "col": "customer"}
            ],
            "layout": [
                {"section": "open", "title": "Open sales", "key": "open"},
                {"section": "paid", "title": "Paid sales", "key": "paid"},
                {"row": "all", "label": "All sales", "formula": {"op": "add", "args": [{"subtotal": "open"}, {"subtotal": "paid"}]}}
            ],
            "sort": [{"col": "customer"}]
        }`
    ),
    // A month pivot over each month of the period, with the total of each customer after the months
    report(
        'period_pivot',
        {
            title: 'Stub period pivot',
            description: "Each customer's sales in every month of a period.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [{"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisFiscalYear"}}],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "amount", "label": "Total", "path": [{"field": "amount"}], "aggregate": "sum"}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "groups": [{"id": "byCustomer", "col": "customer"}],
            "pivot": {"path": [{"field": "day"}], "bucket": "month", "cell": "amount", "range": "period", "order": "spec"}
        }`
    ),
    // The target of the drills. Not published, so the figures of a member stay plain. Its rows open the sale screen, and
    // below 600 px they wrap
    report(
        'drill_target',
        {
            title: 'Stub sales by team',
            unpublished: true,
            description: "Each team's sales in a period, line by line.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisMonthToDate"}},
                {"id": "teams", "type": "choice", "label": "Teams", "multiple": true,
                 "optionsFrom": {"source": "salesstub.teams", "value": [{"field": "id"}], "label": [{"field": "name"}], "group": [{"field": "region"}], "groupLabel": "All {group} teams"}}
            ],
            "columns": [
                {"id": "team", "label": "Team", "path": [{"link": "team"}]},
                {"id": "day", "label": "Day", "path": [{"field": "day"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}], "aggregate": "sum"}
            ],
            "filter": {"op": "and", "args": [
                {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
                {"op": "in", "args": [{"path": [{"link": "team"}]}, {"param": "teams"}]}
            ]},
            "groups": [{"id": "byTeam", "col": "team", "open": true, "subtotals": true,
                "label": {"record": "byTeam", "path": [{"field": "name"}]}}],
            "sort": [{"col": "day"}],
            "detail": {"label": {"path": [{"field": "customer"}]}, "open": ${SALE_OPEN}},
            "display": {
                "oneLine": {"minWidth": "600px"},
                "layouts": [{"width": "mobile", "tracks": 2, "cells": [
                    {"col": "team", "line": 1, "span": 2},
                    {"col": "day", "line": 2},
                    {"col": "amount", "line": 2}
                ]}]
            }
        }`
    ),
    // Sales by region, then team. An amount opens the target with the group as its filter, and with the period of the run
    report(
        'drilled',
        {
            title: 'Stub drilled sales',
            description: 'Sales by region and team; an amount opens the sales behind it.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [{"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisFiscalYear"}}],
            "columns": [
                {"id": "team", "label": "Team", "path": [{"link": "team"}]},
                {"id": "region", "hidden": true, "path": [{"link": "team"}, {"field": "region"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}], "aggregate": "sum",
                 "drill": {"report": "salesstub.drill_target", "levels": {
                    "byRegion": {"period": {"param": "period"}, "teams": {"group": {"groupKey": "byRegion"}}},
                    "byTeam": {"period": {"param": "period"}, "teams": {"record": "byTeam", "path": [{"field": "id"}]}}}}}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "groups": [
                {"id": "byRegion", "col": "region", "open": true, "subtotals": true,
                 "label": {"op": "case", "args": [
                    {"op": "eq", "args": [{"col": "region"}, {"value": "north"}]}, {"value": "North"},
                    {"op": "eq", "args": [{"col": "region"}, {"value": "south"}]}, {"value": "South"},
                    {"value": "East"}]}},
                {"id": "byTeam", "col": "team", "label": {"record": "byTeam", "path": [{"field": "name"}]}}
            ],
            "sort": [{"formula": {"record": "byTeam", "path": [{"field": "name"}]}}]
        }`
    ),
    // A month pivot of the sales of each team. A month cell opens the target for that month inside the period, the total of
    // a team for the whole period
    report(
        'drilled_pivot',
        {
            title: 'Stub drilled by month',
            description: "Each team's sales in every month; a month opens its sales.",
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [{"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisFiscalYear"}}],
            "columns": [
                {"id": "team", "label": "Team", "path": [{"link": "team"}]},
                {"id": "amount", "label": "Total", "path": [{"field": "amount"}], "aggregate": "sum",
                 "drill": {"report": "salesstub.drill_target",
                    "levels": {"byTeam": {"period": {"param": "period"}, "teams": {"record": "byTeam", "path": [{"field": "id"}]}}},
                    "pivotCells": {"period": {"range": {"from": {"pivotBound": "from"}, "to": {"pivotBound": "to"}}}}}}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "groups": [{"id": "byTeam", "col": "team", "label": {"record": "byTeam", "path": [{"field": "name"}]}}],
            "pivot": {"path": [{"field": "day"}], "bucket": "month", "cell": "amount", "range": "period", "order": "spec"}
        }`
    ),
    // Over the date-time `created`: its period compares instants in the zone of the reader, and a row opens the record panel
    report(
        'by_time',
        {
            title: 'Stub sales by time',
            description: 'Each sale in a period with the time it was entered.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [{"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisMonth"}}],
            "columns": [
                {"id": "created", "label": "Created", "path": [{"field": "created"}]},
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}]}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "created"}]}, {"param": "period"}]},
            "sort": [{"col": "created", "dir": "desc"}, {"formula": {"path": [{"field": "id"}]}}],
            "detail": {"label": {"path": [{"field": "created"}]}, "open": ${PANEL_OPEN}}
        }`
    ),
    // A tone of a cell, a view that changes the columns, a write-in column and a natural order key
    report(
        'stock_count',
        {
            title: 'Stub stock count',
            description: 'Each sale with its amount in a tone, or a count sheet.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisCalendarYear"}},
                {"id": "view", "type": "choice", "label": "View", "default": "status",
                    "options": [{"value": "status", "label": "Stock status"}, {"value": "count", "label": "Count sheet"}]},
                {"id": "order", "type": "choice", "label": "Order", "default": "text",
                    "options": [{"value": "text", "label": "As text"}, {"value": "natural", "label": "Natural"}]}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}],
                 "tone": {"when": {"op": "lt", "args": [{"path": [{"field": "amount"}]}, {"value": 0}]}, "tone": "warning"},
                 "showWhen": {"op": "ne", "args": [{"param": "view"}, {"value": "count"}]}},
                {"id": "cost", "label": "Cost", "path": [{"field": "cost"}],
                 "showWhen": {"op": "ne", "args": [{"param": "view"}, {"value": "count"}]}},
                {"id": "counted", "label": "Counted", "writeIn": true,
                 "showWhen": {"op": "eq", "args": [{"param": "view"}, {"value": "count"}]}}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "sort": [{"formula": {"op": "if", "args": [
                {"op": "eq", "args": [{"param": "order"}, {"value": "natural"}]},
                {"op": "natural", "args": [{"path": [{"field": "customer"}]}]},
                {"path": [{"field": "customer"}]}]}}],
            "display": {"oneLine": {"minWidth": "600px"}, "layouts": [{"width": "mobile", "tracks": 2, "cells": [
                {"col": "customer", "line": 1, "span": 2}, {"col": "amount", "line": 2}, {"col": "cost", "line": 2},
                {"col": "counted", "line": 3, "span": 2}]}]}
        }`
    ),
    // A sort from the heading of a natural column, and a natural list of options. Its own sort is by amount
    report(
        'natural_order',
        {
            title: 'Stub natural order',
            description: 'Each sale, with a natural customer sort and team list.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisCalendarYear"}},
                {"id": "teams", "type": "choice", "label": "Teams", "multiple": true,
                 "optionsFrom": {"source": "salesstub.teams", "value": [{"field": "id"}], "label": [{"field": "name"}], "natural": true}}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}], "natural": true},
                {"id": "team", "label": "Team", "path": [{"link": "team"}, {"field": "name"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}]}
            ],
            "filter": {"op": "and", "args": [
                {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
                {"op": "in", "args": [{"path": [{"link": "team"}]}, {"param": "teams"}]}
            ]},
            "sort": [{"col": "amount"}],
            "display": {"oneLine": {"minWidth": "600px"}}
        }`
    ),
    // A blank text on a natural column: a sale with quantity 0 has no bin. Its phone layout puts Bin alone on line 2
    report(
        'blank_bin',
        { title: 'Stub blank bin', description: 'Each sale with its bin, or No bin.' },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisCalendarYear"}}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "bin", "label": "Bin", "natural": true, "blankText": "No bin",
                 "formula": {"op": "if", "args": [
                    {"op": "gt", "args": [{"path": [{"field": "quantity"}]}, {"value": 0}]},
                    {"path": [{"field": "customer"}]}, {"value": null}]}},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}]}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "sort": [{"col": "amount"}],
            "display": {"oneLine": {"minWidth": "600px"}, "layouts": [{"width": "mobile", "tracks": 2, "cells": [
                {"col": "customer", "line": 1, "span": 2}, {"col": "bin", "line": 2, "span": 2},
                {"col": "amount", "line": 3, "span": 2}]}]}
        }`
    ),
    // Its Team column has a maximum width in the tablet arrangement only
    report(
        'cell_cap',
        {
            title: 'Stub cell cap',
            description: 'Each sale with its team, capped on a tablet only.',
        },
        `{
            "version": 4,
            "source": "salesstub.sales",
            "params": [
                {"id": "period", "type": "dateRange", "label": "Period", "default": {"preset": "thisCalendarYear"}}
            ],
            "columns": [
                {"id": "customer", "label": "Customer", "path": [{"field": "customer"}]},
                {"id": "team", "label": "Team", "path": [{"link": "team"}, {"field": "name"}]},
                {"id": "amount", "label": "Amount", "path": [{"field": "amount"}]}
            ],
            "filter": {"op": "between", "args": [{"path": [{"field": "day"}]}, {"param": "period"}]},
            "sort": [{"col": "customer"}],
            "display": {
                "oneLine": {"minWidth": "1200px"},
                "columns": {"team": {"whiteSpace": "normal", "lineClamp": 2, "textOverflow": "ellipsis"}},
                "layouts": [
                    {"width": "desktop", "minWidth": "900px", "tracks": 12, "cells": [
                        {"col": "customer", "line": 1, "span": 6}, {"col": "team", "line": 1, "span": 4},
                        {"col": "amount", "line": 1, "span": 2}]},
                    {"width": "tablet", "minWidth": "600px", "tracks": 12, "cells": [
                        {"col": "customer", "line": 1, "span": 6}, {"col": "team", "line": 1, "span": 2, "maxWidth": "93px"},
                        {"col": "amount", "line": 1, "span": 4}]},
                    {"width": "mobile", "tracks": 2, "cells": [
                        {"col": "customer", "line": 1, "span": 2}, {"col": "team", "line": 2, "span": 2},
                        {"col": "amount", "line": 3, "span": 2}]}
                ]
            }
        }`
    ),
]
