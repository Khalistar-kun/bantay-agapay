-- Destination mapping fixes (idempotent; safe to re-run).
-- Coordinates are pixels on public/campus-map.png (2048x1536), read directly
-- from the building labels / main-gate arrow printed on that image.
BEGIN;

-- 1. Administration Office (Building 15) must be an active, selectable
--    destination. Keyed on the stable building label, not the row id.
UPDATE public.destinations
SET active = true,
    category = COALESCE(category, 'Administration'),
    updated_at = now()
WHERE building = 'Building 15'
  AND active IS DISTINCT FROM true;

-- 2. Two seed pins sat on a neighbouring building's label box in migration 05.
--    Only moved while still at the original seed value, so an administrator's
--    own correction made in the wayfinding editor is never overwritten.
--    Juan Luna (Building 11): label box centre is x~1435; 1300 fell inside
--    Antonio Luna's (Building 12) box.
UPDATE public.destinations
SET map_x = 1435, map_y = 315, updated_at = now()
WHERE building = 'Building 11 (Municipal)' AND map_x = 1300 AND map_y = 315;

--    Anacleto F. Enriquez (Building 34): pin was on the top-left corner of the
--    label box; the box centre is (1360, 1290).
UPDATE public.destinations
SET map_x = 1360, map_y = 1290, updated_at = now()
WHERE building = 'Building 34' AND map_x = 1280 AND map_y = 1255;

-- 3. No main gate was ever seeded, so no route could be published or shown.
--    The "MAIN GATE" arrow/bar on the map is at about (668, 178). Inserted only
--    when no gate exists; an administrator-set gate is never replaced.
INSERT INTO public.system_settings (key, value)
VALUES ('campus_wayfinding_gate_v1', '{"x":668,"y":178}')
ON CONFLICT (key) DO NOTHING;

COMMIT;
