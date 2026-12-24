-- +goose Up

-- Preserve the uploader independently from the legacy service-owner column.
ALTER TABLE memory_stored_files
    ADD COLUMN uploaded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

UPDATE memory_stored_files
SET uploaded_by_user_id = user_id
WHERE uploaded_by_user_id IS NULL;

-- Existing files remain personally owned, including files linked to memory
-- instances. New organization-owned files are registered when created.
INSERT INTO resource_ownership (
    resource_type, resource_id, owner_type, owner_user_id,
    owner_organization_id, service_owner_id, created_by
)
SELECT 'stored_file', f.id, 'user', f.user_id, NULL, f.user_id,
       f.uploaded_by_user_id
FROM memory_stored_files f
ON CONFLICT (resource_type, resource_id) DO NOTHING;

CREATE INDEX memory_file_ingest_tasks_owner_task_idx
    ON memory_file_ingest_tasks(owner_type, owner_id, created_at DESC);

-- +goose Down
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM resource_ownership WHERE resource_type = 'stored_file' AND owner_type = 'organization') THEN
        RAISE EXCEPTION 'organization-owned files exist; export them before rollback';
    END IF;
END $$;

DELETE FROM resource_ownership WHERE resource_type = 'stored_file';
DROP INDEX IF EXISTS memory_file_ingest_tasks_owner_task_idx;
ALTER TABLE memory_stored_files DROP COLUMN IF EXISTS uploaded_by_user_id;