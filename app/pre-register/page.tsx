"use client"

import { useEffect,useMemo,useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { rememberPass } from "@/lib/saved-pass"
import { FaceDetection } from "@/components/visitor/FaceDetection"
import { ageOn,requiresGuardianCheck,PURPOSES,VISITOR_TYPES,GUARDIAN_VISITOR_TYPES } from "@/lib/client-compliance"

type Destination={id:string;name:string;building?:string|null;floor?:string|null;room?:string|null;
  description?:string|null;landmark?:string|null}
type Faculty={id:string;name:string;department:string;destinationId:string;destinationName:string;building:string}
type FormData={
  fullName:string;contactNumber:string;visitorType:string;purpose:string;purposeOther:string;
  destinationId:string;birthDate:string;address:string;studentName:string;studentGrade:string;studentSection:string
}
const initial:FormData={
  fullName:"",contactNumber:"",visitorType:"Guest",purpose:"Teacher Appointment",purposeOther:"",
  destinationId:"",birthDate:"",address:"",studentName:"",studentGrade:"",studentSection:""
}
const input="w-full min-w-0 max-w-full rounded-xl border border-[#dccdd4] bg-white px-3 py-3 text-[16px] text-[#32202a] outline-none focus:border-[#82172a] focus:ring-2 focus:ring-[#d5a3b0]"
const button="inline-flex w-full items-center justify-center rounded-xl bg-[#82172a] px-5 py-3.5 font-semibold text-white disabled:opacity-40 sm:w-auto"
function weakPin(p:string){
  if(/^(\d)\1{5}$/.test(p)||/^(\d\d)\1\1$/.test(p)||/^(\d\d\d)\1$/.test(p)||/^(012345|123456|234567|345678|456789|987654|876543|765432|654321|543210)$/.test(p))return true
  return p.slice(0,3)===p.slice(3).split("").reverse().join("")||/^(\d)\1(\d)\2(\d)\3$/.test(p)&&+p[2]-+p[0]===1&&+p[4]-+p[2]===1
}
const steps=["Personal Information","Face Verification","QR & Gate Approval","Campus Directions"]

export default function PreRegisterPage(){
  const router=useRouter()
  const [form,setForm]=useState<FormData>(initial)
  const [step,setStep]=useState(0)
  const [returning,setReturning]=useState(false)
  const [destinations,setDestinations]=useState<Destination[]>([])
  const [filter,setFilter]=useState("")
  const [faculty,setFaculty]=useState<Faculty[]>([])
  const [facultyFilter,setFacultyFilter]=useState("")
  const [loading,setLoading]=useState(false)
  const [error,setError]=useState("")
  const [consent,setConsent]=useState(false)
  const [faceKey,setFaceKey]=useState(0)
  const [token,setToken]=useState("")
  // Optional returning-visitor prefill (PIN sign-in). Nothing is shown before the PIN is verified.
  const [lookupAvailable,setLookupAvailable]=useState(false)
  const [lookupPin,setLookupPin]=useState("")
  const [newPin,setNewPin]=useState("")
  const [newPinConfirm,setNewPinConfirm]=useState("")
  const [lookupBusy,setLookupBusy]=useState(false)
  const [lookupNote,setLookupNote]=useState("")
  const [grant,setGrant]=useState("")
  const [savedPhotoUrl,setSavedPhotoUrl]=useState("")
  const [retakePhoto,setRetakePhoto]=useState(false)
  type Saved={fullName:string;visitorType:string;birthDate:string|null;address:string|null;studentName:string|null;studentGrade:string|null;studentSection:string|null}
  const [saved,setSaved]=useState<Saved|null>(null)
  const [lookupChecked,setLookupChecked]=useState(false)
  const [manual,setManual]=useState(false)
  const [editing,setEditing]=useState(false)
  const childVisit=requiresGuardianCheck(form.visitorType,form.purpose)
  // Returning visitor, verified and recognised: only purpose + destination are asked. A child-related
  // purpose still needs guardian/student details; if the saved record lacks them the full form opens.
  const savedNeedsMore=Boolean(saved)&&childVisit&&(!(GUARDIAN_VISITOR_TYPES as readonly string[]).includes(saved!.visitorType)||
    !saved!.birthDate||!saved!.address||!saved!.studentName||!saved!.studentGrade||!saved!.studentSection)
  const savedMode=returning&&Boolean(grant)&&Boolean(saved)&&!editing&&!savedNeedsMore
  const showForm=!returning||savedMode||Boolean(saved)||manual||(lookupChecked&&!lookupAvailable)
  const age=useMemo(()=>ageOn(form.birthDate),[form.birthDate])
  const choices=destinations.filter(d=>((d.name+" "+(d.building||"")).toLowerCase()).includes(filter.toLowerCase()))
  useEffect(()=>{
    const isReturning=new URLSearchParams(window.location.search).get("returning")==="1"
    setReturning(isReturning)
    if(isReturning)fetch("/api/returning/pin",{cache:"no-store"}).then(r=>r.json())
      .then(j=>setLookupAvailable(j.available===true)).catch(()=>setLookupAvailable(false)).finally(()=>setLookupChecked(true))
    fetch("/api/faculty-directory",{cache:"no-store"}).then(async response=>{
      const j=await response.json()
      if(!response.ok)throw Error(j.error||"Faculty directory unavailable")
      setFaculty(j.faculty||[])
    }).catch(()=>setFaculty([]))
    fetch("/api/client-demo?action=destinations",{cache:"no-store"})
      .then(async r=>{const j=await r.json();if(!r.ok)throw Error(j.error||"Could not load campus destinations");return j})
      .then(j=>setDestinations(j.destinations||[]))
      .catch(e=>setError(e instanceof Error?e.message:"Could not load campus destinations"))
  },[])
  const selectedDestination=destinations.find(d=>d.id===form.destinationId)||null
  // Student-related purposes are only valid for a Parent or Guardian. Offer only those
  // choices instead of letting the server reject the submission after face capture.
  const typeChoices:readonly string[]=childVisit?GUARDIAN_VISITOR_TYPES:VISITOR_TYPES
  async function pinSignIn(){
    if(lookupBusy)return
    if(!/^09\d{9}$/.test(form.contactNumber)||!/^\d{6}$/.test(lookupPin)){setError("Enter your 11-digit mobile number and your 6-digit PIN.");return}
    setLookupBusy(true);setError("");setLookupNote("")
    try{
      const r=await fetch("/api/returning/pin",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({contactNumber:form.contactNumber,pin:lookupPin})})
      const j=await r.json()
      if(!r.ok)throw Error((j.error||"Number or PIN not recognised.")+(r.status===429?" Too many tries. Please wait before trying again, or register normally.":""))
      const p=j.profile
      setSaved(p?{fullName:p.fullName,visitorType:p.visitorType,birthDate:p.birthDate,address:p.address,
        studentName:p.studentName,studentGrade:p.studentGrade,studentSection:p.studentSection}:null);setEditing(false)
      if(p)setForm(f=>({...f,fullName:p.fullName||f.fullName,
        visitorType:(VISITOR_TYPES as readonly string[]).includes(p.visitorType)?p.visitorType:f.visitorType,
        birthDate:p.birthDate||f.birthDate,address:p.address||f.address,studentName:p.studentName||f.studentName,
        studentGrade:p.studentGrade||f.studentGrade,studentSection:p.studentSection||f.studentSection}))
      setGrant(j.grant||"");setSavedPhotoUrl(j.photoUrl||j.photoPreviewUrl||"");setRetakePhoto(false)
      setLookupNote("Welcome back. Your saved details were loaded; just choose today's purpose and destination.")
      if(!p)setManual(true)
      setLookupPin("")
    }catch(e){setError(e instanceof Error?e.message:"Number or PIN not recognised.")}
    finally{setLookupBusy(false)}
  }
  function update<K extends keyof FormData>(key:K,value:FormData[K]){
    if(key==="contactNumber"&&grant){setGrant("");setSavedPhotoUrl("");setSaved(null);setEditing(false)}
    setForm(f=>{
      const nextForm={...f,[key]:value}
      if(key==="purpose"&&requiresGuardianCheck(nextForm.visitorType,String(value))&&
        !(GUARDIAN_VISITOR_TYPES as readonly string[]).includes(nextForm.visitorType))nextForm.visitorType="Parent"
      return nextForm
    })
    setError("")
  }
  function next(e:React.FormEvent){
    e.preventDefault()
    if(!savedMode&&(!form.fullName.trim()||form.fullName.trim().length<3||!/^09\d{9}$/.test(form.contactNumber))){
      setError("Enter your full name and a valid 11-digit Philippine contact number.");return
    }
    if(!form.destinationId||!form.purpose||form.purpose==="Other"&&form.purposeOther.trim().length<3){
      setError("Choose your purpose and destination.");return
    }
    if(childVisit && !savedMode && (!form.birthDate||age===null||!form.address.trim()||
      !form.studentName.trim()||!form.studentGrade.trim()||!form.studentSection.trim())){
      setError("For a child-related visit, complete your birthday, address, student name, grade, and section.");return
    }
    if(!consent){setError("Read and accept the privacy acknowledgement.");return}
    if(newPin||newPinConfirm){
      if(!/^\d{6}$/.test(newPin)){setError("Your PIN must be exactly 6 digits.");return}
      if(newPin!==newPinConfirm){setError("The two PIN entries do not match.");return}
      if(weakPin(newPin)){setError("Choose a PIN that is harder to guess (not 000000, 123456, repeating or sequential digits).");return}
    }
    setStep(1)
    setError("")
  }
  async function submit(photo:string|null){
    if(loading)return
    setLoading(true);setError("")
    try{
      const result=await fetch("/api/pre-register",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...form,reusePhotoGrant:grant,useSavedDetails:savedMode,...(newPin&&!grant?{pin:newPin,pinConfirm:newPinConfirm}:{}),...(photo?{facePhoto:photo}:{}),privacyConsent:consent})
      })
      const data=await result.json()
      if(!result.ok){
        throw Error(data.error||"Could not save your pre-registration")
      }
      setToken(data.token)
      rememberPass({token:data.token,reference:String(data.reference||data.referenceNumber||"")})
      setStep(2)
      router.push("/pass/"+encodeURIComponent(data.token))
    }catch(e){
      setError(e instanceof Error?e.message:"Could not submit")
      // A saved photo that could not be reused (e.g. the 15-minute grant lapsed): fall back to a new capture.
      if(!photo)setRetakePhoto(true)
      setFaceKey(i=>i+1)
    }finally{setLoading(false)}
  }
  return <main className="min-h-screen w-full min-w-0 overflow-x-clip bg-[#faf5f7] px-3 py-5 text-[#281822] sm:px-6 sm:py-9">
    <div className="mx-auto w-full max-w-[940px] space-y-5">
      <header className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#b52e4c] via-[#82172a] to-[#471320] p-5 text-white shadow-xl sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-xs font-bold uppercase tracking-[.15em] text-[#f5d4dd]">Bantay-Agapay · Visitor Access</p>
            <h1 className="mt-2 text-[1.6rem] font-extrabold leading-tight sm:text-3xl">{returning?"Returning Visitor":"School Visitor Pre-Registration"}</h1></div>
          <Link href="/" className="rounded-full border border-white/50 px-4 py-2 text-xs font-semibold text-white">← Home</Link>
        </div>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#fff0f2]">
          Complete your details from anywhere (returning visitors only choose purpose and destination). Save your QR pass and show it at the school gate.
          Security checks your identity and records entry only after approval.
        </p>
      </header>
      <nav aria-label="Registration progress" className="grid grid-cols-4 gap-1.5 sm:gap-3">
        {steps.map((name,i)=><div key={name} className={"min-w-0 rounded-xl px-1.5 py-2.5 text-center text-[10px] font-semibold leading-tight sm:p-3 sm:text-xs "+
          (i===step?"bg-[#82172a] text-white":i<step?"bg-[#eddde3] text-[#6c2236]":"bg-white text-gray-500")}>
          <span className="mb-1 block text-sm sm:text-lg">{i+1}</span>{name}
        </div>)}
      </nav>
      {error&&<div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">{error}</div>}
      <section className="min-w-0 rounded-2xl border border-[#eee1e6] bg-white p-4 shadow-sm sm:p-7">
        {step===0&&<form onSubmit={next} className="space-y-5">
          <div><h2 className="text-xl font-bold">Step 1 · Your Personal Information</h2>
            <p className="mt-1 text-sm text-gray-600">Required fields help school security process your visit without unnecessary delays.</p></div>
          {returning&&!lookupChecked&&<p role="status" className="text-sm text-gray-600">Checking returning-visitor service…</p>}
          {returning&&lookupChecked&&!lookupAvailable&&<p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Quick returning-visitor sign-in is not available right now. Please fill in the form below; it only takes a minute and you still receive a new QR pass.</p>}
          {returning&&lookupAvailable&&!savedMode&&!saved&&!manual&&<div className="min-w-0 space-y-3 rounded-xl border border-[#ddc3ca] bg-[#fff8f9] p-4">
            <h3 className="text-base font-bold text-[#82172a]">Welcome back</h3>
            <p className="text-xs text-[#714358]">Enter your mobile number and the 6-digit PIN you set before. We load your saved details and you only choose your purpose and destination. You get a new QR pass and security still verifies you at the gate.</p>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold" htmlFor="returning-mobile">Mobile number
                <input id="returning-mobile" inputMode="tel" autoComplete="tel" maxLength={11} className={input+" mt-1"} value={form.contactNumber} onChange={e=>update("contactNumber",e.target.value.replace(/\D/g,""))} placeholder="09XXXXXXXXX"/></label>
              <label className="block text-sm font-semibold" htmlFor="returning-pin">Your 6-digit PIN
                <input id="returning-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} className={input+" mt-1"} value={lookupPin} onChange={e=>setLookupPin(e.target.value.replace(/\D/g,""))} placeholder="6 digits"/></label>
            </div>
            <button type="button" disabled={lookupBusy||lookupPin.length!==6||form.contactNumber.length!==11} onClick={()=>void pinSignIn()} className={button}>{lookupBusy?"Checking…":"Continue"}</button>
            <p className="text-xs text-[#541322]">Forgot PIN? Register normally or ask security to reset it.</p>
            <button type="button" onClick={()=>{setManual(true);setError("")}} className="text-xs font-semibold text-[#82172a] underline">Enter my details instead</button>
          </div>}
          {returning&&saved&&grant&&lookupNote&&<p role="status" className="rounded-xl bg-[#f7eff2] p-3 text-sm text-[#541322]">{lookupNote}</p>}
          {savedMode&&saved&&<div className="min-w-0 space-y-2 rounded-xl border border-[#ddc3ca] bg-[#fff8f9] p-4">
            <p className="text-sm font-bold text-[#82172a]">Your saved details</p>
            <div className="flex flex-wrap items-center gap-4">
              {savedPhotoUrl&&/* eslint-disable-next-line @next/next/no-img-element */<img src={savedPhotoUrl} alt="Your saved photo" className="h-20 w-20 rounded-xl object-cover"/>}
              <dl className="min-w-0 space-y-1 text-sm">
                <div><dt className="inline font-semibold">Name: </dt><dd className="inline break-words">{saved.fullName}</dd></div>
                <div><dt className="inline font-semibold">Visitor type: </dt><dd className="inline">{saved.visitorType}</dd></div>
                <div><dt className="inline font-semibold">Mobile: </dt><dd className="inline">{form.contactNumber}</dd></div>
                {childVisit&&<div><dt className="inline font-semibold">Student: </dt><dd className="inline break-words">{saved.studentName} · {saved.studentGrade} · {saved.studentSection}</dd></div>}
              </dl>
            </div>
            <button type="button" onClick={()=>setEditing(true)} className="text-xs font-semibold text-[#82172a] underline">Something changed? Edit my details</button>
          </div>}
          {savedNeedsMore&&grant&&<p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Your saved record does not include the guardian and student details needed for a child-related visit. Please complete them below; they are saved for next time.</p>}
          {showForm&&<>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
            {!savedMode&&<>
            <label className="min-w-0 text-sm font-semibold">Full Legal Name *
              <input required autoComplete="name" maxLength={200} className={input+" mt-1"} value={form.fullName} onChange={e=>update("fullName",e.target.value)} placeholder="First Middle Last" />
            </label>
            <label className="min-w-0 text-sm font-semibold">Contact Number *
              <input required inputMode="tel" autoComplete="tel" pattern="09[0-9]{9}" maxLength={11} className={input+" mt-1"} value={form.contactNumber} onChange={e=>update("contactNumber",e.target.value)} placeholder="09XXXXXXXXX"/>
            </label>
            <label className="min-w-0 text-sm font-semibold">Visitor Type *
              <select className={input+" mt-1"} value={form.visitorType} onChange={e=>update("visitorType",e.target.value)}>{typeChoices.map(v=><option key={v}>{v}</option>)}</select>
              {childVisit&&<span className="mt-1 block text-xs font-normal text-gray-600">Student-related visits are for a parent or legal guardian.</span>}
            </label>
            </>}
            <label className="min-w-0 text-sm font-semibold">Purpose of Visit *
              <select className={input+" mt-1"} value={form.purpose} onChange={e=>update("purpose",e.target.value)}>{PURPOSES.map(v=><option key={v}>{v}</option>)}</select>
            </label>
            {form.purpose==="Other"&&<label className="sm:col-span-2 min-w-0 text-sm font-semibold">Please Specify *
              <textarea maxLength={180} rows={2} className={input+" mt-1"} value={form.purposeOther} onChange={e=>update("purposeOther",e.target.value)} />
            </label>}
          </div>
          {childVisit&&!savedMode&&<fieldset className="min-w-0 space-y-3 rounded-xl border border-[#ddc3ca] bg-[#fff8f9] p-4">
            <legend className="px-2 text-sm font-bold text-[#82172a]">Guardian and Student Verification</legend>
            <p className="text-xs text-[#714358]">Enter the details as recorded with the school. Your mobile number and birthday must match the school's guardian record; middle names, accents and formats such as "Grade 7" or "7" are accepted. If something differs, the school reviews it before your visit.</p>
            <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="text-sm font-semibold">Birthday *<input type="date" required className={input+" mt-1"} value={form.birthDate} max={new Date().toISOString().slice(0,10)} onChange={e=>update("birthDate",e.target.value)}/></label>
              <label className="text-sm font-semibold">Age (calculated)<input readOnly className={input+" mt-1 bg-gray-50"} value={age??""} aria-label="Calculated age" /></label>
              <label className="text-sm font-semibold sm:col-span-2">Address *<textarea rows={2} maxLength={500} required className={input+" mt-1"} value={form.address} onChange={e=>update("address",e.target.value)}/></label>
              <label className="text-sm font-semibold sm:col-span-2">Student Full Name *<input required className={input+" mt-1"} maxLength={200} value={form.studentName} onChange={e=>update("studentName",e.target.value)}/></label>
              <label className="text-sm font-semibold">Student Grade *<input required className={input+" mt-1"} maxLength={32} value={form.studentGrade} placeholder="e.g. 7 or Grade 7" onChange={e=>update("studentGrade",e.target.value)}/></label>
              <label className="text-sm font-semibold">Student Section *<input required className={input+" mt-1"} maxLength={100} value={form.studentSection} onChange={e=>update("studentSection",e.target.value)}/></label>
            </div>
          </fieldset>}
          <div className="min-w-0 space-y-2">
            <label className="block text-sm font-semibold" htmlFor="faculty-search">Looking for a teacher?</label>
            <input id="faculty-search" className={input} value={facultyFilter}
              onChange={e=>setFacultyFilter(e.target.value)} placeholder="Search teacher name (optional)"/>
            {facultyFilter.trim().length>=2&&<div className="grid max-h-48 min-w-0 gap-1 overflow-y-auto rounded-xl border border-rose-200 p-2">
              {faculty.filter(f=>f.name.toLowerCase().includes(facultyFilter.toLowerCase())).slice(0,12).map(f=>
                <button key={f.id} type="button" className="min-w-0 rounded-lg bg-[#faf4f7] px-3 py-2.5 text-left text-sm hover:bg-[#f2e1e8]"
                  onClick={()=>{update("destinationId",f.destinationId);setFacultyFilter(f.name);setFilter("")}}>
                  <strong className="block break-words">{f.name}</strong>
                  <span className="text-xs text-gray-600">{f.department} · {f.destinationName}</span>
                </button>)}
              {!faculty.some(f=>f.name.toLowerCase().includes(facultyFilter.toLowerCase()))&&
                <p className="p-2 text-xs text-gray-600">No published teacher office found. Ask security for assistance.</p>}
            </div>}
          </div>
          <div className="min-w-0 space-y-2">
            <label className="block text-sm font-semibold" htmlFor="destination-search">Destination *</label>
            <input id="destination-search" className={input} value={filter} onChange={e=>setFilter(e.target.value)} placeholder="Search faculty, teacher's office or building"/>
            <select required className={input} value={form.destinationId} onChange={e=>update("destinationId",e.target.value)}>
              <option value="">Select campus destination</option>
              {choices.map(d=><option key={d.id} value={d.id}>{d.name}{d.building?" — "+d.building:""}</option>)}
            </select>
            {selectedDestination&&<div aria-live="polite" className="rounded-xl border border-[#ead7de] bg-[#fdf8fa] p-3 text-sm">
              <strong className="block break-words text-[#541322]">{selectedDestination.name}</strong>
              {[selectedDestination.building,selectedDestination.floor,selectedDestination.room].filter(Boolean).length>0&&
                <span className="block text-xs text-gray-600">{[selectedDestination.building,selectedDestination.floor,selectedDestination.room].filter(Boolean).join(" · ")}</span>}
              {selectedDestination.description?<p className="mt-2 whitespace-pre-line break-words text-gray-700">{selectedDestination.description}</p>:
                <p className="mt-2 text-xs text-gray-500">No additional building notes from the school.</p>}
              {selectedDestination.landmark&&<p className="mt-1 break-words text-xs text-gray-600">Landmark: {selectedDestination.landmark}</p>}
            </div>}
            <p className="text-xs text-gray-500">Unsure where your teacher is? Search the faculty or office. Security can assist when you arrive.</p>
          </div>
          {!grant&&!savedMode&&<fieldset className="min-w-0 space-y-2 rounded-xl border border-[#ddc3ca] bg-[#fff8f9] p-4">
            <legend className="px-2 text-sm font-bold text-[#82172a]">Faster next time (optional)</legend>
            <p className="text-xs text-[#714358]">Create a 6-digit PIN for faster registration next time. Skip it if you prefer. Never share your PIN. If this number already has a PIN, it stays unchanged; ask security to reset it if you forgot it.</p>
            <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold" htmlFor="new-pin">6-digit PIN
                <input id="new-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} className={input+" mt-1"} value={newPin} onChange={e=>{setNewPin(e.target.value.replace(/\D/g,""));setError("")}} placeholder="Optional"/></label>
              <label className="text-sm font-semibold" htmlFor="new-pin-confirm">Confirm PIN
                <input id="new-pin-confirm" type="password" inputMode="numeric" autoComplete="off" maxLength={6} className={input+" mt-1"} value={newPinConfirm} onChange={e=>{setNewPinConfirm(e.target.value.replace(/\D/g,""));setError("")}} placeholder="Repeat PIN"/></label>
            </div>
          </fieldset>}
          <label className="flex items-start gap-3 rounded-xl bg-[#f7eff2] p-4 text-sm">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-[#82172a]" checked={consent} onChange={e=>setConsent(e.target.checked)} required/>
            <span>I acknowledge that the school will securely process my registration details and photograph for campus access control, identity review and visit records. Entry is subject to security approval. I also understand that sharing my phone location with school security is required while I am inside the campus; it stops and is cleared when I check out.</span>
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <button className={button} type="submit">Continue to Face Verification →</button>
          </div>
          </>}
        </form>}
        {step===1&&<div className="space-y-4">
          <h2 className="text-xl font-bold">Step 2 · Face Verification</h2>
          <p className="text-sm text-gray-600">Keep one face inside the square guide. The scanner will automatically capture your photo after its three-second countdown. School security still verifies identity before entry.</p>
          {!loading&&grant&&savedPhotoUrl&&!retakePhoto&&<div className="space-y-3 rounded-xl border border-[#ddc3ca] bg-[#fff8f9] p-4 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={savedPhotoUrl} alt="Your saved photo" className="mx-auto h-48 w-48 rounded-xl object-cover"/>
            <p className="text-xs text-[#714358]">This is the photo from your earlier visit. Use it only if it still looks like you.</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
              <button type="button" className={button} onClick={()=>void submit(null)}>Use this photo</button>
              <button type="button" className="w-full rounded-xl border px-4 py-3 text-sm font-semibold sm:w-auto" onClick={()=>setRetakePhoto(true)}>Take a new photo</button>
            </div>
          </div>}
          {loading?<div className="rounded-xl bg-[#f7eff2] p-8 text-center font-semibold text-[#82172a]" role="status">Securely storing your registration and QR pass…</div>:
            (!(grant&&savedPhotoUrl)||retakePhoto)&&<FaceDetection key={faceKey} onSuccess={photo=>void submit(photo)} onError={setError}/>}
          <button type="button" onClick={()=>{setError("");setStep(0)}} className="w-full rounded-xl border px-4 py-3 text-sm font-semibold sm:w-auto">← Edit Information</button>
        </div>}
        {step>=2&&<div className="space-y-3 text-center">
          <h2 className="text-xl font-bold">Step 3 · QR Pass</h2>
          <p className="text-gray-600">Pre-registered — not yet checked in. Present your QR at the gate.</p>
          {token&&<Link href={"/pass/"+encodeURIComponent(token)} className={button}>Open My QR Pass</Link>}
        </div>}
      </section>
      <p className="px-2 text-center text-xs leading-relaxed text-gray-500">Important: A QR code is not permission to collect or release a child. School-authorized release procedures remain mandatory.</p>
    </div>
  </main>
}
