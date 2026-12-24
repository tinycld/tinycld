-- ferrobase migration, format 1
-- up
ALTER TABLE "core_audit_logs" ADD COLUMN "via" TEXT;
-- down
-- This step loses the data of: core_audit_logs.via
DROP TRIGGER "_core_audit_logs:fts_ad";
DROP TRIGGER "_core_audit_logs:fts_ai";
DROP TRIGGER "_core_audit_logs:fts_au";
DROP TABLE "_core_audit_logs:fts";
CREATE TABLE "_new_core_audit_logs" (
    "id" TEXT NOT NULL,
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
    "_doc" INTEGER PRIMARY KEY,
    "event_key" TEXT,
    UNIQUE ("id")
) STRICT;
INSERT INTO "_new_core_audit_logs" ("id", "actor", "actor_name", "changes", "created", "metadata", "resource_id", "resource_label", "resource_type", "snapshot", "verb", "_version", "_seq", "_doc", "event_key")
SELECT "id", "actor", "actor_name", "changes", "created", "metadata", "resource_id", "resource_label", "resource_type", "snapshot", "verb", "_version", "_seq", "_doc", "event_key" FROM "core_audit_logs";
DROP TABLE "core_audit_logs";
ALTER TABLE "_new_core_audit_logs" RENAME TO "core_audit_logs";
CREATE INDEX "ix_core_audit_logs:_seq" ON "core_audit_logs" ("_seq");
CREATE INDEX "ix_core_audit_logs:actor" ON "core_audit_logs" ("actor");
CREATE INDEX "ix_core_audit_logs:created" ON "core_audit_logs" ("created");
CREATE UNIQUE INDEX "ix_core_audit_logs:event_key" ON "core_audit_logs" ("event_key");
CREATE INDEX "ix_core_audit_logs:resource_type,created" ON "core_audit_logs" ("resource_type", "created");
CREATE INDEX "ix_core_audit_logs:resource_type,resource_id" ON "core_audit_logs" ("resource_type", "resource_id");
CREATE INDEX "ix_core_audit_logs:verb,created" ON "core_audit_logs" ("verb", "created");
CREATE VIRTUAL TABLE "_core_audit_logs:fts" USING fts5(
    "resource_label", "resource_type", "verb",
    content='core_audit_logs', content_rowid='_doc',
    tokenize='trigram remove_diacritics 1'
);
INSERT INTO "_core_audit_logs:fts"("_core_audit_logs:fts") VALUES ('rebuild');
CREATE TRIGGER "_core_audit_logs:fts_ad" AFTER DELETE ON "core_audit_logs" BEGIN
    INSERT INTO "_core_audit_logs:fts"("_core_audit_logs:fts", rowid, "resource_label", "resource_type", "verb") VALUES ('delete', old."_doc", old."resource_label", old."resource_type", old."verb");
END;
CREATE TRIGGER "_core_audit_logs:fts_ai" AFTER INSERT ON "core_audit_logs" BEGIN
    INSERT INTO "_core_audit_logs:fts"(rowid, "resource_label", "resource_type", "verb") VALUES (new."_doc", new."resource_label", new."resource_type", new."verb");
END;
CREATE TRIGGER "_core_audit_logs:fts_au" AFTER UPDATE OF "resource_label", "resource_type", "verb", "_doc" ON "core_audit_logs"
WHEN old."resource_label" IS NOT new."resource_label" OR old."resource_type" IS NOT new."resource_type" OR old."verb" IS NOT new."verb" OR old."_doc" IS NOT new."_doc" BEGIN
    INSERT INTO "_core_audit_logs:fts"("_core_audit_logs:fts", rowid, "resource_label", "resource_type", "verb") VALUES ('delete', old."_doc", old."resource_label", old."resource_type", old."verb");
    INSERT INTO "_core_audit_logs:fts"(rowid, "resource_label", "resource_type", "verb") VALUES (new."_doc", new."resource_label", new."resource_type", new."verb");
END;
