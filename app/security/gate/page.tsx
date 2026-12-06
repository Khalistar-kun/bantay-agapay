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
type Corrections={fullName:string;visitorType:string;guardianBirthDate:string;guardianAddress:string;
 studentName:string;studentGrade:string;studentSection:string}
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
 const [editing,setEditing]=useState(false)
 const [corrections,setCorrections]=useState<Corrections|null>(null)
 const [adminNote,setAdminNote]=useState("")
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
   setEditing(false)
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
     setCorrections({fullName:r.fullName,visitorType:r.visitorType,guardianBirthDate:r.guardianBirthday||"",
       guardianAddress:r.guardianAddress||"",studentName:r.studentName||"",studentGrade:r.studentGrade||"",
       studentSection:r.studentSection||""})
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
 async function action(type:"compare-face"|"review-photo"|"approve"|"deny"|"checkout"|"correct-details"|"resolve-review",
   extra:Record<string,unknown>={}){
   if(!registration)return
   setBusy(true);setError("");setNotice("")
   try{
     const res=await fetch("/api/security/gate",{
       method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify({action:type,token:registration.token,referenceReviewed,notes,reason,...extra})
     })
     const data=await res.json()
     if(!res.ok)throw Error(data.error||"Action rejected")
     setNotice(data.message||(type==="compare-face"?"Face comparison completed.":type==="review-photo"?"Photo review decision recorded.":
       type==="approve"?"Visitor checked in. Entry time recorded.":type==="checkout"?"Visitor checked out. Exit time recorded.":"Entry rejected and reason recorded."))
     if(type==="correct-details"||type==="resolve-review")setAdminNote("")
     await open({id:registration.id},true)
     await loadPending()
   }catch(e){setError(e instanceof Error?e.message:"Could not complete gate action")}
   finally{setBusy(false)}
 }
 const isGuardian=Boolean(registration&&CHILD_PURPOSES.includes(registration.purpose))
 const open_=registration&&(registration.status==="PRE_REGISTERED"||registration.status==="NEEDS_REVIEW")
 const eligible=Boolean(registration&&registration.status==="PRE_REGISTERED"&&registration.blockers.length===0)
 const photoBlockers=registration?registration.blockers.filter(b=>!b.startsWith("Compare the person")):[]
 const canMarkPhoto=Boolean(registration&&registration.status==="PRE_REGISTERED"&&registration.photoAvailable&&
   (!isGuardian||(registration.guardianDetailsStatus==="MATCH"&&registration.referencePhotoUrl&&referenceReviewed)))
 const filteredPending=pending.filter(item=>{
   const query=queueFilter.trim().toLowerCase()
   return !query||[item.full_name,item.reference_number,item.purpose,item.status]
     .some(v=>String(v||"").toLowerCase().includes(query))
 })
 const setC=(k:keyof Corrections,v:string)=>setCorrections(c=>c?{...c,[k]:v}:c)
 const typeOptions=isGuardian?["Parent","Guardian"]:["Parent","Guardian","Guest","Alumni"]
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
             onClick={()=>{setCameraOpen(v=>!v);setError("")}}>{cameraOpen?"Close Camera":"📷 Open QR Camera"}</button>
           {cameraOpen&&<div className="mx-auto mt-4 aspect-square w-full max-w-[420px] overflow-hidden rounded-2xl border-2 border-[#82172a] bg-[#1d0b15]">
             <video ref={videoRef} autoPlay playsInline muted className="h-full w-full object-cover"/>
             <canvas ref={canvasRef} className="hidden"/>
           </div>}
         </div>
         {registration&&<div ref={reviewRef} className="min-w-0 scroll-mt-4 space-y-5 rounded-2xl border border-rose-100 bg-white p-4 shadow-sm sm:p-6">
           <div className="flex flex-wrap items-center justify-between gap-2">
             <h2 className="text-xl font-bold">Security Review · {registration.reference}</h2>
             <span className={"rounded-full px-3 py-1.5 text-xs font-bold "+(registration.status==="NEEDS_REVIEW"?"bg-red-100 text-red-900":"bg-[#f3e5e9] text-[#82172a]")}>{registration.status.replace(/_/g," ")}</span>
           </div>
           <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
             <div className="space-y-2">
               <p className="text-xs font-bold text-gray-500">Registered Visitor Photo</p>
               <VisitorPhoto size="large" src={registration.photoUrl} alt={"Registered photo of "+registration.fullName}/>
               <p className="break-words text-lg font-extrabold text-[#541322]">{registration.fullName}</p>
               <p className="text-xs text-gray-600">{registration.visitorType} · {registration.purpose}</p>
             </div>
             {isGuardian&&<div className="space-y-2">
               <p className="text-xs font-bold text-gray-500">School-Enrolled Guardian Reference</p>
               {registration.referencePhotoUrl
                 // eslint-disable-next-line @next/next/no-img-element
                 ?<img src={registration.referencePhotoUrl} alt="Enrolled guardian reference photo" className="aspect-square w-full max-w-[320px] rounded-xl object-cover"/>
                 :<p className="rounded-xl bg-red-50 p-4 text-sm text-red-900">No enrolled reference available. Entry must be referred for review.</p>}
             </div>}
           </div>
           <dl className="grid min-w-0 grid-cols-1 gap-3 text-sm sm:grid-cols-2">
             {[
               ["Destination",registration.destination+(registration.building?" · "+registration.building:"")],
               ["Contact (SMS-verified)",registration.contactNumber],
               ["Student",registration.studentName||"—"],
               ["Grade & Section",registration.studentGrade&&registration.studentSection?registration.studentGrade+" · "+registration.studentSection:"—"],
               ["Guardian Details",isGuardian?registration.guardianDetailsStatus:"Not applicable"],
               ["Photo Review",registration.photoReviewStatus],
               ["Automated Face Match",!isGuardian?"Not required":registration.faceComparisonAvailable?registration.biometricStatus:"No provider · side-by-side review required"],
               ["Pass expires",new Date(registration.expiresAt).toLocaleString("en-PH",{timeZone:"Asia/Manila"})]
             ].map(([label,value])=><div key={label} className="min-w-0"><dt className="text-xs font-bold text-gray-500">{label}</dt><dd className="break-words font-semibold">{value}</dd></div>)}
           </dl>
           {isGuardian&&registration.guardianDetailsStatus!=="MATCH"&&<div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
             <strong className="block">Registry check: {registration.guardianReason}</strong>
             {registration.mismatchedFields.length>0&&<span className="mt-1 block">Differs from the school registry: {registration.mismatchedFields.join(", ")}.</span>}
           </div>}
           {registration.advisoryDifferences.length>0&&<p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-950">
             For information (does not block entry): {registration.advisoryDifferences.join(", ")} differ from the registry.
           </p>}
           {open_&&registration.blockers.length>0&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
             <strong className="block">Before entry can be approved:</strong>
             <ul className="mt-2 list-disc space-y-1 pl-5">{registration.blockers.map(b=><li key={b}>{b}</li>)}</ul>
           </div>}
           {open_&&registration.canAdminister&&corrections&&<div className="space-y-3 rounded-xl border border-[#d9b8c3] bg-[#fdf7f9] p-4">
             <div className="flex flex-wrap items-center justify-between gap-2">
               <h3 className="font-bold text-[#82172a]">Administrator review</h3>
               <button type="button" onClick={()=>setEditing(v=>!v)} className="text-sm font-semibold text-[#82172a] underline">{editing?"Hide corrections":"Correct registration details"}</button>
             </div>
             <p className="text-xs text-gray-700">Correct typing errors after confirming them with the visitor or school records. The mobile number is SMS-verified and cannot be changed here. Every change is recorded in the audit log.</p>
             {editing&&<div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
               <label className="text-xs font-semibold sm:col-span-2">Visitor full name<input className={field+" mt-1"} value={corrections.fullName} onChange={e=>setC("fullName",e.target.value)}/></label>
               <label className="text-xs font-semibold">Visitor type
                 <select className={field+" mt-1"} value={corrections.visitorType} onChange={e=>setC("visitorType",e.target.value)}>
                   {typeOptions.map(t=><option key={t}>{t}</option>)}
                   {!typeOptions.includes(corrections.visitorType)&&<option>{corrections.visitorType}</option>}
                 </select></label>
               {isGuardian&&<>
                 <label className="text-xs font-semibold">Guardian birthday<input type="date" className={field+" mt-1"} value={corrections.guardianBirthDate} onChange={e=>setC("guardianBirthDate",e.target.value)}/></label>
                 <label className="text-xs font-semibold sm:col-span-2">Guardian address<textarea rows={2} className={field+" mt-1"} value={corrections.guardianAddress} onChange={e=>setC("guardianAddress",e.target.value)}/></label>
                 <label className="text-xs font-semibold sm:col-span-2">Student full name<input className={field+" mt-1"} value={corrections.studentName} onChange={e=>setC("studentName",e.target.value)}/></label>
                 <label className="text-xs font-semibold">Student grade<input className={field+" mt-1"} value={corrections.studentGrade} onChange={e=>setC("studentGrade",e.target.value)}/></label>
                 <label className="text-xs font-semibold">Student section<input className={field+" mt-1"} value={corrections.studentSection} onChange={e=>setC("studentSection",e.target.value)}/></label>
               </>}
             </div>}
             <label className="block text-xs font-semibold">Review note (required)
               <textarea rows={2} maxLength={500} className={field+" mt-1"} value={adminNote} onChange={e=>setAdminNote(e.target.value)}
                 placeholder="e.g. Confirmed by phone with guardian; registry lists grade as 'Grade 7'."/></label>
             <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
               {editing&&<button type="button" disabled={busy||adminNote.trim().length<3}
                 onClick={()=>void action("correct-details",{note:adminNote,fields:isGuardian?corrections:{fullName:corrections.fullName,visitorType:corrections.visitorType}})}
                 className={button+" bg-[#82172a] text-white"}>Save corrections & re-verify</button>}
               {registration.status==="NEEDS_REVIEW"&&<button type="button" disabled={busy||adminNote.trim().length<3}
                 onClick={()=>void action("resolve-review",{note:adminNote})}
                 className={button+" border border-emerald-700 text-emerald-800"}>✓ Approve registration (clear flag)</button>}
             </div>
             {registration.status==="NEEDS_REVIEW"&&<p className="text-xs text-gray-600">Clearing the flag returns the pass to the gate queue. Entry still requires a guard to compare the person with the registered photo.</p>}
           </div>}
           {open_&&<div className="space-y-3 border-t pt-4">
             <h3 className="font-bold">Face Photo & Identity Review</h3>
             <p className="text-sm text-gray-600">Compare the visitor in front of you with the registered photo{isGuardian?" and the school's enrolled guardian reference":""}.</p>
             {isGuardian&&registration.faceComparisonAvailable&&<div className="space-y-3 rounded-xl border border-[#e8c9d3] bg-[#fff7f9] p-4">
               <strong className="text-sm text-[#82172a]">One-to-One Biometric Verification</strong>
               <button type="button" disabled={busy||registration.guardianDetailsStatus!=="MATCH"||!registration.photoUrl||!registration.referencePhotoUrl}
                 onClick={()=>void action("compare-face")} className={button+" w-full bg-[#82172a] text-white"}>
                 Run Approved Face Comparison
               </button>
               <p className={"text-xs font-bold "+(registration.biometricStatus==="MATCH"?"text-emerald-800":"text-amber-900")}>
                 Current match status: {registration.biometricStatus||"PENDING"}
               </p>
             </div>}
             {isGuardian&&<label className="flex items-start gap-3 rounded-xl bg-[#fff6f8] p-3 text-sm">
               <input className="mt-1 size-4 accent-[#82172a]" type="checkbox" checked={referenceReviewed}
                 onChange={e=>setReferenceReviewed(e.target.checked)}/>
               <span>I compared this visitor side by side with the enrolled guardian reference photo and reviewed their student relationship.</span>
             </label>}
             <textarea className={field} rows={2} maxLength={500} value={notes}
               onChange={e=>setNotes(e.target.value)} placeholder="Optional review notes"/>
             <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
               <button disabled={busy||!canMarkPhoto}
                 onClick={()=>void action("review-photo",{decision:"PASSED"})} className={button+" bg-emerald-700 text-white"}>✓ Photo Checked</button>
               <button disabled={busy} onClick={()=>void action("review-photo",{decision:"FAILED"})} className={button+" border border-red-300 text-red-800"}>Refer Photo for Review</button>
             </div>
             {!canMarkPhoto&&registration.status==="PRE_REGISTERED"&&photoBlockers.length>0&&<p className="text-xs text-gray-600">Photo check is unavailable until: {photoBlockers[0]}</p>}
             <button disabled={busy||!eligible} onClick={()=>void action("approve")}
               className={button+" w-full bg-[#82172a] text-white"}>Approve Entry & Record Check-In</button>
             <div className="space-y-2">
               <label className="block text-xs font-semibold">Reason for Denial
                 <textarea className={field+" mt-1"} maxLength={500} value={reason} rows={2} onChange={e=>setReason(e.target.value)}/>
               </label>
               <button disabled={busy||reason.trim().length<3} onClick={()=>void action("deny")} className={button+" w-full border border-red-300 text-red-800"}>Reject Entry & Record Reason</button>
             </div>
           </div>}
           {registration.status==="ADMITTED"&&<div className="border-t pt-4">
             <p className="mb-3 text-sm text-emerald-900">Visitor was checked in. Scan the same QR again at exit to record timeout.</p>
             <button disabled={busy} onClick={()=>void action("checkout")} className={button+" w-full bg-[#82172a] text-white"}>Approve Exit · Record Checkout</button>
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
