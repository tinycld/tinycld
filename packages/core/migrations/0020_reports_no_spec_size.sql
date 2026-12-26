-- ferrobase migration, format 1
-- up
-- This step loses the data of: core_reports.spec_size
CREATE TABLE "_new_core_reports" (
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
    "title" TEXT NOT NULL,
    "updated" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_reports_updated" CHECK ("updated" BETWEEN -8640000000000000 AND 8640000000000000),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_core_reports" ("id", "broken", "description", "owner", "published", "published_by", "shipped_key", "shipped_revision", "source", "spec", "title", "updated", "_version", "_seq")
SELECT "id", "broken", "description", "owner", "published", "published_by", "shipped_key", "shipped_revision", "source", "spec", "title", "updated", "_version", "_seq" FROM "core_reports";
DROP TABLE "core_reports";
ALTER TABLE "_new_core_reports" RENAME TO "core_reports";
CREATE INDEX "ix_core_reports:owner" ON "core_reports" ("owner");
CREATE INDEX "ix_core_reports:source" ON "core_reports" ("source");
CREATE INDEX "ix_core_reports:published" ON "core_reports" ("published");
CREATE UNIQUE INDEX "ix_core_reports:shipped_key" ON "core_reports" ("shipped_key");
CREATE INDEX "ix_core_reports:_seq" ON "core_reports" ("_seq");
-- down
ALTER TABLE "core_reports" ADD COLUMN "spec_size" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_reports_spec_size" CHECK ("spec_size" BETWEEN -9007199254740991 AND 9007199254740991);
