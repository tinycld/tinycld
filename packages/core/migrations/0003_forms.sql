-- ferrobase migration, format 1
-- up
CREATE TABLE "core_form_publications" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "allowed_domains" TEXT NOT NULL DEFAULT '',
    "confirmation" TEXT NOT NULL DEFAULT '',
    "enabled" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_form_publications_enabled" CHECK ("enabled" IN (0, 1)),
    "form" TEXT NOT NULL REFERENCES "core_forms"("id") ON DELETE CASCADE,
    "max_upload_mb" INTEGER NOT NULL DEFAULT 25 CONSTRAINT "ck_core_form_publications_max_upload_mb" CHECK ("max_upload_mb" BETWEEN -9007199254740991 AND 9007199254740991),
    "require_pow" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_form_publications_require_pow" CHECK ("require_pow" IN (0, 1)),
    "retention_days" INTEGER NOT NULL DEFAULT 90 CONSTRAINT "ck_core_form_publications_retention_days" CHECK ("retention_days" BETWEEN -9007199254740991 AND 9007199254740991),
    "token" TEXT NOT NULL DEFAULT '',
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_form_publications:form" ON "core_form_publications" ("form");
CREATE UNIQUE INDEX "ix_core_form_publications:token" ON "core_form_publications" ("token");
CREATE INDEX "ix_core_form_publications:_seq" ON "core_form_publications" ("_seq");
CREATE TABLE "core_form_submission_files" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "field" TEXT NOT NULL,
    "file" TEXT NOT NULL CONSTRAINT "ck_core_form_submission_files_file" CHECK (length("file") = 26),
    "name" TEXT NOT NULL,
    "size" INTEGER NOT NULL CONSTRAINT "ck_core_form_submission_files_size" CHECK ("size" BETWEEN -9007199254740991 AND 9007199254740991),
    "submission" TEXT NOT NULL REFERENCES "core_form_submissions"("id") ON DELETE CASCADE,
    "uploaded_by" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_form_submission_files:submission" ON "core_form_submission_files" ("submission");
CREATE INDEX "ix_core_form_submission_files:_seq" ON "core_form_submission_files" ("_seq");
CREATE TABLE "core_form_submissions" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "answers" TEXT NOT NULL CONSTRAINT "ck_core_form_submissions_answers" CHECK (json_valid("answers")),
    "client_id" TEXT NOT NULL,
    "created" INTEGER NOT NULL CONSTRAINT "ck_core_form_submissions_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "form" TEXT NOT NULL REFERENCES "core_forms"("id") ON DELETE RESTRICT,
    "ip_hash" TEXT,
    "publication" TEXT NOT NULL REFERENCES "core_form_publications"("id") ON DELETE RESTRICT,
    "user_agent" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_form_submissions:publication,client_id" ON "core_form_submissions" ("publication", "client_id");
CREATE INDEX "ix_core_form_submissions:form,created" ON "core_form_submissions" ("form", "created");
CREATE INDEX "ix_core_form_submissions:publication,created" ON "core_form_submissions" ("publication", "created");
CREATE INDEX "ix_core_form_submissions:_seq" ON "core_form_submissions" ("_seq");
CREATE TABLE "core_forms" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "archived" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_forms_archived" CHECK ("archived" IN (0, 1)),
    "definition" TEXT NOT NULL CONSTRAINT "ck_core_forms_definition" CHECK (json_valid("definition")),
    "host" TEXT NOT NULL,
    "is_default" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_forms_is_default" CHECK ("is_default" IN (0, 1)),
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_forms_position" CHECK ("position" BETWEEN -9007199254740991 AND 9007199254740991),
    "slug" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_forms:host,slug" ON "core_forms" ("host", "slug");
CREATE INDEX "ix_core_forms:host,position" ON "core_forms" ("host", "position");
CREATE INDEX "ix_core_forms:_seq" ON "core_forms" ("_seq");
-- down
-- This step loses the data of: core_form_publications, core_form_submission_files, core_form_submissions, core_forms
-- This step frees the files of: core/form_submission_files.file
DROP TABLE "core_form_publications";
DROP TABLE "core_form_submission_files";
DROP TABLE "core_form_submissions";
DROP TABLE "core_forms";
