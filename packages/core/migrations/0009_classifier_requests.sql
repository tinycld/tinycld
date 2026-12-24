-- ferrobase migration, format 1
-- up
CREATE TABLE "core_classifier_requests" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "app" TEXT NOT NULL,
    "collection" TEXT NOT NULL,
    "created" INTEGER NOT NULL CONSTRAINT "ck_core_classifier_requests_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "preview" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_classifier_requests_preview" CHECK ("preview" IN (0, 1)),
    "record_id" TEXT NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_core_classifier_requests_step" CHECK ("step" BETWEEN -9007199254740991 AND 9007199254740991),
    "user" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_core_classifier_requests:user,collection,record_id" ON "core_classifier_requests" ("user", "collection", "record_id");
CREATE INDEX "ix_core_classifier_requests:_seq" ON "core_classifier_requests" ("_seq");
-- down
-- This step loses the data of: core_classifier_requests
DROP TABLE "core_classifier_requests";
