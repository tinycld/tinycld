-- ferrobase migration, format 1
-- up
CREATE TABLE "core_audit_logs" (
    "id" TEXT NOT NULL UNIQUE,
    "actor" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "actor_name" TEXT,
    "changes" TEXT CONSTRAINT "ck_core_audit_logs_changes" CHECK (json_valid("changes")),
    "created" INTEGER NOT NULL CONSTRAINT "ck_core_audit_logs_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "metadata" TEXT CONSTRAINT "ck_core_audit_logs_metadata" CHECK (json_valid("metadata")),
    "resource_id" TEXT NOT NULL,
    "resource_label" TEXT,
    "resource_type" TEXT NOT NULL,
    "snapshot" TEXT CONSTRAINT "ck_core_audit_logs_snapshot" CHECK (json_valid("snapshot")),
    "verb" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0,
    "_doc" INTEGER PRIMARY KEY
) STRICT;
CREATE INDEX "ix_core_audit_logs:actor" ON "core_audit_logs" ("actor");
CREATE INDEX "ix_core_audit_logs:created" ON "core_audit_logs" ("created");
CREATE INDEX "ix_core_audit_logs:verb,created" ON "core_audit_logs" ("verb", "created");
CREATE INDEX "ix_core_audit_logs:resource_type,created" ON "core_audit_logs" ("resource_type", "created");
CREATE INDEX "ix_core_audit_logs:resource_type,resource_id" ON "core_audit_logs" ("resource_type", "resource_id");
CREATE INDEX "ix_core_audit_logs:_seq" ON "core_audit_logs" ("_seq");
CREATE VIRTUAL TABLE "_core_audit_logs:fts" USING fts5(
    "resource_label", "resource_type", "verb",
    content='core_audit_logs', content_rowid='_doc',
    tokenize='trigram remove_diacritics 1'
);
CREATE TRIGGER "_core_audit_logs:fts_ai" AFTER INSERT ON "core_audit_logs" BEGIN
    INSERT INTO "_core_audit_logs:fts"(rowid, "resource_label", "resource_type", "verb") VALUES (new."_doc", new."resource_label", new."resource_type", new."verb");
END;
CREATE TRIGGER "_core_audit_logs:fts_ad" AFTER DELETE ON "core_audit_logs" BEGIN
    INSERT INTO "_core_audit_logs:fts"("_core_audit_logs:fts", rowid, "resource_label", "resource_type", "verb") VALUES ('delete', old."_doc", old."resource_label", old."resource_type", old."verb");
END;
CREATE TRIGGER "_core_audit_logs:fts_au" AFTER UPDATE OF "resource_label", "resource_type", "verb", "_doc" ON "core_audit_logs"
WHEN old."resource_label" IS NOT new."resource_label" OR old."resource_type" IS NOT new."resource_type" OR old."verb" IS NOT new."verb" OR old."_doc" IS NOT new."_doc" BEGIN
    INSERT INTO "_core_audit_logs:fts"("_core_audit_logs:fts", rowid, "resource_label", "resource_type", "verb") VALUES ('delete', old."_doc", old."resource_label", old."resource_type", old."verb");
    INSERT INTO "_core_audit_logs:fts"(rowid, "resource_label", "resource_type", "verb") VALUES (new."_doc", new."resource_label", new."resource_type", new."verb");
END;
CREATE TABLE "core_demo_leads" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "created" INTEGER NOT NULL CONSTRAINT "ck_core_demo_leads_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "email" TEXT NOT NULL,
    "ip" TEXT,
    "reason" TEXT,
    "source" TEXT NOT NULL CONSTRAINT "ck_core_demo_leads_source" CHECK ("source" IN ('intro_modal', 'banner_link')),
    "user_agent" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_demo_leads:created" ON "core_demo_leads" ("created");
CREATE INDEX "ix_core_demo_leads:_seq" ON "core_demo_leads" ("_seq");
CREATE TABLE "core_label_assignments" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "collection" TEXT NOT NULL,
    "label" TEXT NOT NULL REFERENCES "core_labels"("id") ON DELETE CASCADE,
    "record_id" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_label_assignments:label,user,collection,record_id" ON "core_label_assignments" ("label", "user", "collection", "record_id");
CREATE INDEX "ix_core_label_assignments:user,collection,record_id" ON "core_label_assignments" ("user", "collection", "record_id");
CREATE INDEX "ix_core_label_assignments:_seq" ON "core_label_assignments" ("_seq");
CREATE TABLE "core_labels" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "color" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" TEXT NOT NULL CONSTRAINT "ck_core_labels_scope" CHECK ("scope" IN ('shared', 'personal')),
    "user" TEXT REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_labels:user" ON "core_labels" ("user");
CREATE INDEX "ix_core_labels:_seq" ON "core_labels" ("_seq");
CREATE TABLE "core_org_pkg_access" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "access" TEXT NOT NULL CONSTRAINT "ck_core_org_pkg_access_access" CHECK ("access" IN ('full', 'readonly', 'none')),
    "pkg" TEXT NOT NULL,
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_org_pkg_access:user,pkg" ON "core_org_pkg_access" ("user", "pkg");
CREATE INDEX "ix_core_org_pkg_access:_seq" ON "core_org_pkg_access" ("_seq");
-- down
-- This step loses the data of: core_audit_logs, core_demo_leads, core_label_assignments, core_labels, core_org_pkg_access
DROP TRIGGER "_core_audit_logs:fts_ad";
DROP TRIGGER "_core_audit_logs:fts_ai";
DROP TRIGGER "_core_audit_logs:fts_au";
DROP TABLE "_core_audit_logs:fts";
DROP TABLE "core_audit_logs";
DROP TABLE "core_demo_leads";
DROP TABLE "core_label_assignments";
DROP TABLE "core_labels";
DROP TABLE "core_org_pkg_access";
