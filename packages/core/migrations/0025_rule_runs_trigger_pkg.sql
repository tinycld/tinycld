-- ferrobase migration, format 1
-- up
ALTER TABLE "core_rule_runs" ADD COLUMN "is_blank" INTEGER CONSTRAINT "ck_core_rule_runs_is_blank" CHECK ("is_blank" IN (0, 1));
ALTER TABLE "core_rule_runs" ADD COLUMN "trigger_pkg" TEXT;
-- down
-- This step loses the data of: core_rule_runs.is_blank, core_rule_runs.trigger_pkg
CREATE TABLE "_new_core_rule_runs" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "collection" TEXT,
    "error" TEXT,
    "finished_at" INTEGER CONSTRAINT "ck_core_rule_runs_finished_at" CHECK ("finished_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "fired_at" INTEGER NOT NULL CONSTRAINT "ck_core_rule_runs_fired_at" CHECK ("fired_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "matched" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_rule_runs_matched" CHECK ("matched" IN (0, 1)),
    "record_id" TEXT,
    "results" TEXT CONSTRAINT "ck_core_rule_runs_results" CHECK (json_valid("results")),
    "rule" TEXT NOT NULL REFERENCES "core_rules"("id") ON DELETE CASCADE,
    "run_plan" TEXT CONSTRAINT "ck_core_rule_runs_run_plan" CHECK (json_valid("run_plan")),
    "trigger_summary" TEXT CONSTRAINT "ck_core_rule_runs_trigger_summary" CHECK (json_valid("trigger_summary")),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_rule_runs" ("id", "collection", "error", "finished_at", "fired_at", "matched", "record_id", "results", "rule", "run_plan", "trigger_summary", "_version", "_seq")
SELECT "id", "collection", "error", "finished_at", "fired_at", "matched", "record_id", "results", "rule", "run_plan", "trigger_summary", "_version", "_seq" FROM "core_rule_runs";
DROP TABLE "core_rule_runs";
ALTER TABLE "_new_core_rule_runs" RENAME TO "core_rule_runs";
CREATE INDEX "ix_core_rule_runs:_seq" ON "core_rule_runs" ("_seq");
CREATE INDEX "ix_core_rule_runs:record_id" ON "core_rule_runs" ("record_id");
CREATE INDEX "ix_core_rule_runs:rule,fired_at" ON "core_rule_runs" ("rule", "fired_at");
