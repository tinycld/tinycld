-- ferrobase migration, format 1
-- up
CREATE TABLE "salesstub_floors" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "currency" TEXT,
    "floor" INTEGER CONSTRAINT "ck_salesstub_floors_floor" CHECK ("floor" BETWEEN -9007199254740991 AND 9007199254740991),
    "name" TEXT,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_salesstub_floors:_seq" ON "salesstub_floors" ("_seq");
CREATE TABLE "salesstub_returns" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "amount" INTEGER CONSTRAINT "ck_salesstub_returns_amount" CHECK ("amount" BETWEEN -9007199254740991 AND 9007199254740991),
    "currency" TEXT,
    "customer" TEXT,
    "day" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "team" TEXT REFERENCES "salesstub_teams"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_salesstub_returns:owner" ON "salesstub_returns" ("owner");
CREATE INDEX "ix_salesstub_returns:team" ON "salesstub_returns" ("team");
CREATE INDEX "ix_salesstub_returns:_seq" ON "salesstub_returns" ("_seq");
CREATE TABLE "salesstub_sales" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "amount" INTEGER CONSTRAINT "ck_salesstub_sales_amount" CHECK ("amount" BETWEEN -9007199254740991 AND 9007199254740991),
    "booked_on" TEXT,
    "cost" INTEGER CONSTRAINT "ck_salesstub_sales_cost" CHECK ("cost" BETWEEN -9007199254740991 AND 9007199254740991),
    "created" INTEGER NOT NULL DEFAULT 0 CONSTRAINT "ck_salesstub_sales_created" CHECK ("created" BETWEEN -8640000000000000 AND 8640000000000000),
    "currency" TEXT,
    "customer" TEXT,
    "day" TEXT,
    "owner" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "quantity" INTEGER CONSTRAINT "ck_salesstub_sales_quantity" CHECK ("quantity" BETWEEN -9007199254740991 AND 9007199254740991),
    "status" TEXT CONSTRAINT "ck_salesstub_sales_status" CHECK ("status" IN ('open', 'paid')),
    "team" TEXT REFERENCES "salesstub_teams"("id") ON DELETE SET NULL,
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_salesstub_sales:owner" ON "salesstub_sales" ("owner");
CREATE INDEX "ix_salesstub_sales:team" ON "salesstub_sales" ("team");
CREATE INDEX "ix_salesstub_sales:_seq" ON "salesstub_sales" ("_seq");
CREATE TABLE "salesstub_teams" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "name" TEXT NOT NULL,
    "region" TEXT CONSTRAINT "ck_salesstub_teams_region" CHECK ("region" IN ('north', 'south', 'east')),
    "_version" INTEGER NOT NULL DEFAULT 1,
    "_seq" INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX "ix_salesstub_teams:_seq" ON "salesstub_teams" ("_seq");
-- down
-- This step loses the data of: salesstub_floors, salesstub_returns, salesstub_sales, salesstub_teams
DROP TABLE "salesstub_floors";
DROP TABLE "salesstub_returns";
DROP TABLE "salesstub_sales";
DROP TABLE "salesstub_teams";
