"use client"

import { useCallback,useEffect,useRef,useState } from "react"
import Link from "next/link"
import jsQR from "jsqr"
import { VisitorPhoto } from "@/components/staff/VisitorPhoto"

type Registration={
 id:string;token:string;reference:string;fullName:string;visitorType:string;purpose:string;contactNumber:string;
 studentName:string|null;studentGrade:string|null;studentSection:string|null;
 guardianBirthday:string|null;guardianAddress:string|null;destination:string;building:string;
 submittedAt:string;expiresAt:string;status:string;photoReviewStatus:string;
 guardianDetailsStatus:string;guardianReason:string|null;mismatchedFields:string[];advisoryDifferences:string[];
 biometricStatus:string;biometricConfidence:number|null;faceComparisonAvailable:boolean;
 photoAvailable:boolean;photoUrl:string|null;referencePhotoUrl:string|null;
 blockers:string[];canAdminister:boolean;visitId:string|null;denialReason:string|null
}
type Pending={
 id:string;reference_number:string;full_name:string;visitor_type:string;purpose:string;
 status:string;submitted_at:string;expires_at:string;guardian_details_status:string;photo_review_status:string;
 destinations:{name:string}|null;photoUrl:string
}
const button="rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
const field="w-full min-w-0 rounded-xl border border-gray-300 bg-white px-3 py-3 text-[16px] outline-none focus:ring-2 focus:ring-[#d3a0af]"
const CHILD_PURPOSES=["Child Emergency","Visit Student"]

export default function GateOperations(){
 const [token,setToken]=useState("")
 const [registration,setRegistration]=useState<Registration|null>(null)
 const [pending,setPending]=useState<Pending[]>([])
 const [pendingError,setPendingError]=useState("")
 const [queueFilter,setQueueFilter]=useState("")
 const [queueSyncedAt,setQueueSyncedAt]=useState<string|null>(null)
 const [error,setError]=useState("")
 const [notice,setNotice]=useState("")
 const [reason,setReason]=useState("")
 const [notes,setNotes]=useState("")
 const [referenceReviewed,setReferenceReviewed]=useState(false)
 const [busy,setBusy]=useState(false)
 const [cameraOpen,setCameraOpen]=useState(false)
 const [denying,setDenying]=useState(false)
 const [usedCamera,setUsedCamera]=useState(false)
 const videoRef=useRef<HTMLVideoElement>(null)
 const canvasRef=useRef<HTMLCanvasElement>(null)
 const processedRef=useRef(false)
 const reviewRef=useRef<HTMLDivElement>(null)

 async function loadPending(){
   try{
     const res=await fetch("/api/security/gate?list=pending",{cache:"no-store"})
     const data=await res.json()
     if(!res.ok)throw Error(data.error||"Could not load pending gate queue")
     setPending(data.registrations||[])
     setPendingError("")
     setQueueSyncedAt(new Date().toISOString())
   }catch(e){setPendingError(e instanceof Error?e.message:"Gate queue is temporarily unavailable")}
 }
 const open=useCallback(async(by:{token?:string;id?:string},keepMessages=false)=>{
   if(!keepMessages){setError("");setNotice("")}
   const query=by.id?"id="+encodeURIComponent(by.id):"token="+encodeURIComponent((by.token||"").trim())
   if(!by.id&&!/^[a-f0-9]{32}$/i.test((by.token||"").trim())){setError("Scan a valid 32-character Bantay-Agapay QR code.");return}
   setBusy(true)
   try{
     const res=await fetch("/api/security/gate?"+query,{cache:"no-store"})
     const data=await res.json()
     if(!res.ok)throw Error(data.error||"Unable to check QR")
     const r=data.registration as Registration
     setRegistration(r)
     setToken(r.token)
     setReferenceReviewed(false)
     setTimeout(()=>reviewRef.current?.scrollIntoView({behavior:"smooth",block:"start"}),50)
   }catch(e){setRegistration(null);setError(e instanceof Error?e.message:"Could not find QR")}
   finally{setBusy(false)}
 },[])
 useEffect(()=>{
   void loadPending()
   const timer=setInterval(()=>void loadPending(),15000)
   const id=new URLSearchParams(window.location.search).get("id")
   if(id)void open({id})
   return()=>clearInterval(timer)
 },[open])
 useEffect(()=>{
   if(!cameraOpen)return
   let active=true,stream:MediaStream|null=null,raf=0
   const scan=()=>{
     if(!active)return
     const video=videoRef.current,canvas=canvasRef.current
     if(video&&canvas&&video.readyState>=2&&video.videoWidth&&!processedRef.current){
       const ctx=canvas.getContext("2d",{willReadFrequently:true})
       if(ctx){
         const scale=Math.min(1,700/video.videoWidth)
         canvas.width=Math.round(video.videoWidth*scale)
         canvas.height=Math.round(video.videoHeight*scale)
         ctx.drawImage(video,0,0,canvas.width,canvas.height)
         const img=ctx.getImageData(0,0,canvas.width,canvas.height)
         const result=jsQR(img.data,img.width,img.height,{inversionAttempts:"dontInvert"})
         const raw=result?.data?.trim()||""
         if(/^[a-f0-9]{32}$/i.test(raw)){
           processedRef.current=true
           setToken(raw)
           setUsedCamera(true)
           setCameraOpen(false)
           void open({token:raw})
           return
         }
       }
     }
     raf=requestAnimationFrame(scan)
   }
   navigator.mediaDevices?.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false})
     .then(s=>{if(!active){s.getTracks().forEach(t=>t.stop());return}
       stream=s
       const video=videoRef.current
       if(video){video.srcObject=s;void video.play().then(()=>{raf=requestAnimationFrame(scan)})}
     }).catch(()=>{setError("Camera permission denied. Paste the QR code manually.");setCameraOpen(false)})
   return()=>{active=false;cancelAnimationFrame(raf);stream?.getTracks().forEach(t=>t.stop());processedRef.current=false}
 },[cameraOpen,open])
 type CallResult={status?:string;message?:string;visitorName?:string}
 async function call(type:"compare-face"|"review-photo"|"approve"|"deny"|"checkout"|"correct-details"|"resolve-review",
   extra:Record<string,unknown>={}):Promise<CallResult>{
   if(!registration)throw Error("No visitor selected")
   const res=await fetch("/api/security/gate",{
     method:"POST",headers:{"Content-Type":"application/json"},
     body:JSON.stringify({action:type,token:registration.token,referenceReviewed,notes,reason,...extra})
   })
   const data=await res.json()
   if(!res.ok)throw Error(data.error||"Action rejected")
   return data
 }
 /** Run a gate step; on failure show the error and reload the record so the screen matches the server. */
 async function run(fn:()=>Promise<void>){
   setBusy(true);setError("");setNotice("")
   try{await fn()}
   catch(e){
     setError(e instanceof Error?e.message:"Could not complete gate action")
     if(registration)await open({id:registration.id},true)
     await loadPending()
   }finally{setBusy(false)}
 }
 /** Done with this visitor: clear the screen so the guard is ready for the next scan. */
 function finish(message:string){
   setNotice(message);setRegistration(null);setToken("");setNotes("");setReason("")
   setReferenceReviewed(false);setDenying(false)
   void loadPending()
   if(usedCamera)setCameraOpen(true)
   window.scrollTo({top:0,behavior:"smooth"})
 }
 /** One tap: face comparison (if the school uses one) -> photo checked -> admit. */
 const admit=()=>run(async()=>{
   if(!registration)return
   if(isGuardian&&registration.faceComparisonAvailable&&registration.guardianDetailsStatus==="MATCH"&&registration.referencePhotoUrl&&registration.biometricStatus!=="MATCH"){
     const d=await call("compare-face")
     if(d.status!=="MATCH"){
       setNotice(d.message||"Face comparison did not pass. Entry is held for review.")
       await open({id:registration.id},true);await loadPending();return
     }
   }
   if(registration.photoReviewStatus!=="PASSED")await call("review-photo",{decision:"PASSED"})
   const d=await call("approve")
   finish("✓ "+(d.visitorName||registration.fullName)+" admitted. Entry time recorded.")
 })
 const checkout=()=>run(async()=>{
   const d=await call("checkout")
   finish("✓ "+(d.visitorName||registration?.fullName||"Visitor")+" checked out. Exit time recorded.")
 })
 const deny=()=>run(async()=>{
   await call("deny")
   finish("Entry denied and reason recorded.")
 })
 const isGuardian=Boolean(registration&&CHILD_PURPOSES.includes(registration.purpose))
 const open_=registration&&(registration.status==="PRE_REGISTERED"||registration.status==="NEEDS_REVIEW")
 // Blockers the Admit button resolves by itself (photo check, face comparison) are not "hard" blockers.
 const hasReference=Boolean(registration?.referencePhotoUrl)
 const hardBlockers=registration?registration.blockers.filter(b=>!b.startsWith("Compare the person")&&!b.startsWith("Run the approved face")):[]
 const canAdmit=Boolean(registration&&registration.status==="PRE_REGISTERED"&&registration.photoAvailable&&
   hardBlockers.length===0&&(!hasReference||referenceReviewed))
 const needsChecklist=Boolean(registration&&registration.status==="PRE_REGISTERED"&&hardBlockers.length===0&&hasReference&&!referenceReviewed)
 const filteredPending=pending.filter(item=>{
   const query=queueFilter.trim().toLowerCase()
   return !query||[item.full_name,item.reference_number,item.purpose,item.status]
     .some(v=>String(v||"").toLowerCase().includes(query))
 })
 return <main className="min-h-screen min-w-0 overflow-x-clip bg-[#faf6f8] px-3 py-5 text-[#291722] sm:px-6">
   <div className="mx-auto max-w-6xl space-y-5">
     <header className="rounded-2xl bg-gradient-to-br from-[#ad2945] to-[#471320] p-5 text-white sm:p-8">
       <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
         <div><p className="text-xs font-bold uppercase tracking-widest text-rose-100">Bantay-Agapay · Gate Operations</p>
           <h1 className="mt-2 text-2xl font-extrabold sm:text-3xl">QR Scanner & Visitor Verification</h1>
           <p className="mt-1 text-sm text-rose-100">Verify the person, confirm authorization, and record school entry or exit.</p></div>
         <Link href="/security" className="rounded-full border border-white/50 px-4 py-2 text-center text-sm">← Security Dashboard</Link>
       </div>
     </header>
     {error&&<p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900" role="alert">{error}</p>}
     {notice&&<p className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900" role="status">{notice}</p>}
     <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
       <section className="min-w-0 space-y-5">
         <div className="rounded-2xl border border-rose-100 bg-white p-4 shadow-sm sm:p-6">
           <h2 className="text-xl font-bold">Scan Registration QR</h2>
           <p className="mt-1 text-sm text-gray-600">Position the visitor's saved QR inside the camera square, enter the token, or choose a visitor from the queue.</p>
           <form onSubmit={e=>{e.preventDefault();void open({token})}} className="mt-4 flex min-w-0 flex-col gap-2 sm:flex-row">
             <input className={field+" flex-1"} autoComplete="off" placeholder="Paste or type QR token" value={token}
               onChange={e=>setToken(e.target.value)} />
             <button disabled={busy} className={button+" bg-[#82172a] text-white"}>Look Up</button>
           </form>
           <button type="button" className={button+" mt-3 w-full border border-[#a63854] text-[#82172a] sm:w-auto"}
             onClick={()=>{if(cameraOpen)setUsedCamera(false);setCameraOpen(v=>!v);setError("")}}>{cameraOpen?"Close Camera":"📷 Open QR Camera"}</button>
           {cameraOpen&&<div className="mx-auto mt-4 aspect-square w-full max-w-[420px] overflow-hidden rounded-2xl border-2 border-[#82172a] bg-[#1d0b15]">
             <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover"/>
             <canvas ref={canvasRef} className="hidden"/>
           </div>}
         </div>
         {registration&&<div ref={reviewRef} className="min-w-0 scroll-mt-4 space-y-4 rounded-2xl border border-rose-100 bg-white p-4 shadow-sm sm:p-6">
           <div className="flex flex-wrap items-center justify-between gap-2">
             <h2 className="text-xl font-bold">{registration.fullName}</h2>
             <span className={"rounded-full px-3 py-1.5 text-xs font-bold "+(registration.status==="NEEDS_REVIEW"?"bg-red-100 text-red-900":"bg-[#f3e5e9] text-[#82172a]")}>{registration.status.replace(/_/g," ")}</span>
           </div>

           {/* One status line: tells the guard exactly what to do next. */}
           {open_&&(registration.status==="NEEDS_REVIEW"
             ?<div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
               <strong className="block text-base">Do not approve — flagged for review</strong>
               <span className="mt-1 block">{registration.blockers[0]||"This registration is flagged."}</span>
               <span className="mt-1 block text-xs">Deny entry below.</span>
             </div>
             :hardBlockers.length>0
             ?<div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
               <strong className="block text-base">Cannot approve yet</strong>
               <span className="mt-1 block">{hardBlockers[0]}</span>
               {hardBlockers.length>1&&<details className="mt-2 text-xs"><summary className="cursor-pointer font-semibold">{hardBlockers.length-1} more reason{hardBlockers.length>2?"s":""}</summary>
                 <ul className="mt-1 list-disc space-y-1 pl-5">{hardBlockers.slice(1).map(b=><li key={b}>{b}</li>)}</ul></details>}
             </div>
             :<div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-950">
               <strong className="block text-base">Ready — look at the visitor and the photo</strong>
               <span className="mt-1 block">If it is the same person, tap Approve. {registration.faceComparisonAvailable&&isGuardian?"The face comparison runs automatically.":""}</span>
             </div>)}

           <div className={"grid min-w-0 grid-cols-1 gap-4 "+(hasReference?"sm:grid-cols-2":"")}>
             <div className="space-y-2">
               <p className="text-xs font-bold text-gray-500">Registered photo</p>
               <VisitorPhoto size="large" src={registration.photoUrl} alt={"Registered photo of "+registration.fullName}/>
             </div>
             {hasReference&&<div className="space-y-2">
               <p className="text-xs font-bold text-gray-500">School's enrolled guardian photo</p>
               {/* eslint-disable-next-line @next/next/no-img-element */}
               <img src={registration.referencePhotoUrl as string} alt="Enrolled guardian reference photo" className="aspect-square w-full max-w-[320px] rounded-xl object-cover"/>
             </div>}
           </div>

           <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm">
             {[
               ["Visitor",registration.visitorType+" · "+registration.purpose],
               ["Going to",registration.destination+(registration.building?" · "+registration.building:"")],
               ...(isGuardian?[["Student",(registration.studentName||"—")+(registration.studentGrade?" · "+registration.studentGrade+(registration.studentSection?" "+registration.studentSection:""):"")]]:[]),
             ].map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs font-bold text-gray-500">{label}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
           </dl>
           <details className="text-sm">
             <summary className="cursor-pointer text-xs font-semibold text-gray-600">More details</summary>
             <dl className="mt-2 grid min-w-0 grid-cols-2 gap-3">
               {[
                 ["Reference",registration.reference],
                 ["Contact (SMS-verified)",registration.contactNumber],
                 ["School registry (info only)",!isGuardian?"Not applicable":registration.guardianDetailsStatus==="MATCH"?"Matched":"Not matched"],
                 ["Photo review",registration.photoReviewStatus],
                 ["Face match",!isGuardian?"Not required":registration.faceComparisonAvailable?registration.biometricStatus:"No provider"],
                 ["Pass expires",new Date(registration.expiresAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})]
               ].map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs font-bold text-gray-500">{label}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
             </dl>
             {registration.advisoryDifferences.length>0&&<p className="mt-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-950">
               Does not block entry: {registration.advisoryDifferences.join(", ")} differ from the registry.
             </p>}
           </details>

           {registration.status==="PRE_REGISTERED"&&<div className="space-y-3 border-t pt-4">
             {hasReference&&<label className="flex items-start gap-3 rounded-xl bg-[#fff6f8] p-3 text-sm">
               <input className="mt-1 size-5 accent-[#82172a]" type="checkbox" checked={referenceReviewed}
                 onChange={e=>setReferenceReviewed(e.target.checked)}/>
               <span>I compared the visitor with the enrolled guardian photo and checked the student relationship.</span>
             </label>}
             <button disabled={busy||!canAdmit} onClick={()=>void admit()}
               className="w-full rounded-xl bg-emerald-700 px-4 py-5 text-lg font-extrabold text-white disabled:opacity-40 disabled:cursor-not-allowed">
               {busy?"Working…":"✓ Approve Entry"}
             </button>
             {needsChecklist&&<p className="text-center text-xs text-gray-600">Tick the box above to enable Approve.</p>}
           </div>}

           {open_&&<div className="space-y-3 border-t pt-4">
             <div className="grid grid-cols-1 gap-2">
               <button type="button" disabled={busy} onClick={()=>setDenying(v=>!v)}
                 className={button+" border border-red-300 text-red-800"}>{denying?"Cancel":"Deny entry"}</button>
             </div>
             {denying&&<div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
               <p className="text-xs font-bold text-red-900">Pick a reason or type your own</p>
               <div className="flex flex-wrap gap-2">
                 {["Photo does not match visitor","Details do not match school records","No valid purpose","Pass expired"].map(r=>
                   <button type="button" key={r} onClick={()=>setReason(r)}
                     className={"rounded-full border px-3 py-1.5 text-xs font-semibold "+(reason===r?"border-red-700 bg-red-700 text-white":"border-red-300 bg-white text-red-900")}>{r}</button>)}
               </div>
               <textarea className={field} maxLength={500} value={reason} rows={2} onChange={e=>setReason(e.target.value)} placeholder="Reason (required)"/>
               <button disabled={busy||reason.trim().length<3} onClick={()=>void deny()}
                 className={button+" w-full bg-red-700 text-white"}>Confirm Deny</button>
             </div>}
           </div>}


           {registration.status==="ADMITTED"&&<div className="space-y-3 border-t pt-4">
             <p className="text-sm text-emerald-900">Visitor is inside. Scan the same QR at exit.</p>
             <button disabled={busy} onClick={()=>void checkout()} className="w-full rounded-xl bg-[#82172a] px-4 py-5 text-lg font-extrabold text-white disabled:opacity-40">{busy?"Working…":"Check Out & Record Exit"}</button>
           </div>}
           {registration.status==="EXITED"&&<p className="rounded-xl bg-gray-100 p-4 text-sm">This visitor has already checked out. Duplicate scans will not create another entry.</p>}
           {registration.status==="DENIED"&&<p className="rounded-xl bg-gray-100 p-4 text-sm">Entry was denied{registration.denialReason?": "+registration.denialReason:"."}</p>}
         </div>}
       </section>
       <aside className="min-w-0 rounded-2xl border border-rose-100 bg-white p-4 shadow-sm sm:p-6">
         <div className="flex flex-wrap items-center justify-between gap-2">
           <h2 className="text-xl font-bold">Pending and Needs Review</h2>
           <button onClick={()=>void loadPending()} className="text-sm font-semibold text-[#82172a]">Refresh</button>
         </div>
         <p className="mt-1 text-xs text-gray-500">Select a visitor to open their record. They are not recorded as campus entries until approved.</p>
         {queueSyncedAt&&<p className="mt-2 text-xs text-gray-500">Last updated {new Date(queueSyncedAt).toLocaleTimeString("en-PH",{timeZone:"Asia/Manila"})} PH</p>}
         {pendingError&&<p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-900">
           {pendingError} <button type="button" onClick={()=>void loadPending()} className="font-bold underline">Retry</button>
         </p>}
         <label className="mt-3 block text-xs font-semibold text-gray-600">Search pending visitors
           <input className={field+" mt-1"} value={queueFilter} onChange={e=>setQueueFilter(e.target.value)}
             placeholder="Name, reference or status"/>
         </label>
         <div className="mt-4 grid gap-2">
           {filteredPending.map(item=><button type="button" key={item.id}
             className={"flex min-w-0 items-center gap-3 rounded-xl border p-3 text-left hover:border-[#82172a] "+(registration?.id===item.id?"border-[#82172a] bg-[#fdf3f6]":"")}
             onClick={()=>void open({id:item.id})}>
             <VisitorPhoto size="small" src={item.photoUrl} alt={"Photo of "+item.full_name}/>
             <span className="min-w-0">
               <strong className="block break-words text-sm">{item.full_name}</strong>
               <span className="block text-xs text-gray-500">{item.reference_number} · {item.purpose}</span>
               <span className={"mt-1 block text-xs font-bold "+(item.status==="NEEDS_REVIEW"?"text-red-800":"text-amber-800")}>
                 {item.status.replace(/_/g," ")}{new Date(item.expires_at).getTime()<=Date.now()?" · expired":""}</span>
             </span>
           </button>)}
           {!filteredPending.length&&<p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-600">
             {pendingError?"Current queue could not be confirmed. Retry the connection.":
               queueFilter?"No pending registrations match your search.":"No pending pre-registrations."}
           </p>}
         </div>
       </aside>
     </div>
     <p className="text-center text-xs text-gray-500">Never release a student solely because a guardian's visitor QR was approved. Follow the school's separate authorized-child-release procedure.</p>
   </div>
 </main>
}
