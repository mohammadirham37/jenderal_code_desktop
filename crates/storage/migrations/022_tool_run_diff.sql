-- Diff of what a file-changing tool run wrote (fs_write, fs_edit,
-- fs_multi_edit, apply_patch), shown inline in the chat.
ALTER TABLE tool_runs ADD COLUMN diff TEXT;
