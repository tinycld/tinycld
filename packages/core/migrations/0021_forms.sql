-- ferrobase migration, format 1
-- up
CREATE TABLE "_new_core_form_submissions" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "answers" TEXT NOT NULL CONSTRAINT "ck_core_form_submissions_answers" CHECK (json_valid("answers") AND octet_length("answers") <= 1048576),
    "client_id" TEXT NOT NULL,
    "created" INTEGER NOT NULL CONSTRAINT "ck_core_form_submissions_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "form" TEXT NOT NULL REFERENCES "core_forms"("id") ON DELETE RESTRICT,
    "ip_hash" TEXT,
    "publication" TEXT NOT NULL REFERENCES "core_form_publications"("id") ON DELETE RESTRICT,
    "user_agent" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_form_submissions" ("id", "answers", "client_id", "created", "form", "ip_hash", "publication", "user_agent", "_version", "_seq")
SELECT "id", "answers", "client_id", "created", "form", "ip_hash", "publication", "user_agent", "_version", "_seq" FROM "core_form_submissions";
DROP TABLE "core_form_submissions";
ALTER TABLE "_new_core_form_submissions" RENAME TO "core_form_submissions";
CREATE UNIQUE INDEX "ix_core_form_submissions:publication,client_id" ON "core_form_submissions" ("publication", "client_id");
CREATE INDEX "ix_core_form_submissions:form,created" ON "core_form_submissions" ("form", "created");
CREATE INDEX "ix_core_form_submissions:publication,created,id" ON "core_form_submissions" ("publication", "created", "id");
CREATE INDEX "ix_core_form_submissions:_seq" ON "core_form_submissions" ("_seq");
CREATE TABLE "_new_core_forms" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "archived" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_forms_archived" CHECK ("archived" IN (0, 1)),
    "definition" TEXT NOT NULL CONSTRAINT "ck_core_forms_definition" CHECK (json_valid("definition") AND octet_length("definition") <= 32768),
    "host" TEXT NOT NULL,
    "is_default" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_forms_is_default" CHECK ("is_default" IN (0, 1)),
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_forms_position" CHECK ("position" BETWEEN -9007199254740991 AND 9007199254740991),
    "slug" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_forms" ("id", "archived", "definition", "host", "is_default", "name", "position", "slug", "_version", "_seq")
SELECT "id", "archived", "definition", "host", "is_default", "name", "position", "slug", "_version", "_seq" FROM "core_forms";
DROP TABLE "core_forms";
ALTER TABLE "_new_core_forms" RENAME TO "core_forms";
CREATE UNIQUE INDEX "ix_core_forms:host,slug" ON "core_forms" ("host", "slug");
CREATE INDEX "ix_core_forms:host,position" ON "core_forms" ("host", "position");
CREATE INDEX "ix_core_forms:_seq" ON "core_forms" ("_seq");
-- down
-- This step loses the data of: core_form_submissions.answers, core_forms.definition
-- This step reads text that is valid JSON as JSON, not as a string: core_form_submissions.answers, core_forms.definition
CREATE TABLE "_new_core_form_submissions" (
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
INSERT INTO "_new_core_form_submissions" ("id", "answers", "client_id", "created", "form", "ip_hash", "publication", "user_agent", "_version", "_seq")
SELECT "id", CASE WHEN "answers" IS NULL THEN NULL WHEN json_valid("answers") THEN "answers" ELSE json_quote("answers") END, "client_id", "created", "form", "ip_hash", "publication", "user_agent", "_version", "_seq" FROM "core_form_submissions";
DROP TABLE "core_form_submissions";
ALTER TABLE "_new_core_form_submissions" RENAME TO "core_form_submissions";
CREATE INDEX "ix_core_form_submissions:_seq" ON "core_form_submissions" ("_seq");
CREATE INDEX "ix_core_form_submissions:form,created" ON "core_form_submissions" ("form", "created");
CREATE UNIQUE INDEX "ix_core_form_submissions:publication,client_id" ON "core_form_submissions" ("publication", "client_id");
CREATE INDEX "ix_core_form_submissions:publication,created,id" ON "core_form_submissions" ("publication", "created", "id");
CREATE TABLE "_new_core_forms" (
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
INSERT INTO "_new_core_forms" ("id", "archived", "definition", "host", "is_default", "name", "position", "slug", "_version", "_seq")
SELECT "id", "archived", CASE WHEN "definition" IS NULL THEN NULL WHEN json_valid("definition") THEN "definition" ELSE json_quote("definition") END, "host", "is_default", "name", "position", "slug", "_version", "_seq" FROM "core_forms";
DROP TABLE "core_forms";
ALTER TABLE "_new_core_forms" RENAME TO "core_forms";
CREATE INDEX "ix_core_forms:_seq" ON "core_forms" ("_seq");
CREATE INDEX "ix_core_forms:host,position" ON "core_forms" ("host", "position");
CREATE UNIQUE INDEX "ix_core_forms:host,slug" ON "core_forms" ("host", "slug");
