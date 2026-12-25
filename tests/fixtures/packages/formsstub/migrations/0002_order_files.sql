-- ferrobase migration, format 1
-- up
CREATE TABLE "formsstub_order_files" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "field" TEXT NOT NULL,
    "file" TEXT CONSTRAINT "ck_formsstub_order_files_file" CHECK (length("file") = 26),
    "name" TEXT,
    "order_name" TEXT,
    "parent" TEXT NOT NULL REFERENCES "formsstub_orders"("id") ON DELETE CASCADE,
    "size" INTEGER CONSTRAINT "ck_formsstub_order_files_size" CHECK ("size" BETWEEN -9007199254740991 AND 9007199254740991),
    "uploaded_by" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_formsstub_order_files:parent" ON "formsstub_order_files" ("parent");
CREATE INDEX "ix_formsstub_order_files:_seq" ON "formsstub_order_files" ("_seq");
-- down
-- This step loses the data of: formsstub_order_files
-- This step frees the files of: formsstub/order_files.file
DROP TABLE "formsstub_order_files";
