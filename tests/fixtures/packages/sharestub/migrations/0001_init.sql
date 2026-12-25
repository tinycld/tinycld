-- ferrobase migration, format 1
-- up
CREATE TABLE "sharestub_documents" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "content" TEXT NOT NULL CONSTRAINT "ck_sharestub_documents_content" CHECK (length("content") = 26),
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "title" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_sharestub_documents:owner" ON "sharestub_documents" ("owner");
CREATE INDEX "ix_sharestub_documents:_seq" ON "sharestub_documents" ("_seq");
CREATE TABLE "sharestub_share_links" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "day_downloads" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_sharestub_share_links_day_downloads" CHECK ("day_downloads" BETWEEN -9007199254740991 AND 9007199254740991),
    "document" TEXT NOT NULL REFERENCES "sharestub_documents"("id") ON DELETE CASCADE,
    "download_day" TEXT,
    "downloads" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_sharestub_share_links_downloads" CHECK ("downloads" BETWEEN -9007199254740991 AND 9007199254740991),
    "expires_at" INTEGER CONSTRAINT "ck_sharestub_share_links_expires_at" CHECK ("expires_at" BETWEEN -8640000000000000 AND 8640000000000000),
    "is_active" INTEGER NOT NULL CONSTRAINT "ck_sharestub_share_links_is_active" CHECK ("is_active" IN (0, 1)),
    "owner" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "role" TEXT NOT NULL CONSTRAINT "ck_sharestub_share_links_role" CHECK ("role" IN ('viewer', 'commentor', 'editor')),
    "token" TEXT NOT NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE UNIQUE INDEX "ix_sharestub_share_links:token" ON "sharestub_share_links" ("token");
CREATE INDEX "ix_sharestub_share_links:document" ON "sharestub_share_links" ("document");
CREATE INDEX "ix_sharestub_share_links:_seq" ON "sharestub_share_links" ("_seq");
-- down
-- This step loses the data of: sharestub_documents, sharestub_share_links
-- This step frees the files of: sharestub/documents.content
DROP TABLE "sharestub_documents";
DROP TABLE "sharestub_share_links";
