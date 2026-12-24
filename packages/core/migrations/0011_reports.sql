-- ferrobase migration, format 1
-- up
CREATE TABLE "core_report_shares" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "group_id" TEXT REFERENCES "user_groups"("id") ON DELETE CASCADE,
    "report" TEXT NOT NULL REFERENCES "core_reports"("id") ON DELETE CASCADE,
    "role" TEXT NOT NULL CONSTRAINT "ck_core_report_shares_role" CHECK ("role" IN ('viewer', 'editor')),
    "user" TEXT REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_report_shares:report,user" ON "core_report_shares" ("report", "user");
CREATE UNIQUE INDEX "ix_core_report_shares:report,group_id" ON "core_report_shares" ("report", "group_id");
CREATE INDEX "ix_core_report_shares:user" ON "core_report_shares" ("user");
CREATE INDEX "ix_core_report_shares:group_id" ON "core_report_shares" ("group_id");
CREATE INDEX "ix_core_report_shares:_seq" ON "core_report_shares" ("_seq");
CREATE TABLE "core_reports" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "broken" TEXT CONSTRAINT "ck_core_reports_broken" CHECK (json_valid("broken")),
    "description" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
    "published" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_reports_published" CHECK ("published" IN (0, 1)),
    "published_by" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "shipped_key" TEXT,
    "shipped_revision" INTEGER CONSTRAINT "ck_core_reports_shipped_revision" CHECK ("shipped_revision" BETWEEN -9007199254740991 AND 9007199254740991),
    "source" TEXT,
    "spec" TEXT NOT NULL CONSTRAINT "ck_core_reports_spec" CHECK (json_valid("spec")),
    "spec_size" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_reports_spec_size" CHECK ("spec_size" BETWEEN -9007199254740991 AND 9007199254740991),
    "title" TEXT NOT NULL,
    "updated" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_reports_updated" CHECK ("updated" BETWEEN -8640000000000000 AND 8640000000000000),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_reports:owner" ON "core_reports" ("owner");
CREATE INDEX "ix_core_reports:source" ON "core_reports" ("source");
CREATE INDEX "ix_core_reports:published" ON "core_reports" ("published");
CREATE UNIQUE INDEX "ix_core_reports:shipped_key" ON "core_reports" ("shipped_key");
CREATE INDEX "ix_core_reports:_seq" ON "core_reports" ("_seq");
-- down
-- This step loses the data of: core_report_shares, core_reports
DROP TABLE "core_report_shares";
DROP TABLE "core_reports";
