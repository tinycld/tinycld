-- ferrobase migration, format 1
-- up
CREATE INDEX "ix_core_comment_mentions:target_collection,target_id" ON "core_comment_mentions" ("target_collection", "target_id");
-- down
DROP INDEX "ix_core_comment_mentions:target_collection,target_id";
