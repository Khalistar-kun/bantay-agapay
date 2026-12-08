const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const read = f => fs.readFileSync(path.join(root, f), 'utf8')

// Label boxes read from public/campus-map.png (x1,y1,x2,y2).
const seed = [...read('supabase/migrations/05_real_campus_destinations.sql')
  .matchAll(/\('([^']+)', '[^']+', '([^']+)', (\d+), (\d+), true\)/g)]
  .map(m => ({ name: m[1], building: m[2], x: +m[3], y: +m[4] }))
const fixes = [
  ['Building 11 (Municipal)', 1435, 315], ['Building 34', 1360, 1290], ['Building 19', 890, 1226],
]
const final = seed.map(d => { const f = fixes.find(f => f[0] === d.building); return f ? { ...d, x: f[1], y: f[2] } : d })
const inside = (p, b) => p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3]

test('all pins are on the 2048x1536 map', () => {
  assert.equal(final.length, 34)
  for (const d of final) assert.ok(d.x > 0 && d.x <= 2048 && d.y > 0 && d.y <= 1536, d.name)
})
test('corrected pins sit on their own label, not a neighbour', () => {
  const juan = final.find(d => d.building.startsWith('Building 11'))
  assert.ok(inside(juan, [1322, 285, 1548, 345]))
  assert.ok(!inside(juan, [1148, 285, 1320, 358])) // Antonio Luna box
  assert.ok(inside(final.find(d => d.building === 'Building 34'), [1272, 1257, 1447, 1322]))
  assert.ok(inside(final.find(d => d.building === 'Building 19'), [763, 1198, 1016, 1255]))
})
test('migration 22 repairs Administration Office by name or building and is guarded', () => {
  const sql = read('supabase/migrations/22_destination_mapping_robust.sql')
  assert.match(sql, /name ILIKE 'Administrat%' OR building ILIKE '%Building 15%'/)
  assert.match(sql, /active IS DISTINCT FROM true/)
  assert.match(sql, /map_x = 1300 AND map_y = 315/)
  assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/)
  assert.match(sql, /^BEGIN;/m); assert.match(sql, /^COMMIT;/m)
})
test('PATCH route: strict active flag and 404 on no-match', () => {
  const src = read('app/api/admin/destinations/route.ts')
  assert.match(src, /typeof active !== "boolean"/)
  assert.match(src, /updated\.length === 0/)
})
