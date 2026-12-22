-- Queries of schema-inventory.md.
-- Run from the workspace root of the checkout on `main`, with the path of this file:
--   sqlite3 -readonly -header -column tinycld/server/pb_data/data.db < schema-inventory.sql
-- Each "-- @name" line marks one query. The comment under it names the section
-- of the document that uses the result. The setup part makes temporary views only.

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

CREATE TEMP VIEW area (collection, area, triage) AS
VALUES
    ('app_passwords', 'org', 'Ferrobase app passwords (`authfactor`, removed)'),
    ('audit_logs', 'org', '`audit`, TS'),
    ('automation_catalog', 'automation', '`automation`, TS'),
    ('autoupgrade_state', 'org', '`autoupgrade`, Ferrobase addition; the choice screen stays'),
    ('backups', 'shell', 'Ferrobase backups (`backup`, removed)'),
    ('classifications', 'automation', '`classifier`, TS'),
    ('classifier_labels', 'automation', '`classifier`, TS'),
    ('classifier_usage', 'automation', '`classifier`, TS'),
    ('comment_mentions', 'notify', 'mentions are part of `notify`, TS'),
    ('demo_leads', 'org', 'demo start (`coreserver`), TS'),
    ('form_publications', 'forms', '`webforms`, TS'),
    ('form_submission_files', 'forms', '`webforms`, TS'),
    ('form_submissions', 'forms', '`webforms`, TS'),
    ('forms', 'forms', '`forms`, TS'),
    ('group_members', 'org', 'Ferrobase `group_members` (`groups`, removed)'),
    ('groups', 'org', 'Ferrobase `user_groups` (`groups`, removed)'),
    ('invite_tokens', 'org', 'Ferrobase invites (`coreserver`, removed)'),
    ('label_assignments', 'org', 'see core-import-map.md (label components)'),
    ('labels', 'org', 'see core-import-map.md (label components)'),
    ('mfa_totp', 'org', 'Ferrobase TOTP (`mfa`, removed)'),
    ('notifications', 'notify', '`notify`, TS'),
    ('oauth_clients', 'org', '`oauth`, Ferrobase addition'),
    ('oauth_grants', 'org', '`oauth`, Ferrobase addition'),
    ('org_branding', 'org', '`branding`, TS'),
    ('org_pkg_access', 'org', '`pkgaccess`, TS'),
    ('passkeys', 'org', '`passkey`, Ferrobase addition'),
    ('pkg_bad_bundle', 'shell', 'Ferrobase package operations (`pkgbuild`, `installjob`, removed)'),
    ('pkg_build', 'shell', 'Ferrobase package operations (`pkgbuild`, removed)'),
    ('pkg_install_log', 'shell', 'Ferrobase package operations (`installjob`, removed)'),
    ('pkg_registry', 'shell', 'Ferrobase package operations (`coreserver`, removed)'),
    ('pkg_terms', 'org', '`pkgterms`, TS'),
    ('pkg_terms_decisions', 'org', '`pkgterms`, TS'),
    ('push_subscriptions', 'notify', '`push`, Ferrobase addition'),
    ('realtime_doc_checkpoints', 'editor', 'Ferrobase Yjs (`realtime`, removed)'),
    ('report_shares', 'reports', '`reports`, TS'),
    ('reports', 'reports', '`reports`, TS'),
    ('rule_runs', 'automation', '`automation`, TS'),
    ('rules', 'automation', '`automation`, TS'),
    ('settings', 'shell', 'settings screens'),
    ('system_settings', 'shell', 'Ferrobase settings (`syscfg`, removed)'),
    ('user_preferences', 'shell', 'settings screens'),
    ('users', 'org', 'Ferrobase `users` with extra fields (design section 6)'),
    ('webhook_deliveries', 'lib', '`webhookin`, TS');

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
SELECT type, count(*) AS all_collections, sum(system = 0) AS not_system FROM _collections GROUP BY type ORDER BY type;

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
SELECT ftype AS type, owner, count(*) AS n FROM field GROUP BY ftype, owner ORDER BY ftype, owner;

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
SELECT 'PocketBase rule to rule expression' AS recipe, 'rule strings' AS unit, owner, count(*) AS n FROM rule GROUP BY owner
UNION ALL SELECT 'View collection', 'view collections', owner, count(*) FROM coll WHERE type = 'view' GROUP BY owner
UNION ALL SELECT 'Multi-value field', 'fields', owner, count(*) FROM field WHERE max_select > 1 GROUP BY owner
UNION ALL SELECT 'File field', 'fields', owner, count(*) FROM field WHERE ftype = 'file' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'date fields', owner, count(*) FROM field WHERE ftype = 'date' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'autodate fields', owner, count(*) FROM field WHERE ftype = 'autodate' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'number fields', owner, count(*) FROM field WHERE ftype = 'number' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Date and number fields', 'date, autodate, number fields in views', owner, count(*) FROM field WHERE ftype IN ('date', 'autodate', 'number') AND ctype = 'view' GROUP BY owner
UNION ALL SELECT 'Ids', 'id fields (tables)', owner, count(*) FROM field WHERE field = 'id' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Ids', 'relation fields (tables)', owner, count(*) FROM field WHERE ftype = 'relation' AND ctype != 'view' GROUP BY owner
UNION ALL SELECT 'Ids', 'id and relation fields in views', owner, count(*) FROM field WHERE (field = 'id' OR ftype = 'relation') AND ctype = 'view' GROUP BY owner;

-- @core_areas
-- Section "Core collections by area". An empty area shows that the mapping is not complete.
SELECT a.area, c.name AS collection, 'core_' || c.name AS v1_name, a.triage
FROM coll c LEFT JOIN area a ON a.collection = c.name
WHERE c.owner = 'core' ORDER BY a.area, c.name;
