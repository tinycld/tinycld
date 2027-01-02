-- ferrobase migration, format 1
-- up
CREATE TABLE "_new_automationstub_gizmos" (
    "id" TEXT NOT NULL UNIQUE,
    "label" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "private_note" TEXT,
    "shared" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_automationstub_gizmos_shared" CHECK ("shared" IN (0, 1)),
    "title" TEXT NOT NULL,
    "twin" TEXT REFERENCES "automationstub_gizmos"("id") ON DELETE SET NULL,
    "watcher" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0,
    "_doc" INTEGER PRIMARY KEY
) STRICT;
INSERT INTO "_new_automationstub_gizmos" ("id", "label", "owner", "private_note", "shared", "title", "twin", "watcher", "_version", "_seq")
SELECT "id", "label", "owner", "private_note", "shared", "title", "twin", "watcher", "_version", "_seq" FROM "automationstub_gizmos";
DROP TABLE "automationstub_gizmos";
ALTER TABLE "_new_automationstub_gizmos" RENAME TO "automationstub_gizmos";
CREATE INDEX "ix_automationstub_gizmos:owner" ON "automationstub_gizmos" ("owner");
CREATE INDEX "ix_automationstub_gizmos:watcher" ON "automationstub_gizmos" ("watcher");
CREATE INDEX "ix_automationstub_gizmos:twin" ON "automationstub_gizmos" ("twin");
CREATE INDEX "ix_automationstub_gizmos:_seq" ON "automationstub_gizmos" ("_seq");
CREATE VIRTUAL TABLE "_automationstub_gizmos:fts" USING fts5(
    "title",
    content='automationstub_gizmos', content_rowid='_doc',
    tokenize='unicode61 remove_diacritics 2', prefix='2 3'
);
INSERT INTO "_automationstub_gizmos:fts"("_automationstub_gizmos:fts") VALUES ('rebuild');
CREATE TRIGGER "_automationstub_gizmos:fts_ai" AFTER INSERT ON "automationstub_gizmos" BEGIN
    INSERT INTO "_automationstub_gizmos:fts"(rowid, "title") VALUES (new."_doc", new."title");
END;
CREATE TRIGGER "_automationstub_gizmos:fts_ad" AFTER DELETE ON "automationstub_gizmos" BEGIN
    INSERT INTO "_automationstub_gizmos:fts"("_automationstub_gizmos:fts", rowid, "title") VALUES ('delete', old."_doc", old."title");
END;
CREATE TRIGGER "_automationstub_gizmos:fts_au" AFTER UPDATE OF "title", "_doc" ON "automationstub_gizmos"
WHEN old."title" IS NOT new."title" OR old."_doc" IS NOT new."_doc" BEGIN
    INSERT INTO "_automationstub_gizmos:fts"("_automationstub_gizmos:fts", rowid, "title") VALUES ('delete', old."_doc", old."title");
    INSERT INTO "_automationstub_gizmos:fts"(rowid, "title") VALUES (new."_doc", new."title");
END;
-- down
DROP TRIGGER "_automationstub_gizmos:fts_ad";
DROP TRIGGER "_automationstub_gizmos:fts_ai";
DROP TRIGGER "_automationstub_gizmos:fts_au";
DROP TABLE "_automationstub_gizmos:fts";
CREATE TABLE "_new_automationstub_gizmos" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "label" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "private_note" TEXT,
    "shared" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_automationstub_gizmos_shared" CHECK ("shared" IN (0, 1)),
    "title" TEXT NOT NULL,
    "watcher" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0,
    "twin" TEXT REFERENCES "automationstub_gizmos"("id") ON DELETE SET NULL
) STRICT;
INSERT INTO "_new_automationstub_gizmos" ("id", "label", "owner", "private_note", "shared", "title", "watcher", "_version", "_seq", "twin")
SELECT "id", "label", "owner", "private_note", "shared", "title", "watcher", "_version", "_seq", "twin" FROM "automationstub_gizmos";
DROP TABLE "automationstub_gizmos";
ALTER TABLE "_new_automationstub_gizmos" RENAME TO "automationstub_gizmos";
CREATE INDEX "ix_automationstub_gizmos:_seq" ON "automationstub_gizmos" ("_seq");
CREATE INDEX "ix_automationstub_gizmos:owner" ON "automationstub_gizmos" ("owner");
CREATE INDEX "ix_automationstub_gizmos:twin" ON "automationstub_gizmos" ("twin");
CREATE INDEX "ix_automationstub_gizmos:watcher" ON "automationstub_gizmos" ("watcher");
