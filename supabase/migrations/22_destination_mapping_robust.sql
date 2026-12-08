-- Destination mapping: robust, idempotent follow-up to migration 20.
-- Pixels are on public/campus-map.png (2048x1536).
BEGIN;

-- 1. Administration Office: match by name OR building so a differently named
--    live row ('Administrative Office', 'Admin Office', ...) is still fixed.
--    Also repairs NULL active flags and a missing pin.
UPDATE public.destinations
SET active = true,
    category = COALESCE(category, 'Administration'),
    map_x = COALESCE(map_x, 790),
    map_y = COALESCE(map_y, 490),
    updated_at = now()
WHERE (name ILIKE 'Administrat%' OR building ILIKE '%Building 15%')
  AND (active IS DISTINCT FROM true OR map_x IS NULL OR map_y IS NULL);

-- Insert it only if no such row exists at all.
INSERT INTO public.destinations (name, category, building, map_x, map_y, active)
SELECT 'Administration Office', 'Administration', 'Building 15', 790, 490, true
WHERE NOT EXISTS (
  SELECT 1 FROM public.destinations
  WHERE name ILIKE 'Administrat%' OR building ILIKE '%Building 15%'
);

-- Any other destination with a NULL flag is hidden by .eq('active', true).
UPDATE public.destinations SET active = true, updated_at = now() WHERE active IS NULL;

-- 2. Misplaced pins (guarded on the original seed value; admin edits are kept).
UPDATE public.destinations
SET map_x = 1435, map_y = 315, updated_at = now()
WHERE building = 'Building 11 (Municipal)' AND map_x = 1300 AND map_y = 315;

UPDATE public.destinations
SET map_x = 1360, map_y = 1290, updated_at = now()
WHERE building = 'Building 34' AND map_x = 1280 AND map_y = 1255;

-- Deodato Arellano pin sat in the white gap above its label box.
UPDATE public.destinations
SET map_x = 890, map_y = 1226, updated_at = now()
WHERE building = 'Building 19' AND map_x = 870 AND map_y = 1190;

-- 3. Main gate (MAIN GATE bar/arrow), only when none is configured.
INSERT INTO public.system_settings (key, value)
VALUES ('campus_wayfinding_gate_v1', '{"x":668,"y":178}')
ON CONFLICT (key) DO NOTHING;

COMMIT;
