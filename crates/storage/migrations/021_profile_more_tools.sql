-- New read-only tools (todo_read, lsp, question) for the built-in Plan and
-- Review profiles, whose tool allowlists are stored. Each appended once.
-- (web_search sends queries to an external service: left to the user.)
UPDATE agent_profiles
SET allowed_tools_json = json_insert(allowed_tools_json, '$[#]', 'todo_read')
WHERE built_in = 1 AND id IN ('plan', 'review')
  AND json_valid(allowed_tools_json)
  AND NOT EXISTS (SELECT 1 FROM json_each(agent_profiles.allowed_tools_json) WHERE value = 'todo_read');

UPDATE agent_profiles
SET allowed_tools_json = json_insert(allowed_tools_json, '$[#]', 'lsp')
WHERE built_in = 1 AND id IN ('plan', 'review')
  AND json_valid(allowed_tools_json)
  AND NOT EXISTS (SELECT 1 FROM json_each(agent_profiles.allowed_tools_json) WHERE value = 'lsp');

UPDATE agent_profiles
SET allowed_tools_json = json_insert(allowed_tools_json, '$[#]', 'question')
WHERE built_in = 1 AND id IN ('plan', 'review')
  AND json_valid(allowed_tools_json)
  AND NOT EXISTS (SELECT 1 FROM json_each(agent_profiles.allowed_tools_json) WHERE value = 'question');
