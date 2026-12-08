const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path')
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8')
test('legacy SMS lookup route (kept in code, not offered in the UI) reveals records only after a verified code and keeps rate limits',()=>{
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
test('returning flow asks only purpose and destination and re-derives saved details on the server',()=>{
  const page=read('app/pre-register/page.tsx'),route=read('app/api/pre-register/route.ts')
  assert.match(page,/savedMode/);assert.match(page,/Your saved details/);assert.match(page,/useSavedDetails:savedMode/)
  assert.match(page,/Edit my details/);assert.match(page,/Enter my details instead/)
  assert.match(page,/lookupChecked&&!lookupAvailable/)
  // the UI is PIN-only: the SMS lookup is no longer offered
  assert.match(page,/\/api\/returning\/pin/);assert.doesNotMatch(page,/returning\/lookup|Send me a code/)
  // server ignores client copies of identity/guardian data when saved details are used
  const i=route.indexOf('body.useSavedDetails===true')
  assert.ok(i>0&&i<route.indexOf('safeText(body.fullName'))
  assert.match(route,/verifyReturningGrant\(body\.reusePhotoGrant,body\.contactNumber\)/)
  assert.match(route,/loadReturningProfile\(schoolDb\(\),body\.contactNumber\)/)
  assert.match(read('app/visit/page.tsx'),/\/visit\/returning/)
  assert.match(read('app/page.tsx'),/\/visit\/returning/)
})
