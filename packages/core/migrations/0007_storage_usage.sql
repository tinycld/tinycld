-- ferrobase migration, format 1
-- up
CREATE TABLE "core_storage_usage" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "bytes" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_storage_usage_bytes" CHECK ("bytes" BETWEEN -9007199254740991 AND 9007199254740991),
    "entry" TEXT NOT NULL,
    "package" TEXT NOT NULL,
    "recounted" INTEGER CONSTRAINT "ck_core_storage_usage_recounted" CHECK ("recounted" BETWEEN -8640000000000000 AND 8640000000000000),
    "user" TEXT REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_core_storage_usage:user" ON "core_storage_usage" ("user");
CREATE UNIQUE INDEX "ix_core_storage_usage:entry" ON "core_storage_usage" ("entry");
CREATE INDEX "ix_core_storage_usage:_seq" ON "core_storage_usage" ("_seq");
-- down
-- This step loses the data of: core_storage_usage
DROP TABLE "core_storage_usage";
