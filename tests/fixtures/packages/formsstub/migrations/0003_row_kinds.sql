-- ferrobase migration, format 1
-- up
ALTER TABLE "formsstub_order_lines" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'line';
ALTER TABLE "formsstub_order_lines" ADD COLUMN "note" TEXT;
-- down
-- This step loses the data of: formsstub_order_lines.kind, formsstub_order_lines.note
CREATE TABLE "_new_formsstub_order_lines" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "amount" REAL,
    "item" TEXT,
    "parent" TEXT NOT NULL REFERENCES "formsstub_orders"("id") ON DELETE CASCADE,
    "position" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_formsstub_order_lines_position" CHECK ("position" BETWEEN -9007199254740991 AND 9007199254740991),
    "qty" REAL,
    "rate" REAL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO "_new_formsstub_order_lines" ("id", "amount", "item", "parent", "position", "qty", "rate", "_version", "_seq")
SELECT "id", "amount", "item", "parent", "position", "qty", "rate", "_version", "_seq" FROM "formsstub_order_lines";
DROP TABLE "formsstub_order_lines";
ALTER TABLE "_new_formsstub_order_lines" RENAME TO "formsstub_order_lines";
CREATE INDEX "ix_formsstub_order_lines:_seq" ON "formsstub_order_lines" ("_seq");
CREATE INDEX "ix_formsstub_order_lines:parent" ON "formsstub_order_lines" ("parent");
