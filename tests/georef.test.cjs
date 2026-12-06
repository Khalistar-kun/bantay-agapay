/* Beta #4/#8: GPS → campus map calibration math. Fictional coordinates only. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')

function load(file,modules={}){
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
  const mod={exports:{}}
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:k=>modules[k]||require(k),Math,JSON,Number,Array,URL,Date,process},{filename:file})
  return mod.exports
}
const wayfinding=load('lib/wayfinding.ts')
const g=load('lib/georef.ts',{'./wayfinding':wayfinding})

// Synthetic map: 2 px per metre, map rotated so true north points 30° clockwise of image-up.
const LAT0=14.73,LON0=120.95,R=6371000,rad=Math.PI/180
function gps(east,north){return{lat:LAT0+north/(R*rad),lon:LON0+east/(R*rad*Math.cos(LAT0*rad))}}
function px(east,north){
  const th=30*rad, s=2
  // north vector in pixels = s*(sin th, -cos th); east = s*(cos th, sin th)
  return{x:1000+s*(east*Math.cos(th)+north*Math.sin(th)),y:800+s*(east*Math.sin(th)-north*Math.cos(th))}
}
const cps=[[0,0],[120,10],[30,150],[-90,60]].map(([e,n])=>({...px(e,n),...gps(e,n)}))

test('affine fit recovers scale, north direction and positions',()=>{
  const t=g.fitTransform(cps.map(p=>({...p,x:Math.round(p.x),y:Math.round(p.y)})))
  assert.ok(t)
  assert.ok(Math.abs(t.metersPerPixel-0.5)<0.01,String(t.metersPerPixel))
  assert.ok(Math.abs(t.northAngleDeg-30)<0.5,String(t.northAngleDeg))
  assert.ok(t.rmsErrorM<1)
  const probe=gps(50,50),want=px(50,50),got=g.project(t,probe.lat,probe.lon)
  assert.ok(Math.hypot(got.x-want.x,got.y-want.y)<2)
  assert.equal(Math.round(g.mapRotation('north',t,null)),-30)
  assert.equal(Math.round(g.mapRotation('heading',t,90)),-120)
  assert.equal(g.mapRotation('fixed',t,90),0)
  assert.equal(g.mapRotation('heading',null,90),0,'no calibration → no rotation')
  const bearing=g.bearingOnMap(t,px(0,0),px(0,100))
  assert.ok(Math.abs(bearing)<1||Math.abs(bearing-360)<1,'due north')
})
test('calibration rejects too few, collinear or invalid points',()=>{
  assert.equal(g.fitTransform(cps.slice(0,2)),null)
  const line=[0,40,80].map(e=>({...px(e,0),...gps(e,0)}))
  assert.equal(g.fitTransform(line),null)
  assert.equal(g.validControlPoint({x:-1,y:0,lat:1,lon:1}),null)
  assert.equal(g.validControlPoint({x:1,y:1,lat:91,lon:1}),null)
  assert.equal(g.readGeoref('not json'),null)
})
test('heading smoothing wraps correctly through north',()=>{
  assert.equal(Math.round(g.angleDelta(350,10)),20)
  const s=g.smoothAngle(350,10,0.5)
  assert.equal(Math.round(s),0)
})

function adminApi(role='ADMIN'){
  const saved=[]
  const db={from:()=>({upsert:async(row)=>{saved.push(row);return{error:null}}})}
  const api=load('app/api/admin/wayfinding/route.ts',{
    './wayfinding':wayfinding,'@/lib/wayfinding':wayfinding,'@/lib/georef':g,
    'next/server':{NextResponse:{json:(body,opts={})=>({body,status:opts.status||200})}},
    '@supabase/supabase-js':{createClient:()=>db},
    '@/lib/auth/verifyStaff':{verifyStaff:async()=>role?{profileId:'a',role}:null}
  })
  const put=body=>api.PUT({url:'https://s.test/api',headers:{get:k=>k==='origin'?'https://s.test':null},json:async()=>body})
  return{put,saved}
}
const goodPoints=cps.map(p=>({...p,x:Math.round(p.x),y:Math.round(p.y),label:'spot'}))
test('admin calibration: admin-only, needs 3 spread points and rejects inconsistent ones',async()=>{
  process.env.NEXT_PUBLIC_SUPABASE_URL='https://fictitious.supabase.test'
  process.env.SUPABASE_SERVICE_ROLE_KEY='fake'
  assert.equal((await adminApi('SECURITY').put({action:'georef',points:goodPoints})).status,401)
  const a=adminApi()
  assert.equal((await a.put({action:'georef',points:goodPoints.slice(0,2)})).status,400)
  const bad=goodPoints.map((p,i)=>i===0?{...p,x:p.x+400}:p)   // one point placed 200 m off
  const r=await a.put({action:'georef',points:bad})
  assert.equal(r.status,400); assert.match(r.body.error,/disagree/)
  assert.equal(a.saved.length,0)
  const ok=await a.put({action:'georef',points:goodPoints})
  assert.equal(ok.status,200)
  assert.equal(a.saved[0].key,'campus_map_georef_v1')
  assert.equal((await a.put({action:'georef',points:[]})).status,200,'admin can turn live position off')
})
test('visitor live position is opt-in, client-only, and falls back when uncalibrated or imprecise',()=>{
  const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8')
  const hook=read('components/visitor/useLivePosition.ts')
  const page=read('app/visit/directions/[token]/page.tsx')
  const api=read('app/api/visit/wayfinding/route.ts')
  assert.doesNotMatch(hook,/fetch\(|localStorage|sessionStorage|indexedDB/,'never sent or stored')
  assert.match(hook,/clearWatch/)
  assert.doesNotMatch(page,/useEffect\(\(\)\s*=>\s*\{?\s*void live\.start/,'not started on page load')
  assert.match(page,/onClick=\{\(\)=>void live\.start\(\)\}/)
  assert.match(page,/Stop & Clear My Location/)
  assert.match(page,/HIDE_ABOVE_M = 60/)
  assert.match(page,/outside the mapped campus area/)
  assert.match(page,/route\.status==="INSIDE"&&!liveEnabled/,'vicinity check fallback when not calibrated')
  assert.match(hook,/Paused while you are standing still/)
  assert.match(page,/\["fixed","As printed"\],\["north","North up"\]/)
  assert.match(api,/description/)
})
