-- ferrobase migration, format 1
-- up
DROP INDEX "ix_core_notifications:record_collection,record_id";
CREATE INDEX "ix_core_notifications:record_collection,record_id,id" ON "core_notifications" ("record_collection", "record_id", "id");
CREATE INDEX "ix_core_notifications:user,is_read,id" ON "core_notifications" ("user", "is_read", "id");
-- down
DROP INDEX "ix_core_notifications:record_collection,record_id,id";
DROP INDEX "ix_core_notifications:user,is_read,id";
CREATE INDEX "ix_core_notifications:record_collection,record_id" ON "core_notifications" ("record_collection", "record_id");
