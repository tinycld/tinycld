-- Queries of schema-inventory.md.
-- Run from the workspace root of the checkout on `main`, with the path of this file:
--   sqlite3 -readonly -header -column tinycld/server/pb_data/data.db < schema-inventory.sql
-- Each "-- @name" line marks one query. The comment under it names the section
-- of the document that uses the result. The setup part makes temporary views only.

--
-- Shell commands. Some values in the document do not come from the database.
-- Run these commands with bash from the workspace root of the checkout on `main`.
--
-- Count of migration files (header, "Freshness"):
--   ls */pb-migrations/*.js tinycld/core/server/pb_migrations/*.js | wc -l
-- Names in the source only (expected: none):
--   comm -13 <(sqlite3 -readonly tinycld/server/pb_data/data.db "select file from _migrations where file like '%.js'" | sort) \
--            <(ls */pb-migrations/*.js tinycld/core/server/pb_migrations/*.js | xargs -n1 basename | sort)
-- Names in the database only (expected: the two test files):
--   comm -23 <(sqlite3 -readonly tinycld/server/pb_data/data.db "select file from _migrations where file like '%.js'" | sort) \
--            <(ls */pb-migrations/*.js tinycld/core/server/pb_migrations/*.js | xargs -n1 basename | sort)
-- Commits of the checkouts (header):
--   for m in tinycld books mail drive boards text calc calendar contacts; do echo "$m $(git -C $m rev-parse --short HEAD)"; done

-- @setup
CREATE TEMP VIEW coll AS
SELECT id, name, type, fields, indexes, listRule, viewRule, createRule, updateRule, deleteRule, options,
       CASE
           WHEN name = 'mail' OR name GLOB 'mail_*' THEN 'mail'
           WHEN name = 'drive' OR name GLOB 'drive_*' THEN 'drive'
           WHEN name = 'calendar' OR name GLOB 'calendar_*' THEN 'calendar'
           WHEN name = 'contacts' OR name GLOB 'contacts_*' THEN 'contacts'
           WHEN name = 'boards' OR name GLOB 'boards_*' THEN 'boards'
           WHEN name = 'books' OR name GLOB 'books_*' THEN 'books'
           WHEN name = 'text' OR name GLOB 'text_*' THEN 'text'
           WHEN name = 'calc' OR name GLOB 'calc_*' THEN 'calc'
           WHEN name GLOB 'forms_stub_*' THEN 'forms-stub (test)'
           ELSE 'core'
       END AS owner
FROM _collections
WHERE system = 0;

CREATE TEMP VIEW field AS
SELECT c.owner, c.name AS collection, c.type AS ctype, f.key AS pos,
       json_extract(f.value, '$.name') AS field,
       json_extract(f.value, '$.type') AS ftype,
       coalesce(json_extract(f.value, '$.maxSelect'), 0) AS max_select,
       coalesce(json_extract(f.value, '$.onlyInt'), 0) AS only_int
FROM coll c, json_each(c.fields) f;

CREATE TEMP VIEW rule AS
SELECT owner, name, 'list' AS kind, listRule AS text FROM coll WHERE listRule IS NOT NULL
UNION ALL SELECT owner, name, 'view', viewRule FROM coll WHERE viewRule IS NOT NULL
UNION ALL SELECT owner, name, 'create', createRule FROM coll WHERE createRule IS NOT NULL
UNION ALL SELECT owner, name, 'update', updateRule FROM coll WHERE updateRule IS NOT NULL
UNION ALL SELECT owner, name, 'delete', deleteRule FROM coll WHERE deleteRule IS NOT NULL;

CREATE TEMP VIEW area (collection, area, gone, triage) AS
VALUES
    ('app_passwords', 'org', 'yes', 'Ferrobase app passwords (`authfactor`, removed)'),
    ('audit_logs', 'org', 'no', '`audit`, TS'),
    ('automation_catalog', 'automation', 'yes', 'the function `core.automationCatalog` (`automation`, TS)'),
    ('autoupgrade_state', 'org', 'open', '`autoupgrade`, Ferrobase addition; the choice screen stays'),
    ('backups', 'shell', 'yes', 'Ferrobase backups (`backup`, removed)'),
    ('classifications', 'automation', 'no', '`classifier`, TS'),
    ('classifier_labels', 'automation', 'no', '`classifier`, TS'),
    ('classifier_usage', 'automation', 'no', '`classifier`, TS'),
    ('comment_mentions', 'notify', 'no', 'mentions are part of `notify`, TS'),
    ('demo_leads', 'org', 'no', 'demo start (`coreserver`), TS'),
    ('form_publications', 'forms', 'no', '`webforms`, TS'),
    ('form_submission_files', 'forms', 'no', '`webforms`, TS'),
    ('form_submissions', 'forms', 'no', '`webforms`, TS'),
    ('forms', 'forms', 'no', '`forms`, TS'),
    ('group_members', 'org', 'yes', 'Ferrobase `group_members` (`groups`, removed)'),
    ('groups', 'org', 'yes', 'Ferrobase `user_groups` (`groups`, removed)'),
    ('invite_tokens', 'org', 'yes', 'Ferrobase invites (`coreserver`, removed)'),
    ('label_assignments', 'org', 'no', '`pb_migrations`, TinyCld table, TS'),
    ('labels', 'org', 'no', '`pb_migrations`, TinyCld table, TS'),
    ('mfa_totp', 'org', 'yes', 'Ferrobase TOTP (`mfa`, removed)'),
    ('notifications', 'notify', 'no', '`notify`, TS'),
    ('oauth_clients', 'org', 'open', '`oauth`, Ferrobase addition'),
    ('oauth_grants', 'org', 'open', '`oauth`, Ferrobase addition'),
    ('org_branding', 'org', 'no', '`branding`, TS'),
    ('org_pkg_access', 'org', 'no', '`pkgaccess`, TS'),
    ('passkeys', 'org', 'open', '`passkey`, Ferrobase addition'),
    ('pkg_bad_bundle', 'shell', 'yes', 'Ferrobase package operations (`pkgbuild`, `installjob`, removed)'),
    ('pkg_build', 'shell', 'yes', 'Ferrobase package operations (`pkgbuild`, removed)'),
    ('pkg_install_log', 'shell', 'yes', 'Ferrobase package operations (`installjob`, removed)'),
    ('pkg_registry', 'shell', 'yes', 'Ferrobase package operations (`coreserver`, removed)'),
    ('pkg_terms', 'org', 'no', '`pkgterms`, TS'),
    ('pkg_terms_decisions', 'org', 'no', '`pkgterms`, TS'),
    ('push_subscriptions', 'notify', 'open', '`push`, Ferrobase addition'),
    ('realtime_doc_checkpoints', 'editor', 'yes', 'Ferrobase Yjs (`realtime`): planned (sync 2d-3), not built'),
    ('report_shares', 'reports', 'no', '`reports`, TS'),
    ('reports', 'reports', 'no', '`reports`, TS'),
    ('rule_runs', 'automation', 'no', '`automation`, TS'),
    ('rules', 'automation', 'no', '`automation`, TS'),
    ('settings', 'shell', 'no', '`pb_migrations`, TinyCld table, TS; settings screens'),
    ('system_settings', 'shell', 'yes', 'Ferrobase settings (`syscfg`, removed)'),
    ('user_preferences', 'shell', 'no', '`pb_migrations`, TinyCld table, TS; settings screens'),
    ('users', 'org', 'open', 'Ferrobase `users` with extra fields (design section 6)'),
    ('webhook_deliveries', 'lib', 'no', '`webhookin`, TS');

-- @migrations
-- Header: freshness check (compare with the migration files, see the document).
SELECT count(*) AS total,
       sum(file GLOB '*.go') AS pocketbase_go,
       sum(file GLOB '*.js') AS js,
       sum(file GLOB '*_forms_stub_*.js') AS test_stub_js
FROM _migrations;

-- @system_collections
-- Section "System collections".
SELECT name FROM _collections WHERE system = 1 ORDER BY name;

-- @all_types
-- Section "Summary".
SELECT type, count(*) AS all_collections, sum(system = 0) AS not_system,
       sum(system = 0 AND name NOT GLOB 'forms_stub_*') AS product
FROM _collections GROUP BY type ORDER BY type;

-- @owner_totals
-- Section "Summary".
SELECT c.owner,
       count(*) AS collections,
       sum(type = 'base') AS base,
       sum(type = 'auth') AS auth,
       sum(type = 'view') AS views,
       sum(json_array_length(fields)) AS fields,
       sum(json_array_length(indexes)) AS indexes,
       sum((SELECT count(*) FROM json_each(c.indexes) i WHERE i.value LIKE 'CREATE UNIQUE%')) AS unique_indexes
FROM coll c GROUP BY c.owner ORDER BY c.owner;

-- @field_types
-- Section "Summary": field counts by type and owner.
SELECT ftype AS type, owner, count(*) AS n FROM field WHERE owner != 'forms-stub (test)' GROUP BY ftype, owner ORDER BY ftype, owner;

-- @collections
-- Section "Collections".
SELECT c.name AS collection, c.owner, c.type, json_array_length(c.fields) AS fields,
       (SELECT group_concat(field || ' (' || ftype || ', ' || max_select || ')', ', ')
          FROM field f WHERE f.collection = c.name AND max_select > 1) AS multi,
       (SELECT group_concat(field, ', ') FROM field f WHERE f.collection = c.name AND ftype = 'file') AS file,
       (SELECT group_concat(field || CASE WHEN only_int THEN ' (int)' ELSE ' (check)' END, ', ')
          FROM field f WHERE f.collection = c.name AND ftype = 'number') AS number,
       (SELECT group_concat(field, ', ') FROM field f WHERE f.collection = c.name AND ftype = 'editor') AS editor,
       (SELECT group_concat(field, ', ') FROM field f WHERE f.collection = c.name AND ftype = 'password') AS password
FROM coll c ORDER BY c.owner, c.name;

-- @multi_fields
-- Section "Recipe demand": the multi-value fields.
SELECT owner, collection, field, ftype, max_select FROM field WHERE max_select > 1 ORDER BY owner, collection, field;

-- @file_fields
-- Section "Recipe demand": the file fields.
SELECT owner, collection, field, max_select FROM field WHERE ftype = 'file' ORDER BY owner, collection, field;

-- @views
-- Section "Recipe demand": the view collections with their SQL. The document gives the names and lengths.
SELECT owner, name, length(json_extract(options, '$.viewQuery')) AS sql_length,
       json_extract(options, '$.viewQuery') AS sql
FROM coll WHERE type = 'view' ORDER BY owner, name;

-- @rules
-- Section "Recipe demand": rule strings by owner. A NULL rule (superuser only) is not counted.
SELECT owner, count(*) AS rules, sum(text = '') AS public_rules, sum(length(text) > 200) AS longer_than_200,
       max(length(text)) AS longest
FROM rule GROUP BY owner ORDER BY owner;

-- @long_rules
-- Section "Recipe demand": the collections with a rule longer than 200 characters.
SELECT owner, name, count(*) AS long_rules, max(length(text)) AS longest
FROM rule WHERE length(text) > 200 GROUP BY owner, name ORDER BY owner, name;

-- @recipes
-- Section "Recipe demand": places by owner.
SELECT 'PocketBase rule to rule expression' AS recipe, 'rule strings' AS unit, owner, count(*) AS n FROM rule WHERE owner != 'forms-stub (test)' GROUP BY owner
UNION ALL SELECT 'View collection', 'view collections', owner, count(*) FROM coll WHERE owner != 'forms-stub (test)' AND type = 'view' GROUP BY owner
UNION ALL SELECT 'Multi-value field', 'fields', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND max_select > 1 GROUP BY owner
UNION ALL SELECT 'File field', 'fields', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND ftype = 'file' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'date fields', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND ftype = 'date' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'autodate fields', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND ftype = 'autodate' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'number fields', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND ftype = 'number' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'date, autodate, number fields in views', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND ftype IN ('date', 'autodate', 'number') AND ctype = 'view' GROUP BY owner
UNION ALL SELECT 'Ids', 'id fields (tables)', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND field = 'id' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Ids', 'relation fields (tables)', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND ftype = 'relation' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Ids', 'id and relation fields in views', owner, count(*) FROM field WHERE owner != 'forms-stub (test)' AND (field = 'id' OR ftype = 'relation') AND ctype = 'view' GROUP BY owner;

-- @core_areas
-- Section "Core collections by area". An empty area shows that the mapping is not complete.
SELECT a.area, c.name AS collection, 'core_' || c.name AS v1_name, a.gone AS table_goes_away, a.triage
FROM coll c LEFT JOIN area a ON a.collection = c.name
WHERE c.owner = 'core' ORDER BY a.area, c.name;

-- @core_gone
-- Section "Core collections by area": the three counts.
SELECT a.gone AS table_goes_away, count(*) AS n
FROM coll c JOIN area a ON a.collection = c.name
WHERE c.owner = 'core' GROUP BY a.gone ORDER BY a.gone;
