const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),path=require('node:path')
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8')
test('every QR render site uses the maroon style',()=>{
  for(const f of ['app/pass/[token]/page.tsx','app/visit/status/[token]/page.tsx','app/admin/personnel/page.tsx'])
    assert.match(read(f),/QR_OPTIONS/,f)
  assert.match(read('public/client-demo/script.js'),/ctx\.fillStyle='#82172a'/)
})
test('pre-register persists the token before navigating',()=>{
  const s=read('app/pre-register/page.tsx')
  assert.ok(s.indexOf('rememberPass({token')<s.indexOf('router.push("/pass/"'))
})
test('admin can extend or invalidate a pass, server-side and audited',()=>{
  const s=read('app/api/admin/visitors/route.ts')
  assert.match(s,/export async function PATCH/);assert.match(s,/role !== "ADMIN"/)
  assert.match(s,/PASS_INVALIDATED/);assert.match(s,/PASS_EXTENDED/)
})
test('pass page shows validity states in Philippine time',()=>{
  const s=read('app/pass/[token]/page.tsx')
  assert.match(s,/Valid until/);assert.match(s,/Expiring soon/);assert.match(s,/Asia\/Manila/);assert.match(s,/bantay-agapay-logo/)
})
