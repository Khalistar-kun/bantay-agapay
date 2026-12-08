const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path')
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8')
test('returning lookup reveals records only after a verified code and keeps rate limits',()=>{
  const api=read('app/api/returning/lookup/route.ts')
  assert.match(api,/consumeRateLimit\(req, 'returning-otp-verify'/)
  assert.match(api,/returning-otp-ip/);assert.match(api,/returning-otp-phone/)
  const load=api.indexOf('loadReturningProfile(db')
  assert.ok(load>api.indexOf('timingSafeEqual(computed'))
  assert.ok(load>api.indexOf('consumed_at: new Date()'))
  // the request step never returns stored details
  const requestStep=api.slice(api.indexOf("action === 'request'"),api.indexOf('const code = body.code'))
  assert.doesNotMatch(requestStep,/profile|loadReturningProfile/)
})
test('photo reuse requires a signed grant bound to the phone; a new pass is always created',()=>{
  const route=read('app/api/pre-register/route.ts'),lib=read('lib/server/returning-visitor.ts')
  assert.match(route,/loadGrantedPhoto\(db,reuseGrant,contactNumber\)/)
  assert.match(route,/randomBytes\(16\)/)
  assert.match(lib,/timingSafeEqual/);assert.match(lib,/returningPhoneHash\(phone\)/)
})
