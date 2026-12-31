-- ferrobase migration, format 1
-- up
ALTER TABLE "formsstub_order_lines" ADD COLUMN "who" TEXT REFERENCES "users"("id") ON DELETE SET NULL;
ALTER TABLE "formsstub_widgets" ADD COLUMN "lead" TEXT REFERENCES "users"("id") ON DELETE SET NULL;
-- down
-- This step loses the data of: formsstub_order_lines.who, formsstub_widgets.lead
CREATE TABLE "_new_formsstub_order_lines" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "amount" REAL,
    "item" TEXT,
    "parent" TEXT NOT NULL REFERENCES "formsstub_orders"("id") ON DELETE CASCADE,
    "position" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_formsstub_order_lines_position" CHECK ("position" BETWEEN -9007199254740991 AND 9007199254740991),
    "qty" REAL,
    "rate" REAL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0,
    "kind" TEXT NOT NULL DEFAULT 'line',
    "note" TEXT
) STRICT;
INSERT INTO "_new_formsstub_order_lines" ("id", "amount", "item", "parent", "position", "qty", "rate", "_version", "_seq", "kind", "note")
SELECT "id", "amount", "item", "parent", "position", "qty", "rate", "_version", "_seq", "kind", "note" FROM "formsstub_order_lines";
DROP TABLE "formsstub_order_lines";
ALTER TABLE "_new_formsstub_order_lines" RENAME TO "formsstub_order_lines";
CREATE INDEX "ix_formsstub_order_lines:_seq" ON "formsstub_order_lines" ("_seq");
CREATE INDEX "ix_formsstub_order_lines:parent" ON "formsstub_order_lines" ("parent");
CREATE TABLE "_new_formsstub_widgets" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "due" TEXT,
    "fields" TEXT CONSTRAINT "ck_formsstub_widgets_fields" CHECK (json_valid("fields")),
    "form" TEXT REFERENCES "core_forms"("id") ON DELETE RESTRICT,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_formsstub_widgets" ("id", "due", "fields", "form", "name", "notes", "_version", "_seq")
SELECT "id", "due", "fields", "form", "name", "notes", "_version", "_seq" FROM "formsstub_widgets";
DROP TABLE "formsstub_widgets";
ALTER TABLE "_new_formsstub_widgets" RENAME TO "formsstub_widgets";
CREATE INDEX "ix_formsstub_widgets:_seq" ON "formsstub_widgets" ("_seq");
