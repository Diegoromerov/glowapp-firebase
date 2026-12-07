-- 216: Disable QA user for F2-12 testing
UPDATE usuarios SET is_active = false WHERE email = 'qa-cliente-f4@test.invalid';
