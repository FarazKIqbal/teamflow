-- Stop before changing any account if two existing logins would collide.
BEGIN;
LOCK TABLE "User" IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT lower(trim(email)) FROM "User" GROUP BY lower(trim(email)) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Resolve accounts with matching lowercase emails before migrating';
  END IF;
END $$;
UPDATE "User" SET email = lower(trim(email)) WHERE email <> lower(trim(email));
COMMIT;
