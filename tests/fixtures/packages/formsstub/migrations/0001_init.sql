-- ferrobase migration, format 1
-- up
CREATE TABLE "formsstub_order_lines" (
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
CREATE INDEX "ix_formsstub_order_lines:parent" ON "formsstub_order_lines" ("parent");
CREATE INDEX "ix_formsstub_order_lines:_seq" ON "formsstub_order_lines" ("_seq");
CREATE TABLE "formsstub_orders" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "fields" TEXT CONSTRAINT "ck_formsstub_orders_fields" CHECK (json_valid("fields")),
    "form" TEXT REFERENCES "core_forms"("id") ON DELETE RESTRICT,
    "name" TEXT NOT NULL,
    "subtotal" REAL NOT NULL DEFAULT 0.0,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_formsstub_orders:_seq" ON "formsstub_orders" ("_seq");
CREATE TABLE "formsstub_widget_files" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "field" TEXT NOT NULL,
    "file" TEXT CONSTRAINT "ck_formsstub_widget_files_file" CHECK (length("file") = 26),
    "name" TEXT,
    "size" INTEGER CONSTRAINT "ck_formsstub_widget_files_size" CHECK ("size" BETWEEN -9007199254740991 AND 9007199254740991),
    "uploaded_by" TEXT REFERENCES "users"("id") ON DELETE SET NULL,
    "widget" TEXT NOT NULL REFERENCES "formsstub_widgets"("id") ON DELETE CASCADE,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_formsstub_widget_files:widget" ON "formsstub_widget_files" ("widget");
CREATE INDEX "ix_formsstub_widget_files:_seq" ON "formsstub_widget_files" ("_seq");
CREATE TABLE "formsstub_widgets" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "due" TEXT,
    "fields" TEXT CONSTRAINT "ck_formsstub_widgets_fields" CHECK (json_valid("fields")),
    "form" TEXT REFERENCES "core_forms"("id") ON DELETE RESTRICT,
    "name" TEXT NOT NULL,
    "notes" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_formsstub_widgets:_seq" ON "formsstub_widgets" ("_seq");
-- down
-- This step loses the data of: formsstub_order_lines, formsstub_orders, formsstub_widget_files, formsstub_widgets
-- This step frees the files of: formsstub/widget_files.file
DROP TABLE "formsstub_order_lines";
DROP TABLE "formsstub_orders";
DROP TABLE "formsstub_widget_files";
DROP TABLE "formsstub_widgets";
