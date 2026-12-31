-- ferrobase migration, format 1
-- up
CREATE TABLE "livestub_pages" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "access" TEXT NOT NULL CONSTRAINT "ck_livestub_pages_access" CHECK ("access" IN ('edit', 'read', 'none')),
    "body" TEXT NOT NULL CONSTRAINT "ck_livestub_pages_body" CHECK (length("body") = 26 AND "body" GLOB '[0-7]*'),
    "body_text" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "title" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_livestub_pages:_seq" ON "livestub_pages" ("_seq");
-- down
-- This step loses the data of: livestub_pages
-- This step drops the documents of: livestub/pages.body
DROP TABLE "livestub_pages";
