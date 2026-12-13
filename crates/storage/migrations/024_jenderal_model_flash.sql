-- The Cloud model was renamed irham-model-flash -> jenderal-model-flash on the
-- router (which still accepts the old name). Move the saved model, sessions and
-- agent profiles to the new name; usage history keeps the name it was billed as.
UPDATE models SET id = 'jenderalcode-cloud/jenderal-model-flash', model_name = 'jenderal-model-flash',
       display_name = CASE WHEN display_name = 'irham-model-flash' THEN 'jenderal-model-flash' ELSE display_name END
 WHERE provider_id = 'jenderalcode-cloud' AND model_name = 'irham-model-flash'
   AND NOT EXISTS (SELECT 1 FROM models WHERE provider_id = 'jenderalcode-cloud' AND model_name = 'jenderal-model-flash');
DELETE FROM models WHERE provider_id = 'jenderalcode-cloud' AND model_name = 'irham-model-flash';
UPDATE sessions SET model_name = 'jenderal-model-flash'
 WHERE provider_id = 'jenderalcode-cloud' AND model_name = 'irham-model-flash';
UPDATE agent_profiles SET model_id = 'jenderal-model-flash'
 WHERE provider_id = 'jenderalcode-cloud' AND model_id = 'irham-model-flash';
