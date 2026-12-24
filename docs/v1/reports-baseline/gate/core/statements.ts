// The recorded statements of the Go engine in the language of `read.sql`. A script wrote them.
// Only these parts changed: the names that start with `__` (now `z_`), the backticks, the tables (now `read.table`),
// and each limit and constant (now a bound value).
import type { Fragment, Read } from 'ferrobase:server'

const NO_NAME = '(no name)'
const TONE_LIMIT = 2500

export interface Run {
    from?: string
    to?: string
    /** The ids of the accounts, as JSON */
    accounts?: string
    limit: number
}

const tables = (
    read: Read
) => read.sql`WITH r0 AS (SELECT * FROM ${read.table('zoo/ledger_lines')}),
r1 AS (SELECT * FROM ${read.table('zoo/ledger_entries')}),
r2 AS (SELECT * FROM ${read.table('zoo/ledger_accounts')}),`

function filterOf(read: Read, { from, to = '', accounts }: Run) {
    if (from === undefined) return read.sql` `
    if (accounts === undefined) {
        return read.sql`WHERE t1.date >= ${from} AND t1.date <= (${to} || x'ff') AND ((t1.posted IS ${1}) AND (substr(NULLIF(substr(t1.date, 1, 10), ''), 1, 10) >= ${from} AND substr(NULLIF(substr(t1.date, 1, 10), ''), 1, 10) <= ${to}))`
    }
    return read.sql`WHERE t1.date >= ${from} AND t1.date <= (${to} || x'ff') AND t1.account IN (SELECT +value FROM json_each(${accounts})) AND ((t1.posted IS ${1}) AND (substr(NULLIF(substr(t1.date, 1, 10), ''), 1, 10) >= ${from} AND substr(NULLIF(substr(t1.date, 1, 10), ''), 1, 10) <= ${to}) AND (NULLIF(t1.account, '') IN (SELECT +value FROM json_each(${accounts}))))`
}

/** The groups and the total. */
export function groupStatement(read: Read, run: Run): Fragment {
    const { limit } = run
    const filter = filterOf(read, run)
    return read.sql`${tables(read)}
w AS MATERIALIZED (SELECT t1.id AS z_id, NULLIF(t1.account, '') AS c0, NULLIF(substr(t1.date, 1, 10), '') AS c1, NULLIF(t1.entry, '') AS c2, t2.memo AS c3, NULLIF(t3.type, '') AS c4, t1.position AS c5, t1.posted AS c6, t1.debit AS c7, t1.currency AS ck0, t1.credit AS c8, NULLIF(t1.account, '') AS k0, t1.debit AS h12, t1.credit AS h13
FROM r0 t1
LEFT JOIN r1 t2 ON t2.id = t1.entry
LEFT JOIN r2 t3 ON t3.id = t1.account
${filter}),
a0 AS (SELECT ck0, COALESCE(sum(w.c7), 0) AS x7, COALESCE(sum(w.c8), 0) AS x8, COALESCE(sum((COALESCE(w.h12, 0) - COALESCE(w.h13, 0))), 0) AS y2, count(*) AS z_n FROM w GROUP BY ck0),
o0 AS (SELECT 0 AS z_level, NULL AS z_row, NULL AS k0, a.ck0 AS ck0, NULL AS v0, NULL AS v1, NULL AS v2, NULL AS v3, NULL AS v4, NULL AS v5, NULL AS v6, a.x7 AS v7, a.x8 AS v8, a.y2 AS v9, NULL AS v10, NULL AS vl0, ROW_NUMBER() OVER (PARTITION BY a.ck0 ORDER BY 1) AS z_ord, 1 AS z_own, NULL AS z_label, NULL AS z_labelcur, a.z_n AS z_n, NULL AS z_kids, 0 AS z_inline, 0 AS z_muted FROM a0 a),
a1 AS (SELECT k0, ck0, COALESCE(sum(w.c7), 0) AS x7, COALESCE(sum(w.c8), 0) AS x8, COALESCE(sum((COALESCE(w.h12, 0) - COALESCE(w.h13, 0))), 0) AS y2, count(*) AS z_n FROM w GROUP BY k0, ck0),
gr1 AS (SELECT * FROM (SELECT a.*, t4.full_name AS rc0, t4.number AS rc1 FROM a1 a LEFT JOIN r2 t4 ON t4.id IS a.k0) a),
o1 AS MATERIALIZED (SELECT 1 AS z_level, NULL AS z_row, a.k0 AS k0, a.ck0 AS ck0, a.k0 AS v0, NULL AS v1, NULL AS v2, NULL AS v3, NULL AS v4, NULL AS v5, NULL AS v6, a.x7 AS v7, a.x8 AS v8, a.y2 AS v9, NULL AS v10, a.wh0 AS vl0, ROW_NUMBER() OVER (PARTITION BY a.ck0 ORDER BY (a.rc1 IS NULL), a.rc1, (a.rc0 IS NULL), a.rc0, (a.k0 IS NULL), a.k0) AS z_ord, 1 AS z_own, a.rc0 AS z_label, NULL AS z_labelcur, a.z_n AS z_n, NULL AS z_kids, 0 AS z_inline, 0 AS z_muted, (a.rc1 IS NULL) AS z_s1_0, a.rc1 AS z_s1_1, (a.rc0 IS NULL) AS z_s1_2, a.rc0 AS z_s1_3, (a.k0 IS NULL) AS z_s1_4, a.k0 AS z_s1_5 FROM (SELECT a.*, (SELECT COALESCE(NULLIF(t5.full_name, ''), ${NO_NAME})
FROM r2 t5
WHERE t5.id IS a.k0) AS wh0 FROM gr1 a) a),
pp1 AS (SELECT k0, ck0, z_ord AS z_p1 FROM o1)
SELECT * FROM (SELECT * FROM (SELECT * FROM (SELECT o.z_level, o.z_row, o.k0, o.ck0, o.v0, o.v1, o.v2, o.v3, o.v4, o.v5, o.v6, o.v7, o.v8, o.v9, o.v10, o.vl0, o.z_ord, o.z_own, o.z_label, o.z_labelcur, o.z_n, o.z_kids, o.z_inline, o.z_muted, pp.z_p1, o.z_s1_0, o.z_s1_1, o.z_s1_2, o.z_s1_3, o.z_s1_4, o.z_s1_5 FROM o1 o JOIN pp1 pp ON o.k0 IS pp.k0 AND o.ck0 IS pp.ck0 WHERE 1)
WHERE 1
ORDER BY (ck0 IS NULL), ck0, z_p1 LIMIT ${limit})
UNION ALL
SELECT z_level, z_row, k0, ck0, v0, v1, v2, v3, v4, v5, v6, v7, v8, v9, v10, vl0, z_ord, z_own, z_label, z_labelcur, z_n, z_kids, z_inline, z_muted, NULL AS z_p1, NULL AS z_s1_0, NULL AS z_s1_1, NULL AS z_s1_2, NULL AS z_s1_3, NULL AS z_s1_4, NULL AS z_s1_5 FROM o0)
ORDER BY (z_level = 0), (ck0 IS NULL), ck0, z_p1`
}

/** The rows of the groups of `orderJson`, in that order. */
export function detailStatement(read: Read, run: Run, orderJson: string): Fragment {
    const { limit } = run
    const filter = filterOf(read, run)
    // The Go engine writes no cut of the groups when the run names its accounts
    if (run.accounts !== undefined) {
        return read.sql`${tables(read)}
w AS (SELECT t1.id AS z_id, NULLIF(t1.account, '') AS c0, NULLIF(substr(t1.date, 1, 10), '') AS c1, NULLIF(t1.entry, '') AS c2, t2.memo AS c3, NULLIF(t3.type, '') AS c4, t1.position AS c5, t1.posted AS c6, t1.debit AS c7, t1.currency AS ck0, t1.credit AS c8, NULLIF(t1.account, '') AS k0, NULLIF(substr(t1.date, 1, 10), '') AS h12, t1.position AS h13, t1.debit AS h14, t1.credit AS h15
FROM r0 t1
LEFT JOIN r1 t2 ON t2.id = t1.entry
LEFT JOIN r2 t3 ON t3.id = t1.account
${filter}),
gord AS MATERIALIZED (SELECT key AS z_g, json_extract(value, '$[0]') AS g0, json_extract(value, '$[1]') AS g1 FROM json_each(${orderJson}))
SELECT * FROM (WITH wpage AS MATERIALIZED (SELECT * FROM (SELECT d.*, gord.z_g AS z_g FROM (SELECT w.*, w.rc0 AS s0, w.h12 AS s1, w.h13 AS s2, SUM(COALESCE((COALESCE(w.h14, 0) - COALESCE(w.h15, 0)), 0)) OVER (PARTITION BY w.ck0, w.k0 ORDER BY (w.rc0 IS NULL), w.rc0, (w.h12 IS NULL), w.h12, (w.h13 IS NULL), w.h13, w.z_id ROWS UNBOUNDED PRECEDING) AS ww0 FROM (SELECT w.*, t4.number AS rc0 FROM w w LEFT JOIN r2 t4 ON t4.id IS w.k0) w) d CROSS JOIN gord ON +d.k0 IS gord.g0 AND +d.ck0 IS gord.g1) d WHERE 1 ORDER BY d.z_g, (d.s0 IS NULL), d.s0, (d.s1 IS NULL), d.s1, (d.s2 IS NULL), d.s2, d.z_id LIMIT ${limit}), wcells AS MATERIALIZED (SELECT * FROM (SELECT w.*, (SELECT COALESCE(NULLIF(t6.number, ''), ${NO_NAME})
FROM r1 t6
WHERE t6.id IS w.c2) AS wh1 FROM (SELECT w.*, (SELECT COALESCE(NULLIF(t5.full_name, ''), ${NO_NAME})
FROM r2 t5
WHERE t5.id IS w.c0) AS wh0 FROM (SELECT * FROM wpage) w) w) w) SELECT w.z_id AS z_id, w.k0 AS k0, w.ck0 AS ck0, w.s0 AS s0, w.s1 AS s1, w.s2 AS s2, w.c0 AS v0, NULL AS vcur0, NULL AS vmx0, w.wh0 AS vl0, NULL AS vc0, w.c1 AS v1, NULL AS vcur1, NULL AS vmx1, NULL AS vl1, NULL AS vc1, w.c2 AS v2, NULL AS vcur2, NULL AS vmx2, w.wh1 AS vl2, NULL AS vc2, w.c3 AS v3, NULL AS vcur3, NULL AS vmx3, NULL AS vl3, NULL AS vc3, w.c4 AS v4, NULL AS vcur4, NULL AS vmx4, NULL AS vl4, NULL AS vc4, w.c5 AS v5, NULL AS vcur5, NULL AS vmx5, NULL AS vl5, NULL AS vc5, w.c6 AS v6, NULL AS vcur6, NULL AS vmx6, NULL AS vl6, NULL AS vc6, w.c7 AS v7, NULL AS vcur7, NULL AS vmx7, NULL AS vl7, NULL AS vc7, w.c8 AS v8, NULL AS vcur8, NULL AS vmx8, NULL AS vl8, NULL AS vc8, w.ww0 AS v9, NULL AS vcur9, NULL AS vmx9, NULL AS vl9, NULL AS vc9, (w.h14 > ${TONE_LIMIT}) AS v10, NULL AS vcur10, NULL AS vmx10, NULL AS vl10, NULL AS vc10, w.z_g AS z_g FROM wcells w) d ORDER BY d.z_g, (d.s0 IS NULL), d.s0, (d.s1 IS NULL), d.s1, (d.s2 IS NULL), d.s2, d.z_id`
    }
    return read.sql`${tables(read)}
w AS MATERIALIZED (SELECT t1.id AS z_id, NULLIF(t1.account, '') AS c0, NULLIF(substr(t1.date, 1, 10), '') AS c1, NULLIF(t1.entry, '') AS c2, t2.memo AS c3, NULLIF(t3.type, '') AS c4, t1.position AS c5, t1.posted AS c6, t1.debit AS c7, t1.currency AS ck0, t1.credit AS c8, NULLIF(t1.account, '') AS k0, NULLIF(substr(t1.date, 1, 10), '') AS h12, t1.position AS h13, t1.debit AS h14, t1.credit AS h15
FROM r0 t1
LEFT JOIN r1 t2 ON t2.id = t1.entry
LEFT JOIN r2 t3 ON t3.id = t1.account
${filter}),
gord AS MATERIALIZED (SELECT key AS z_g, json_extract(value, '$[0]') AS g0, json_extract(value, '$[1]') AS g1 FROM json_each(${orderJson})),
gcut AS MATERIALIZED (SELECT MIN(c.z_g) AS z_g FROM (SELECT n.z_g AS z_g, SUM(n.n) OVER (ORDER BY n.z_g ROWS UNBOUNDED PRECEDING) AS seen FROM (SELECT gord.z_g AS z_g, COUNT(*) AS n FROM w w CROSS JOIN gord ON +w.k0 IS gord.g0 AND +w.ck0 IS gord.g1 GROUP BY gord.z_g) n) c WHERE c.seen >= ${limit}),
wl AS MATERIALIZED (SELECT w.* FROM w w CROSS JOIN gord ON +w.k0 IS gord.g0 AND +w.ck0 IS gord.g1 WHERE gord.z_g <= COALESCE((SELECT z_g FROM gcut), gord.z_g))
SELECT * FROM (WITH wpage AS MATERIALIZED (SELECT * FROM (SELECT d.*, gord.z_g AS z_g FROM (SELECT w.*, w.rc0 AS s0, w.h12 AS s1, w.h13 AS s2, SUM(COALESCE((COALESCE(w.h14, 0) - COALESCE(w.h15, 0)), 0)) OVER (PARTITION BY w.ck0, w.k0 ORDER BY (w.rc0 IS NULL), w.rc0, (w.h12 IS NULL), w.h12, (w.h13 IS NULL), w.h13, w.z_id ROWS UNBOUNDED PRECEDING) AS ww0 FROM (SELECT w.*, t4.number AS rc0 FROM wl w LEFT JOIN r2 t4 ON t4.id IS w.k0) w) d CROSS JOIN gord ON +d.k0 IS gord.g0 AND +d.ck0 IS gord.g1) d WHERE 1 ORDER BY d.z_g, (d.s0 IS NULL), d.s0, (d.s1 IS NULL), d.s1, (d.s2 IS NULL), d.s2, d.z_id LIMIT ${limit}), wcells AS MATERIALIZED (SELECT * FROM (SELECT w.*, (SELECT COALESCE(NULLIF(t6.number, ''), ${NO_NAME})
FROM r1 t6
WHERE t6.id IS w.c2) AS wh1 FROM (SELECT w.*, (SELECT COALESCE(NULLIF(t5.full_name, ''), ${NO_NAME})
FROM r2 t5
WHERE t5.id IS w.c0) AS wh0 FROM (SELECT * FROM wpage) w) w) w) SELECT w.z_id AS z_id, w.k0 AS k0, w.ck0 AS ck0, w.s0 AS s0, w.s1 AS s1, w.s2 AS s2, w.c0 AS v0, NULL AS vcur0, NULL AS vmx0, w.wh0 AS vl0, NULL AS vc0, w.c1 AS v1, NULL AS vcur1, NULL AS vmx1, NULL AS vl1, NULL AS vc1, w.c2 AS v2, NULL AS vcur2, NULL AS vmx2, w.wh1 AS vl2, NULL AS vc2, w.c3 AS v3, NULL AS vcur3, NULL AS vmx3, NULL AS vl3, NULL AS vc3, w.c4 AS v4, NULL AS vcur4, NULL AS vmx4, NULL AS vl4, NULL AS vc4, w.c5 AS v5, NULL AS vcur5, NULL AS vmx5, NULL AS vl5, NULL AS vc5, w.c6 AS v6, NULL AS vcur6, NULL AS vmx6, NULL AS vl6, NULL AS vc6, w.c7 AS v7, NULL AS vcur7, NULL AS vmx7, NULL AS vl7, NULL AS vc7, w.c8 AS v8, NULL AS vcur8, NULL AS vmx8, NULL AS vl8, NULL AS vc8, w.ww0 AS v9, NULL AS vcur9, NULL AS vmx9, NULL AS vl9, NULL AS vc9, (w.h14 > ${TONE_LIMIT}) AS v10, NULL AS vcur10, NULL AS vmx10, NULL AS vl10, NULL AS vc10, w.z_g AS z_g FROM wcells w) d ORDER BY d.z_g, (d.s0 IS NULL), d.s0, (d.s1 IS NULL), d.s1, (d.s2 IS NULL), d.s2, d.z_id`
}
