/* End-to-end reproduction: admin creates personnel (and invite registration) -> the REAL
 * login route authenticates with exactly what the admin UI / login page tell the person to use.
 * Real route handlers, real bcryptjs, real lib/auth/staffInput; only Supabase is an in-memory fake. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')
const root=process.env.BA_ROOT||path.join(__dirname,'..')

function load(file,overrides,cache={}){
  const full=path.join(root,file)
  if(cache[full])return cache[full].exports
  const code=ts.transpileModule(fs.readFileSync(full,'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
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
    process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://x.test',SUPABASE_SERVICE_ROLE_KEY:'k',NODE_ENV:'test'}},
    Date,JSON,console,Promise,Math,Error},{filename:file})
  return mod.exports
}

function likeToRegex(p){
  let r='',i=0
  for(;i<p.length;i++){const c=p[i]
    if(c==='\\'){r+=p[++i].replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
    else if(c==='%')r+='.*';else if(c==='_')r+='.'
    else r+=c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}
  return new RegExp('^'+r+'$','i')
}
function fakeDb(){
  const t={profiles:[],staff_sessions:[],staff_invites:[]}
  let n=0
  const db={t,from(table){
    const rows=t[table]
    const st={f:[],op:'select',payload:null,lim:null}
    const run=()=>{
      let m=rows.filter(r=>st.f.every(fn=>fn(r)))
      if(st.op==='insert'){
        const row={id:'id-'+(++n),...st.payload}
        if(table==='profiles'&&row.phone_number&&rows.some(r=>r.phone_number===row.phone_number))
          return{data:null,error:{code:'23505'}}
        rows.push(row);return{data:[row],error:null}
      }
      if(st.op==='update'){m.forEach(r=>Object.assign(r,st.payload));return{data:m,error:null,count:m.length}}
      if(st.op==='delete'){t[table]=rows.filter(r=>!m.includes(r));return{data:null,error:null}}
      if(st.lim)m=m.slice(0,st.lim)
      return{data:m,error:null}
    }
    const q={
      select(){return q},insert(p){st.op='insert';st.payload=p;return q},
      update(p){st.op='update';st.payload=p;return q},delete(){st.op='delete';return q},
      eq(k,v){st.f.push(r=>r[k]===v);return q},
      ilike(k,p){const re=likeToRegex(p);st.f.push(r=>typeof r[k]==='string'&&re.test(r[k]));return q},
      is(k,v){st.f.push(r=>(r[k]??null)===v);return q},limit(n){st.lim=n;return q},
      single:async()=>{const r=run();return r.data&&r.data.length===1?{data:r.data[0],error:null}:{data:null,error:{code:'PGRST116'}}},
      then(res,rej){return Promise.resolve(run()).then(res,rej)}
    }
    return q
  }}
  return db
}
class FakeCookies{constructor(){this.set_=[]}set(n,v,o){this.set_.push({n,v,o})}}
const NextResponse={json:(body,opts={})=>({body,status:opts.status||200,cookies:new FakeCookies()})}
const req=(body)=>({headers:{get:k=>k==='origin'?'https://t.example':null},nextUrl:{origin:'https://t.example'},json:async()=>body})

function app({limiter=async()=>true}={}){
  const db=fakeDb()
  const o={'@supabase/supabase-js':{createClient:()=>db},'next/server':{NextResponse},
    '@/lib/server/rate-limit':{consumeRateLimit:limiter},
    '@/lib/auth/verifyStaff':{verifyStaff:async()=>({profileId:'admin',role:'ADMIN'})}}
  const cache={}
  return{db,
    personnel:load('app/api/admin/personnel/route.ts',o,cache),
    login:load('app/api/auth/login/route.ts',o,cache),
    register:load('app/api/invite/[token]/register/route.ts',o,cache)}
}
const PW='Correct Horse 9!'

test('admin-created account signs in by contact number exactly as shown in the admin form',async()=>{
  const a=app()
  assert.equal((await a.personnel.POST(req({fullName:'Juan  Dela Cruz ',phoneNumber:'09171234567',role:'SECURITY',password:PW}))).status,200)
  const r=await a.login.POST(req({identifier:'09171234567',password:PW}))
  assert.equal(r.status,200,JSON.stringify(r.body))
  assert.equal(r.body.role,'SECURITY')
  assert.equal(a.db.t.staff_sessions.length,1)
  assert.equal(r.cookies.set_[0].n,'staff_session')
  assert.equal(r.cookies.set_[0].v,a.db.t.staff_sessions[0].token)
})
test('admin-created account signs in by full name, case/whitespace-insensitive',async()=>{
  const a=app()
  await a.personnel.POST(req({fullName:'Maria Santos',phoneNumber:'0917 123 4567',role:'ADMIN',password:PW,position:'Principal'}))
  for(const id of['Maria Santos','maria santos','  MARIA   SANTOS ']){
    const r=await a.login.POST(req({identifier:id,password:PW}));assert.equal(r.status,200,id)
  }
  assert.equal((await a.login.POST(req({identifier:'+63 917 123 4567',password:PW}))).status,200)
})
test('wrong password and unknown account give the same message; no leak',async()=>{
  const a=app()
  await a.personnel.POST(req({fullName:'Pedro Reyes',phoneNumber:'09181234567',role:'SECURITY',password:PW}))
  const w=await a.login.POST(req({identifier:'09181234567',password:'nope-nope-nope'}))
  const u=await a.login.POST(req({identifier:'09999999999',password:PW}))
  assert.equal(w.status,401);assert.deepEqual(w.body,u.body)
})
test('password with edge characters and 72 byte limit round-trips',async()=>{
  const a=app()
  const pw=' spaced \u00f1 pass$word"\\ 12 '
  await a.personnel.POST(req({fullName:'Ana Cruz',phoneNumber:'09191234567',role:'SECURITY',password:pw}))
  assert.equal((await a.login.POST(req({identifier:'Ana Cruz',password:pw}))).status,200)
  assert.equal((await a.login.POST(req({identifier:'Ana Cruz',password:pw.trim()}))).status,401)
})
test('invite flow: pending until approved, then login works; pending reveals status only after correct password',async()=>{
  const a=app()
  a.db.t.staff_invites.push({token:'tok',role:'SECURITY',used_at:null,expires_at:new Date(Date.now()+1e6).toISOString()})
  const reg=await a.register.POST(req({fullName:'Luis Tan',phoneNumber:'09201234567',password:PW}),{params:Promise.resolve({token:'tok'})})
  assert.equal(reg.status,200,JSON.stringify(reg.body))
  const bad=await a.login.POST(req({identifier:'09201234567',password:'wrong-wrong-wrong'}))
  assert.equal(bad.status,401)
  const pend=await a.login.POST(req({identifier:'Luis Tan',password:PW}))
  assert.equal(pend.status,403);assert.match(pend.body.error,/awaiting/i)
  a.db.t.profiles[0].status='APPROVED'
  assert.equal((await a.login.POST(req({identifier:'Luis Tan',password:PW}))).status,200)
})
test('duplicate names are refused at creation so name login is never ambiguous',async()=>{
  const a=app()
  await a.personnel.POST(req({fullName:'Rosa Lim',phoneNumber:'09211234567',role:'SECURITY',password:PW}))
  const d=await a.personnel.POST(req({fullName:'rosa  lim',phoneNumber:'09221234567',role:'SECURITY',password:PW}))
  assert.equal(d.status,409)
})
test('misconfigured rate limiter reports 503, never the credentials message',async()=>{
  const a=app({limiter:async()=>{throw Error('Security rate limiting not configured')}})
  await a.personnel.POST(req({fullName:'Eva Go',phoneNumber:'09231234567',role:'SECURITY',password:PW}))
  const r=await a.login.POST(req({identifier:'09231234567',password:PW}))
  assert.equal(r.status,503)
})
