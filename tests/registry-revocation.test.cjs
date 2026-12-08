/* Registry revocation SQL (migration 12). The Student & Guardian Registry admin page and its API
 * (app/admin/registry, app/api/admin/registry) were intentionally removed because the school does
 * not need them, so the route/UI tests that exercised them were retired. The SQL functions remain
 * in the schema and keep their atomicity/audit checks below. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
test('revocation and relationship changes are atomic in SQL and audit-tracked',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/12_guardian_registry_operations.sql'),'utf8')
 for(const name of ['revoke_school_registry','link_verified_guardian'])
  assert.equal((sql.match(new RegExp('CREATE OR REPLACE FUNCTION public\.'+name,'g'))||[]).length,1)
 assert.match(sql,/AND g\.active=true AND g\.verified_at IS NOT NULL/)
 assert.match(sql,/SET active=false/)
 assert.match(sql,/INSERT INTO public\.audit_logs/)
 assert.match(sql,/FROM PUBLIC, anon, authenticated/)
})
test('the removed registry admin page and API are not reintroduced',()=>{
 assert.equal(fs.existsSync(path.join(__dirname,'../app/api/admin/registry/route.ts')),false)
 assert.equal(fs.existsSync(path.join(__dirname,'../app/admin/registry/page.tsx')),false)
})
