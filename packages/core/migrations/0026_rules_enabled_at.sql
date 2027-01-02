-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,size,id";
ALTER TABLE "core_rules" ADD COLUMN "enabled_at" INTEGER CONSTRAINT "ck_core_rules_enabled_at" CHECK ("enabled_at" BETWEEN -8640000000000000 AND 8640000000000000);
CREATE INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,size,enabled_at,id" ON "core_rules" ("trigger_ref", "enabled", "scope", "owner", "position", "size", "enabled_at", "id");
-- down
-- This step loses the data of: core_rules.enabled_at
CREATE TABLE "_new_core_rules" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "actions" TEXT CONSTRAINT "ck_core_rules_actions" CHECK (json_valid("actions")),
    "conditions" TEXT CONSTRAINT "ck_core_rules_conditions" CHECK (json_valid("conditions")),
    "enabled" INTEGER NOT NULL DEFAULT 1 CONSTRAINT "ck_core_rules_enabled" CHECK ("enabled" IN (0, 1)),
    "failed_runs" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_rules_failed_runs" CHECK ("failed_runs" BETWEEN -9007199254740991 AND 9007199254740991),
    "name" TEXT NOT NULL,
    "next_run_at" INTEGER CONSTRAINT "ck_core_rules_next_run_at" CHECK ("next_run_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "position" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_rules_position" CHECK ("position" BETWEEN -9007199254740991 AND 9007199254740991),
    "scope" TEXT NOT NULL CONSTRAINT "ck_core_rules_scope" CHECK ("scope" IN ('personal', 'org')),
    "stop_processing" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_rules_stop_processing" CHECK ("stop_processing" IN (0, 1)),
    "trigger_config" TEXT CONSTRAINT "ck_core_rules_trigger_config" CHECK (json_valid("trigger_config")),
    "trigger_ref" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0,
    "size" INTEGER CONSTRAINT "ck_core_rules_size" CHECK ("size" BETWEEN -9007199254740991 AND 9007199254740991)
) STRICT;
INSERT INTO "_new_core_rules" ("id", "actions", "conditions", "enabled", "failed_runs", "name", "next_run_at", "owner", "position", "scope", "stop_processing", "trigger_config", "trigger_ref", "_version", "_seq", "size")
SELECT "id", "actions", "conditions", "enabled", "failed_runs", "name", "next_run_at", "owner", "position", "scope", "stop_processing", "trigger_config", "trigger_ref", "_version", "_seq", "size" FROM "core_rules";
DROP TABLE "core_rules";
ALTER TABLE "_new_core_rules" RENAME TO "core_rules";
CREATE INDEX "ix_core_rules:_seq" ON "core_rules" ("_seq");
CREATE INDEX "ix_core_rules:enabled,next_run_at,scope,owner,size,id" ON "core_rules" ("enabled", "next_run_at", "scope", "owner", "size", "id");
CREATE INDEX "ix_core_rules:owner,scope,enabled,id" ON "core_rules" ("owner", "scope", "enabled", "id");
CREATE INDEX "ix_core_rules:trigger_ref,enabled,scope,owner,position,size,id" ON "core_rules" ("trigger_ref", "enabled", "scope", "owner", "position", "size", "id");
