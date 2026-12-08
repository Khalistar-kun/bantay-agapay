/* Returning-visitor PIN: real route handlers + real bcryptjs; only Supabase is an in-memory fake whose
 * RPCs mirror supabase/migrations/23_returning_visitor_pin.sql. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')
const root=path.join(__dirname,'..')
const read=f=>fs.readFileSync(path.join(root,f),'utf8')
const SECRET='s'.repeat(40)
const DEST='11111111-1111-4111-8111-111111111111'
const JPEG='data:image/jpeg;base64,'+Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(300,7)]).toString('base64')

function load(file,overrides,cache={}){
  const full=path.join(root,file)
  if(cache[full])return cache[full].exports
  const code=ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
  const mod={exports:{}};cache[full]=mod
  const req=key=>{
    if(overrides[key])return overrides[key]
    if(key.startsWith('@/')){
      const rel=key.slice(2)
      const f=['.ts','.tsx','/index.ts'].map(e=>rel+e).find(x=>fs.existsSync(path.join(root,x)))
      return load(f,overrides,cache)
    }
    return require(key)
  }
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:req,Buffer,URL,
    process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://x.test',SUPABASE_SERVICE_ROLE_KEY:'k',NODE_ENV:'test',BA_RATE_LIMIT_SECRET:SECRET}},
    Date,JSON,console,Promise,Math,Error,RegExp,String,Number,Array,Object,Set,Boolean,parseInt},{filename:file})
  return mod.exports
}
const LOCK=[900,1800,3600,86400]
function fakeDb(){
  const t={pre_registrations:[],returning_visitor_pins:[],returning_pin_attempts:[],audit_logs:[],destinations:[{id:DEST,active:true}],visitors:[]}
  const files={}
  let n=0
  const lockSecs=c=>LOCK[Math.min(c,4)-1]
  const attempt=k=>t.returning_pin_attempts.find(r=>r.key_hash===k)
  const rpcs={
    returning_pin_begin_attempt({p_key_hash:k}){
      let r=attempt(k);if(!r){r={key_hash:k,failed_attempts:0,lock_count:0,locked_until:null};t.returning_pin_attempts.push(r)}
      if(r.locked_until&&r.locked_until>Date.now())return Math.ceil((r.locked_until-Date.now())/1000)
      if(r.failed_attempts>=5){r.lock_count++;r.failed_attempts=0;r.locked_until=Date.now()+lockSecs(r.lock_count)*1000;return lockSecs(r.lock_count)}
      r.failed_attempts++;r.locked_until=null;return 0},
    returning_pin_record_failure({p_key_hash:k}){
      const r=attempt(k);if(!r)return 0
      if(r.locked_until&&r.locked_until>Date.now())return Math.ceil((r.locked_until-Date.now())/1000)
      if(r.failed_attempts>=5){r.lock_count++;r.failed_attempts=0;r.locked_until=Date.now()+lockSecs(r.lock_count)*1000;return lockSecs(r.lock_count)}
      return 0},
    returning_pin_record_success({p_key_hash:k}){t.returning_pin_attempts=t.returning_pin_attempts.filter(r=>r.key_hash!==k);return null}
  }
  const db={t,files,
    rpc:async(fn,args)=>({data:rpcs[fn](args),error:null}),
    storage:{from:()=>({
      upload:async(p,b)=>{files[p]=b;return{error:null}},
      download:async p=>files[p]?{data:{arrayBuffer:async()=>files[p]},error:null}:{data:null,error:{}},
      createSignedUrl:async p=>({data:{signedUrl:'https://signed.test/'+p},error:null}),
      remove:async()=>({error:null})})},
    from(table){
      const st={f:[],op:'select',payload:null,head:false}
      const rows=()=>t[table]
      const run=()=>{
        const m=rows().filter(r=>st.f.every(fn=>fn(r)))
        if(st.op==='insert'){
          const row={id:'00000000-0000-4000-8000-'+String(++n).padStart(12,'0'),...(table==='pre_registrations'?{submitted_at:new Date().toISOString()}:{}),...st.payload}
          if(table==='returning_visitor_pins'&&rows().some(r=>r.contact_number===row.contact_number))return{data:null,error:{code:'23505'}}
          rows().push(row);return{data:[row],error:null}
        }
        if(st.op==='update'){m.forEach(r=>Object.assign(r,st.payload));return{data:m,error:null}}
        if(st.op==='delete'){t[table]=rows().filter(r=>!m.includes(r));return{data:m,error:null}}
        return st.head?{data:null,count:m.length,error:null}:{data:m,error:null}
      }
      const q={
        select(_c,o){if(st.op==='select'&&o&&o.head)st.head=true;return q},
        insert(p){st.op='insert';st.payload=p;return q},update(p){st.op='update';st.payload=p;return q},delete(){st.op='delete';return q},
        eq(k,v){st.f.push(r=>r[k]===v);return q},gte(k,v){st.f.push(r=>r[k]>=v);return q},
        is(k,v){st.f.push(r=>(r[k]??null)===v);return q},order(){return q},limit(){return q},
        maybeSingle:async()=>{const r=run();return{data:r.data&&r.data[0]||null,error:r.error}},
        then(res,rej){return Promise.resolve(run()).then(res,rej)}
      }
      return q
    }}
  return db
}
class FakeCookies{set(){}}
const NextResponse={json:(body,opts={})=>({body,status:opts.status||200,headers:opts.headers||{},cookies:new FakeCookies()})}
const req=(body,ip='1.1.1.1')=>({headers:{get:k=>k==='origin'?'https://t.example':k==='x-forwarded-for'?ip:null},nextUrl:{origin:'https://t.example'},
  json:async()=>body,text:async()=>JSON.stringify(body)})

function app({limiter=async()=>true,role='ADMIN'}={}){
  const db=fakeDb()
  const logs=[]
  const o={'@supabase/supabase-js':{createClient:()=>db},'next/server':{NextResponse},
    '@/lib/server/rate-limit':{consumeRateLimit:limiter},
    '@/lib/auth/verifyStaff':{verifyStaff:async()=>role?{profileId:'admin',role}:null},
    '@/lib/server/location-session':{locationSessionCookie:()=>({name:'l',value:'v',options:{}})},
    '@/lib/biometrics/face-comparator':{faceComparisonConfigured:()=>false}}
  const origLog=console.log
  const cache={}
  return{db,logs,origLog,
    prereg:load('app/api/pre-register/route.ts',o,cache),
    pin:load('app/api/returning/pin/route.ts',o,cache),
    admin:load('app/api/admin/visitors/route.ts',o,cache),
    lib:load('lib/server/returning-pin.ts',o,cache)}
}
const reg=(over={})=>({fullName:'Maria Santos',contactNumber:'09171234567',visitorType:'Guest',purpose:'Teacher Appointment',
  destinationId:DEST,facePhoto:JPEG,privacyConsent:true,...over})
const PIN='482915'
async function register(a,over){const r=await a.prereg.POST(req(reg(over)));assert.equal(r.status,201,JSON.stringify(r.body));return r}
const GENERIC='Number or PIN not recognised.'

test('PIN is set on registration, stored only as a salted bcrypt hash bound to the anchor registration',async()=>{
  const a=app()
  const r=await register(a,{pin:PIN,pinConfirm:PIN})
  assert.equal(a.db.t.returning_visitor_pins.length,1)
  const row=a.db.t.returning_visitor_pins[0]
  assert.match(row.pin_hash,/^\$2[aby]\$(1[2-9]|[2-3]\d)\$/)
  assert.equal(row.anchor_pre_registration_id,a.db.t.pre_registrations[0].id)
  assert.equal(row.contact_number,'09171234567')
  assert.ok(!JSON.stringify(r.body).includes(PIN)&&!JSON.stringify(a.db.t.pre_registrations).includes(PIN))
  assert.ok(!JSON.stringify(row).includes(PIN))
})
test('weak, mismatched or malformed PINs reject the registration before anything is stored',async()=>{
  const a=app()
  for(const bad of['000000','123456','111111','121212','654321','12345','12345a'])
    assert.equal((await a.prereg.POST(req(reg({pin:bad,pinConfirm:bad})))).status,400,bad)
  assert.equal((await a.prereg.POST(req(reg({pin:PIN,pinConfirm:'482916'})))).status,400)
  assert.equal(a.db.t.pre_registrations.length,0)
  assert.equal((await a.prereg.POST(req(reg()))).status,201,'PIN stays optional')
  assert.equal(a.db.t.returning_visitor_pins.length,0)
})
test('correct PIN returns the anchor profile and a grant bound to number and anchor; PIN never echoed',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  const r=await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))
  assert.equal(r.status,200,JSON.stringify(r.body))
  assert.equal(r.body.profile.fullName,'Maria Santos')
  assert.ok(r.body.grant&&r.body.photoPreviewUrl)
  assert.ok(!JSON.stringify(r.body).includes(PIN))
  const v=load('lib/server/returning-visitor.ts',{'@supabase/supabase-js':{createClient:()=>a.db}},{})
  const g=v.verifyReturningGrant(r.body.grant,'09171234567')
  assert.equal(g.anchorId,a.db.t.pre_registrations[0].id)
  assert.equal(v.verifyReturningGrant(r.body.grant,'09170000000'),null)
})
test('profile comes only from the anchor, never from other records of the number',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  // a later registration by someone else on the same number (different name), without PIN
  await register(a,{fullName:'Other Person'})
  const r=await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))
  assert.equal(r.body.profile.fullName,'Maria Santos')
})
test('wrong PIN, unknown number and number without a PIN all look identical',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  await register(a,{contactNumber:'09181234567'}) // legacy: registered, never set a PIN
  const wrong=await a.pin.POST(req({contactNumber:'09171234567',pin:'900001'}))
  const unknown=await a.pin.POST(req({contactNumber:'09999999999',pin:'900001'}))
  const none=await a.pin.POST(req({contactNumber:'09181234567',pin:PIN}))
  for(const r of[wrong,unknown,none]){assert.equal(r.status,401);assert.equal(r.body.error,GENERIC)}
  assert.deepEqual(wrong.body,unknown.body);assert.deepEqual(wrong.body,none.body)
  assert.equal(none.body.profile,undefined,'a legacy number cannot be unlocked')
})
test('five wrong attempts lock the number (429 + Retry-After, same message) even when it does not exist',async()=>{
  for(const phone of['09171234567','09999999999']){
    const a=app()
    await register(a,{pin:PIN,pinConfirm:PIN})
    let last
    for(let i=0;i<5;i++)last=await a.pin.POST(req({contactNumber:phone,pin:'900001'}))
    assert.equal(last.status,429,phone);assert.equal(last.body.error,GENERIC)
    assert.equal(last.headers['Retry-After'],'900')
    // correct PIN is refused while locked and never reveals the profile
    const during=await a.pin.POST(req({contactNumber:phone,pin:PIN}))
    assert.equal(during.status,429);assert.equal(during.body.profile,undefined)
  }
})
test('lock escalates 15 min, 30 min, 1 h, 24 h and a success resets counters',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  const expect=['900','1800','3600','86400','86400']
  for(const secs of expect){
    let last
    for(let i=0;i<5;i++)last=await a.pin.POST(req({contactNumber:'09171234567',pin:'900001'}))
    assert.equal(last.headers['Retry-After'],secs)
    a.db.t.returning_pin_attempts[0].locked_until=Date.now()-1000 // lock expires
  }
  // success after expiry clears everything
  const ok=await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))
  assert.equal(ok.status,200)
  assert.equal(a.db.t.returning_pin_attempts.length,0)
  let last
  for(let i=0;i<5;i++)last=await a.pin.POST(req({contactNumber:'09171234567',pin:'900001'}))
  assert.equal(last.headers['Retry-After'],'900','escalation restarts after a success')
})
test('parallel guesses cannot exceed the allowance',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  const rs=await Promise.all(Array.from({length:12},(_,i)=>a.pin.POST(req({contactNumber:'09171234567',pin:String(900001+i)}))))
  assert.ok(rs.filter(r=>r.status===401).length<=5)
  assert.ok(rs.some(r=>r.status===429))
})
test('per-IP rate limit and misconfigured limiter fail closed',async()=>{
  const a=app({limiter:async(_r,scope)=>scope!=='returning-pin-ip'})
  const r=await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))
  assert.equal(r.status,429)
  const b=app({limiter:async()=>{throw Error('x')}})
  assert.equal((await b.pin.POST(req({contactNumber:'09171234567',pin:PIN}))).status,503)
})
test('registering with a PIN never overwrites an existing PIN, and the response does not reveal it',async()=>{
  const a=app()
  const first=await register(a,{pin:PIN,pinConfirm:PIN})
  const hash=a.db.t.returning_visitor_pins[0].pin_hash
  const attacker=await register(a,{fullName:'Attacker',pin:'739104',pinConfirm:'739104'})
  assert.equal(a.db.t.returning_visitor_pins.length,1)
  assert.equal(a.db.t.returning_visitor_pins[0].pin_hash,hash)
  assert.deepEqual(Object.keys(attacker.body).sort(),Object.keys(first.body).sort())
  assert.equal((await a.pin.POST(req({contactNumber:'09171234567',pin:'739104'}))).status,401)
  assert.equal((await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))).status,200)
})
test('PIN grant drives useSavedDetails from the anchor; a new registration is created and becomes the anchor',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  const anchor=a.db.t.pre_registrations[0].id
  await register(a,{fullName:'Other Person'})
  const grant=(await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))).body.grant
  const r=await a.prereg.POST(req({contactNumber:'09171234567',useSavedDetails:true,reusePhotoGrant:grant,fullName:'Hacker',
    visitorType:'Guest',purpose:'School Business',destinationId:DEST,privacyConsent:true}))
  assert.equal(r.status,201,JSON.stringify(r.body))
  const created=a.db.t.pre_registrations[a.db.t.pre_registrations.length-1]
  assert.equal(created.full_name,'Maria Santos')
  assert.notEqual(created.id,anchor);assert.notEqual(created.public_token,a.db.t.pre_registrations[0].public_token)
  assert.equal(a.db.t.returning_visitor_pins[0].anchor_pre_registration_id,created.id)
})
test('after an admin reset an outstanding grant no longer works',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  const grant=(await a.pin.POST(req({contactNumber:'09171234567',pin:PIN}))).body.grant
  const pr=a.db.t.pre_registrations[0]
  assert.equal((await a.admin.PATCH(req({id:pr.id,action:'reset_pin'}))).status,200)
  const r=await a.prereg.POST(req({contactNumber:'09171234567',useSavedDetails:true,reusePhotoGrant:grant,visitorType:'Guest',
    purpose:'School Business',destinationId:DEST,privacyConsent:true}))
  assert.equal(r.status,401)
})
test('admin reset deletes the PIN and counters, is audited without PIN data, is admin-only',async()=>{
  const a=app()
  await register(a,{pin:PIN,pinConfirm:PIN})
  for(let i=0;i<5;i++)await a.pin.POST(req({contactNumber:'09171234567',pin:'900001'}))
  const pr=a.db.t.pre_registrations[0]
  const denied=app({role:'SECURITY'})
  assert.equal((await denied.admin.PATCH(req({id:pr.id,action:'reset_pin'}))).status,401)
  const r=await a.admin.PATCH(req({id:pr.id,action:'reset_pin'}))
  assert.equal(r.status,200);assert.equal(r.body.hadPin,true)
  assert.equal(a.db.t.returning_visitor_pins.length,0);assert.equal(a.db.t.returning_pin_attempts.length,0)
  const log=a.db.t.audit_logs[0]
  assert.equal(log.action,'VISITOR_PIN_RESET');assert.equal(log.entity_id,pr.id)
  assert.ok(!JSON.stringify(log).includes(PIN)&&!/pin_hash|\$2/.test(JSON.stringify(log)))
  // visitor can register normally and set a new PIN
  await register(a,{pin:'739104',pinConfirm:'739104'})
  assert.equal((await a.pin.POST(req({contactNumber:'09171234567',pin:'739104'}))).status,200)
  // by number from the visitors list
  assert.equal((await a.admin.PATCH(req({action:'reset_pin',contactNumber:'09171234567'}))).status,200)
  assert.equal((await a.admin.PATCH(req({action:'reset_pin',contactNumber:'123'}))).status,400)
})
test('PIN never reaches logs, the UI keeps it masked, and the SMS panel is gone',()=>{
  const files=['app/api/returning/pin/route.ts','lib/server/returning-pin.ts','app/api/pre-register/route.ts']
  for(const f of files)assert.doesNotMatch(read(f),/console\.(log|error|warn)/,f)
  const page=read('app/pre-register/page.tsx')
  assert.match(page,/type="password" inputMode="numeric" autoComplete="off"/)
  for(const t of['Welcome back','Your 6-digit PIN','Mobile number','Continue','Forgot PIN\\? Register normally or ask security to reset it','Enter my details instead'])
    assert.match(page,new RegExp(t))
  assert.doesNotMatch(page,/returning\/lookup|Send me a code/)
  assert.match(read('app/admin/visitors/page.tsx'),/Reset PIN/)
})
test('migration is transactional, idempotent, RLS-locked and service-role only',()=>{
  const s=read('supabase/migrations/23_returning_visitor_pin.sql')
  assert.match(s,/^BEGIN;\s*$/m);assert.ok(s.trim().endsWith('COMMIT;'))
  assert.match(s,/CREATE TABLE IF NOT EXISTS public\.returning_visitor_pins/)
  assert.match(s,/contact_number text PRIMARY KEY/);assert.match(s,/REFERENCES public\.pre_registrations\(id\) ON DELETE CASCADE/)
  assert.match(s,/ENABLE ROW LEVEL SECURITY/g)
  assert.match(s,/REVOKE ALL ON TABLE public\.returning_visitor_pins FROM PUBLIC, anon, authenticated/)
  assert.match(s,/GRANT EXECUTE ON FUNCTION public\.returning_pin_begin_attempt\(varchar\)\s+TO service_role/)
  assert.equal((s.match(/SECURITY DEFINER SET search_path = ''/g)||[]).length,3)
  assert.doesNotMatch(s,/GRANT[^;]*TO (anon|authenticated|PUBLIC)/)
})
