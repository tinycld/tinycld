-- ferrobase migration, format 1
-- up
CREATE TABLE "core_classifications" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "applied_action" TEXT,
    "classifier_label" TEXT REFERENCES "core_classifier_labels"("id") ON DELETE SET NULL,
    "collection" TEXT NOT NULL,
    "confidence" REAL,
    "cost_usd" REAL,
    "created" INTEGER NOT NULL CONSTRAINT "ck_core_classifications_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "error" TEXT,
    "label_name" TEXT,
    "model" TEXT,
    "preview" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_classifications_preview" CHECK ("preview" IN (0, 1)),
    "probabilities" TEXT CONSTRAINT "ck_core_classifications_probabilities" CHECK (json_valid("probabilities")),
    "real_created" INTEGER CONSTRAINT "ck_core_classifications_real_created" CHECK ("real_created" BETWEEN -8640000000000000 AND 8640000000000000),
    "record_id" TEXT NOT NULL,
    "stage" TEXT CONSTRAINT "ck_core_classifications_stage" CHECK ("stage" IN ('metadata', 'full')),
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_classifications:collection,record_id,user" ON "core_classifications" ("collection", "record_id", "user");
CREATE INDEX "ix_core_classifications:user,app,created" ON "core_classifications" ("user", "app", "created");
CREATE INDEX "ix_core_classifications:classifier_label" ON "core_classifications" ("classifier_label");
CREATE INDEX "ix_core_classifications:_seq" ON "core_classifications" ("_seq");
CREATE TABLE "core_classifier_labels" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "assign_when" TEXT NOT NULL,
    "auto_action" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_classifier_labels_auto_action" CHECK ("auto_action" IN (0, 1)),
    "label" TEXT NOT NULL REFERENCES "core_labels"("id") ON DELETE RESTRICT,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_classifier_labels_position" CHECK ("position" BETWEEN -9007199254740991 AND 9007199254740991),
    "scope" TEXT,
    "user" TEXT REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_classifier_labels:app,scope,label" ON "core_classifier_labels" ("app", "scope", "label");
CREATE UNIQUE INDEX "ix_core_classifier_labels:app,scope,name" ON "core_classifier_labels" ("app", "scope", "name");
CREATE INDEX "ix_core_classifier_labels:app,user,position" ON "core_classifier_labels" ("app", "user", "position");
CREATE INDEX "ix_core_classifier_labels:_seq" ON "core_classifier_labels" ("_seq");
CREATE TABLE "core_classifier_usage" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_classifier_usage_calls" CHECK ("calls" BETWEEN -9007199254740991 AND 9007199254740991),
    "cost_usd" REAL NOT NULL DEFAULT 0.0,
    "month" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_classifier_usage:month" ON "core_classifier_usage" ("month");
CREATE INDEX "ix_core_classifier_usage:_seq" ON "core_classifier_usage" ("_seq");
CREATE TABLE "core_rule_runs" (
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
CREATE INDEX "ix_core_rule_runs:rule,fired_at" ON "core_rule_runs" ("rule", "fired_at");
CREATE INDEX "ix_core_rule_runs:record_id" ON "core_rule_runs" ("record_id");
CREATE INDEX "ix_core_rule_runs:_seq" ON "core_rule_runs" ("_seq");
CREATE TABLE "core_rule_secrets" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "action_uid" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_rule_secrets:rule,action_uid" ON "core_rule_secrets" ("rule", "action_uid");
CREATE INDEX "ix_core_rule_secrets:_seq" ON "core_rule_secrets" ("_seq");
CREATE TABLE "core_rules" (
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
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_rules:trigger_ref,enabled" ON "core_rules" ("trigger_ref", "enabled");
CREATE INDEX "ix_core_rules:owner" ON "core_rules" ("owner");
CREATE INDEX "ix_core_rules:enabled,next_run_at" ON "core_rules" ("enabled", "next_run_at");
CREATE INDEX "ix_core_rules:_seq" ON "core_rules" ("_seq");
CREATE TABLE "core_webhook_deliveries" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "body" TEXT,
    "delivery_id" TEXT NOT NULL,
    "event" TEXT,
    "received_at" INTEGER NOT NULL CONSTRAINT "ck_core_webhook_deliveries_received_at" CHECK ("received_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "source" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_webhook_deliveries:source,delivery_id" ON "core_webhook_deliveries" ("source", "delivery_id");
CREATE INDEX "ix_core_webhook_deliveries:received_at" ON "core_webhook_deliveries" ("received_at");
CREATE INDEX "ix_core_webhook_deliveries:_seq" ON "core_webhook_deliveries" ("_seq");
-- down
-- This step loses the data of: core_classifications, core_classifier_labels, core_classifier_usage, core_rule_runs, core_rule_secrets, core_rules, core_webhook_deliveries
DROP TABLE "core_classifications";
DROP TABLE "core_classifier_labels";
DROP TABLE "core_classifier_usage";
DROP TABLE "core_rule_runs";
DROP TABLE "core_rule_secrets";
DROP TABLE "core_rules";
DROP TABLE "core_webhook_deliveries";
