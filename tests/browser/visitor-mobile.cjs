/* Browser-level visitor UX checks using mock API replies and fictional data.
 * Never calls live Supabase, sends SMS, or modifies visitor records.
 */
const assert=require('node:assert/strict')
const {chromium}=require('playwright')

const base=process.env.BA_BROWSER_BASE_URL||'http://127.0.0.1:3100'
const destinationId='c1d74422-21b1-4834-9a87-10f70ee345c2'
const token='a'.repeat(32)

async function intercept(page){
 await page.route('**/api/client-demo?action=destinations',route=>route.fulfill({
  status:200,contentType:'application/json',
  body:JSON.stringify({destinations:[{
   id:destinationId,name:'Fictional Faculty Office',building:'School Building',room:'A1'
  }]})
 }))
 await page.route('**/api/faculty-directory',route=>route.fulfill({
  status:200,contentType:'application/json',
  body:JSON.stringify({faculty:[{
   id:'f1',name:'Fictional Faculty',department:'Office',
   destinationId,destinationName:'Fictional Faculty Office',building:'School Building'
  }]})
 }))
}
async function noOverflow(page,label){
 const {screen,content}=await page.evaluate(()=>({
  screen:window.innerWidth,content:document.documentElement.scrollWidth
 }))
 assert.ok(content<=screen+2,label+' horizontal overflow '+content+' > '+screen)
}
async function registration(browser,width){
 const page=await browser.newPage({viewport:{width,height:840},isMobile:width<768,hasTouch:width<768})
 const errors=[]
 page.on('pageerror',err=>errors.push(err.message))
 try{
  await intercept(page)
  await page.goto(base+'/pre-register',{waitUntil:'domcontentloaded'})
  await page.getByRole('heading',{name:'School Visitor Pre-Registration'}).waitFor({timeout:20000})
  await noOverflow(page,'new visitor '+width)
  await page.getByLabel('Full Legal Name *').fill('Fictional Guardian')
  await page.getByLabel('Contact Number *').fill('09170000000')
  await page.getByLabel('Visitor Type *').selectOption('Parent')
  await page.getByLabel('Purpose of Visit *').selectOption('Child Emergency')
  await page.getByLabel('Birthday *').fill('1980-01-02')
  await page.getByLabel('Address *').fill('Fictional Street')
  await page.getByLabel('Student Full Name *').fill('Fictional Child')
  await page.getByLabel('Student Grade *').fill('7')
  await page.getByLabel('Student Section *').fill('A')
  await page.locator('select').last().selectOption(destinationId)
  await page.locator('input[type="checkbox"]').check()
  await noOverflow(page,'guardian fields '+width)
  // SMS one-time codes were retired: no code step before the camera.
  assert.equal(await page.getByRole('button',{name:'Send Free SMS Code'}).count(),0)
  assert.equal(await page.getByRole('button',{name:/Continue to Face Verification/}).isEnabled(),true)
  await page.getByRole('button',{name:/Continue to Face Verification/}).click()
  await page.getByRole('heading',{name:'Step 2 · Face Verification'}).waitFor({timeout:15000})
  await noOverflow(page,'face capture '+width)
  // The live camera instruction sits under the frame and must be fully on screen with it.
  const prompt=page.getByTestId('camera-prompt')
  await page.waitForFunction(()=>{const t=document.querySelector('[data-testid="camera-prompt"]')?.textContent||'';return t&&!/Starting camera/.test(t)},null,{timeout:60000})
  await page.waitForTimeout(800) // smooth scroll settles
  const box=await prompt.boundingBox(), frame=await page.locator('video').boundingBox(), vh=page.viewportSize().height
  assert.ok(box&&frame,'prompt and frame rendered')
  assert.ok(box.y>=frame.y+frame.height-2,'prompt is below the camera frame')
  assert.ok(box.y>=0&&box.y+box.height<=vh,'prompt fully visible at '+width+'px (y='+Math.round(box.y)+', h='+Math.round(box.height)+', viewport '+vh+')')
  const size=await prompt.evaluate(el=>parseFloat(getComputedStyle(el).fontSize))
  assert.ok(size>=18,'prompt text is large ('+size+'px)')
  if(process.env.BA_SCREENSHOT_DIR)await page.screenshot({path:process.env.BA_SCREENSHOT_DIR+'/camera-'+width+'.png'})
  assert.equal(errors.length,0,'browser errors: '+errors.join('; '))
  console.log('PASS responsive registration '+width+'px')
 }finally{await page.close()}
}
async function returning(browser){
 const page=await browser.newPage({viewport:{width:375,height:800},isMobile:true,hasTouch:true})
 try{
  await intercept(page)
  await page.goto(base+'/pre-register?returning=1',{waitUntil:'domcontentloaded'})
  await page.getByRole('heading',{name:'Returning Visitor',exact:true}).waitFor()
  assert.equal(await page.getByLabel('One-time SMS code').count(),0)
  await noOverflow(page,'returning 375px')
  console.log('PASS returning visitor page without SMS 375px')
 }finally{await page.close()}
}

async function pendingPass(browser){
 const page=await browser.newPage({viewport:{width:390,height:800},isMobile:true,hasTouch:true})
 try{
  await page.route('**/api/pre-register?token=*',route=>route.fulfill({
   status:200,contentType:'application/json',
   body:JSON.stringify({pass:{
    reference:'B98765432',name:'Fictional Visitor',type:'Guest',
    purpose:'Teacher Appointment',status:'PRE_REGISTERED',
    submittedAt:'2026-11-17T03:00:00.000Z',expiresAt:'2099-12-31T23:00:00.000Z',
    destination:'Fictional Faculty Office',building:'School Building',
    checkedIn:false,notice:'This pass does not allow entry'
   }})
  }))
  await page.goto(base+'/pass/'+token,{waitUntil:'domcontentloaded'})
  await page.getByRole('heading',{name:'My School Visit Pass'}).waitFor()
  await page.getByRole('link',{name:'Save QR Image for Offline Use'}).waitFor()
  assert.equal(await page.locator('a[href*="/visit/directions/"]').count(),0,
   'Pending visitor must not see authorized walking route')
  await noOverflow(page,'QR pass 390px')
  console.log('PASS offline-presentable pending QR 390px')
 }finally{await page.close()}
}
async function activePassLocation(browser){
 const context=await browser.newContext({
  viewport:{width:390,height:844},isMobile:true,hasTouch:true,
  geolocation:{latitude:14.732,longitude:120.98,accuracy:25}
 })
 await context.grantPermissions(['geolocation'],{origin:base})
 const page=await context.newPage()
 const actions=[]
 try{
  await page.route('**/api/pre-register?token=*',route=>route.fulfill({
   status:200,contentType:'application/json',
   body:JSON.stringify({pass:{
     reference:'BLOC2026',name:'Fictional Visitor',type:'Guest',
     purpose:'Teacher Appointment',status:'ADMITTED',
     submittedAt:'2026-11-19T01:00:00.000Z',expiresAt:'2099-12-31T23:00:00.000Z',
     destination:'Fictional Faculty Office',building:'School Building',
     checkedIn:true,notice:'Security approved'
   }})
  }))
  await page.route('**/api/visit/location*',route=>{
    if(route.request().method()==='GET')return route.fulfill({
      status:200,contentType:'application/json',
      body:JSON.stringify({available:true,sharing:false,accuracyMeters:null,updatedAt:null})
    })
    const body=route.request().postDataJSON()
    actions.push(body.action)
    const response=body.action==='start'?{sharing:true,message:'Sharing started'}:
      body.action==='stop'?{sharing:false,message:'Sharing stopped'}:
      {accepted:true,updatedAt:new Date().toISOString(),accuracyMeters:25}
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(response)})
  })
  await page.goto(base+'/pass/'+token,{waitUntil:'domcontentloaded'})
  await page.getByRole('heading',{name:'My School Visit Pass'}).waitFor()
  await page.getByRole('heading',{name:'Optional Phone Location'}).waitFor()
  await page.getByRole('button',{name:'Start Sharing My Location'}).click()
  await page.getByRole('button',{name:'Stop & Clear My Location'}).waitFor()
  await page.waitForFunction(()=>document.body.textContent.includes('Location received by school security.'),{timeout:15000})
  assert.ok(actions.includes('start'),'Visitor must explicitly opt in')
  assert.ok(actions.includes('update'),'Location should be sent after consent')
  await page.getByRole('button',{name:'Stop & Clear My Location'}).click()
  await page.getByText('Sharing stopped',{exact:true}).waitFor()
  assert.ok(actions.includes('stop'),'Visitor must be able to revoke location sharing')
  await noOverflow(page,'active QR location 390px')
  console.log('PASS opt-in signed-browser location controls and stop workflow')
 }finally{await context.close()}
}
;(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BA_BROWSER_CHANNEL?{channel:process.env.BA_BROWSER_CHANNEL}:{}),args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream']})
 try{
  for(const w of [320,375,390,768,1280])await registration(browser,w)
  await returning(browser)
  await pendingPass(browser)
  await activePassLocation(browser)
  console.log('All isolated visitor browser checks passed')
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
