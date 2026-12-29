-- Older moves and deletes left gaps. Range updates require contiguous positions.
WITH positions AS (
  SELECT id, (row_number() OVER (
    PARTITION BY "projectId", status ORDER BY "order", "createdAt" DESC, id
  ) - 1)::integer AS position
  FROM "Task"
)
UPDATE "Task" t SET "order" = p.position
FROM positions p WHERE t.id = p.id AND t."order" <> p.position;
