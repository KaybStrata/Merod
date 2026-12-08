-- Skills, points and rules dedicated to AllSee: scope 'allsee' applies only to AllSee's trades and its prompt box.
ALTER TABLE skills DROP CONSTRAINT IF EXISTS skills_scope_check;
ALTER TABLE skills ADD CONSTRAINT skills_scope_check CHECK (scope IN ('all', 'bots', 'bot', 'prompts', 'allsee'));
