-- Sign in with Google: the Google account a user is linked to.
ALTER TABLE "users" ADD COLUMN "google_sub" VARCHAR(64);
CREATE UNIQUE INDEX "users_google_sub_key" ON "users"("google_sub");

-- Unique business names (ADR-0015). "Botan Supermarket", "botan  supermarket " and
-- "BOTAN SUPERMARKET" are the same name.
CREATE FUNCTION daljir_business_name_key(raw TEXT) RETURNS TEXT
  LANGUAGE sql IMMUTABLE STRICT
  AS $$ SELECT lower(regexp_replace(btrim(raw), '\s+', ' ', 'g')) $$;

-- Businesses that already share a name keep it in order of age: the oldest keeps
-- the name, later ones get " (2)", " (3)" so the unique index can be built.
WITH ranked AS (
  SELECT "id",
         row_number() OVER (PARTITION BY daljir_business_name_key("name") ORDER BY "created_at", "id") AS position
  FROM "tenants"
)
UPDATE "tenants" AS t
SET "name" = btrim(t."name") || ' (' || ranked.position || ')'
FROM ranked
WHERE t."id" = ranked."id" AND ranked.position > 1;

ALTER TABLE "tenants" ADD COLUMN "name_key" TEXT;
UPDATE "tenants" SET "name_key" = daljir_business_name_key("name");
CREATE UNIQUE INDEX "tenants_name_key_key" ON "tenants"("name_key");

-- Every insert and rename keeps the key in step, whatever code path writes the name.
CREATE FUNCTION daljir_set_business_name_key() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  NEW."name_key" := daljir_business_name_key(NEW."name");
  RETURN NEW;
END
$$;

CREATE TRIGGER "tenants_name_key"
  BEFORE INSERT OR UPDATE OF "name", "name_key" ON "tenants"
  FOR EACH ROW EXECUTE FUNCTION daljir_set_business_name_key();
