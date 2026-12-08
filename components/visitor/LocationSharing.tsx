"use client"

import {useCallback,useEffect,useRef,useState} from "react"

type Status={available:boolean;sharing:boolean;accuracyMeters:number|null;updatedAt:string|null}
const maxAccuracy=150
const format=(time:string)=>new Date(time).toLocaleTimeString("en-PH",{timeZone:"Asia/Manila"})

export function LocationSharing({token}:{token:string}){
  const [permission,setPermission]=useState<"checking"|"allowed"|"denied">("checking")
  const [remoteSharing,setRemoteSharing]=useState(false)
  const [watching,setWatching]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState("")
  const [notice,setNotice]=useState("")
  const [accuracy,setAccuracy]=useState<number|null>(null)
  const [updatedAt,setUpdatedAt]=useState<string|null>(null)
  const [pageVisible,setPageVisible]=useState(true)
  // The blocking prompt can be set aside for this page view only (e.g. GPS off or a different browser), so the
  // QR needed for checkout is never hidden. Security then sees the visitor as "not sharing".
  const [promptDismissed,setPromptDismissed]=useState(false)
  const watchId=useRef<number|null>(null)
  const timerId=useRef<ReturnType<typeof setInterval>|null>(null)
  const active=useRef(false)
  const inflight=useRef(false)
  const lastSent=useRef(0)
  // Phones suspend web pages when the screen turns off, which stops updates. While the visitor
  // is actively sharing and the page is visible, ask the browser to keep the screen awake.
  const wakeLock=useRef<{release:()=>Promise<void>}|null>(null)
  const [screenAwake,setScreenAwake]=useState(false)
  const releaseWake=useCallback(()=>{
    const lock=wakeLock.current;wakeLock.current=null;setScreenAwake(false)
    if(lock)void lock.release().catch(()=>{})
  },[])
  const requestWake=useCallback(async()=>{
    const nav=navigator as Navigator&{wakeLock?:{request:(t:"screen")=>Promise<{release:()=>Promise<void>;addEventListener:(e:string,f:()=>void)=>void}>}}
    if(!nav.wakeLock||wakeLock.current||document.hidden)return
    try{
      const lock=await nav.wakeLock.request("screen")
      wakeLock.current=lock;setScreenAwake(true)
      lock.addEventListener("release",()=>{if(wakeLock.current===lock){wakeLock.current=null;setScreenAwake(false)}})
    }catch{setScreenAwake(false)}
  },[])

  const locationRequest=useCallback(async(body:Record<string,unknown>)=>{
    const res=await fetch("/api/visit/location",{
      method:"POST",credentials:"same-origin",cache:"no-store",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({token,...body})
    })
    const data=await res.json()
    if(!res.ok)throw Object.assign(new Error(data.error||"Location request failed"),{status:res.status})
    return data
  },[token])

  const clearLocal=useCallback(()=>{
    active.current=false
    if(watchId.current!==null&&navigator.geolocation){
      navigator.geolocation.clearWatch(watchId.current);watchId.current=null
    }
    if(timerId.current!==null){clearInterval(timerId.current);timerId.current=null}
    setWatching(false)
    releaseWake()
  },[releaseWake])

  useEffect(()=>{
    let alive=true
    setPageVisible(!document.hidden)
    fetch("/api/visit/location?token="+encodeURIComponent(token),{
      cache:"no-store",credentials:"same-origin"
    }).then(async r=>{
      const data=await r.json()
      if(!r.ok)throw new Error(data.error||"Location sharing unavailable")
      return data as Status
    }).then(data=>{
      if(!alive)return
      setPermission(data.available?"allowed":"denied")
      setRemoteSharing(data.sharing===true)
      setAccuracy(data.accuracyMeters)
      setUpdatedAt(data.updatedAt)
    }).catch(e=>{
      if(!alive)return
      setPermission("denied");setError(e instanceof Error?e.message:"Location sharing unavailable")
    })
    const visibility=()=>setPageVisible(!document.hidden)
    document.addEventListener("visibilitychange",visibility)
    return()=>{alive=false;clearLocal();document.removeEventListener("visibilitychange",visibility)}
  },[token,clearLocal])

  const stop=useCallback(async()=>{
    clearLocal();setBusy(true);setError("")
    try{
      const data=await locationRequest({action:"stop"})
      setRemoteSharing(false);setAccuracy(null);setUpdatedAt(null)
      setNotice(data.message||"Location sharing has stopped.")
    }catch(e){
      setError((e instanceof Error?e.message:"Could not stop sharing")+
        " The device stopped sending GPS. Retry stopping to clear the server's last shared position.")
    }finally{setBusy(false)}
  },[clearLocal,locationRequest])

  const onFix=useCallback((position:GeolocationPosition)=>{
    if(!active.current||document.hidden||inflight.current)return
    const {latitude,longitude,accuracy:meters}=position.coords
    const measuredAt=position.timestamp
    if(!Number.isFinite(meters)||meters<1||meters>maxAccuracy){
      setError("GPS accuracy is too low to share a reliable position. Move to an open area or ask a guard for directions.")
      return
    }
    if(Date.now()-measuredAt>30_000||measuredAt>Date.now()+5000){
      setError("The phone reported an old GPS reading. Waiting for a newer fix.")
      return
    }
    if(Date.now()-lastSent.current<10_000)return
    lastSent.current=Date.now()
    inflight.current=true
    void locationRequest({action:"update",latitude,longitude,accuracy:meters,measuredAt})
      .then(data=>{
        setAccuracy(data.accuracyMeters);setUpdatedAt(data.updatedAt)
        setNotice("Location received by school security.");setError("")
      }).catch(e=>{
        if((e as {status?:number}).status===409||(e as {status?:number}).status===403){
          clearLocal();setRemoteSharing(false)
        }
        setError(e instanceof Error?e.message:"GPS update could not reach school security.")
      }).finally(()=>{inflight.current=false})
  },[locationRequest,clearLocal])

  const beginWatch=useCallback(()=>{
    if(!navigator.geolocation||!active.current)return
    if(watchId.current!==null)navigator.geolocation.clearWatch(watchId.current)
    watchId.current=navigator.geolocation.watchPosition(onFix,(e)=>{
      const message=e.code===1?"Location permission was denied. Turn it on in browser settings or stop sharing.":
        e.code===3?"The phone GPS timed out. Try an open area.":"Phone GPS is currently unavailable."
      setError(message)
      if(e.code===1){setPromptDismissed(false);void stop()}
    },{enableHighAccuracy:true,timeout:15000,maximumAge:5000})
    if(timerId.current!==null)clearInterval(timerId.current)
    timerId.current=setInterval(()=>{
      if(!active.current||document.hidden||inflight.current||
        Date.now()-lastSent.current<20_000)return
      navigator.geolocation.getCurrentPosition(onFix,()=>setError(
        "No recent phone GPS reading. The guard may see your last position as stale."
      ),{enableHighAccuracy:true,timeout:12000,maximumAge:5000})
    },15000)
  },[onFix,stop])

  useEffect(()=>{
    if(!active.current||!navigator.geolocation)return
    if(!pageVisible){
      if(watchId.current!==null){navigator.geolocation.clearWatch(watchId.current);watchId.current=null}
      if(timerId.current!==null){clearInterval(timerId.current);timerId.current=null}
      releaseWake()
    }else{beginWatch();void requestWake()}
  },[pageVisible,beginWatch,releaseWake,requestWake])

  async function start(){
    if(busy||watching)return
    setBusy(true);setError("");setNotice("")
    try{
      if(!window.isSecureContext||!navigator.geolocation)
        throw new Error("This device does not support secure browser geolocation.")
      // A deliberate tap triggers native browser permission. Reject poor readings
      // BEFORE switching the server consent flag on.
      const position=await new Promise<GeolocationPosition>((resolve,reject)=>
        navigator.geolocation.getCurrentPosition(resolve,reject,{
          enableHighAccuracy:true,timeout:15000,maximumAge:0
        }))
      if(position.coords.accuracy>maxAccuracy)
        throw new Error("GPS accuracy is insufficient indoors. Try outdoors or use the campus directions.")
      await locationRequest({action:"start"})
      active.current=true;setRemoteSharing(true);setWatching(true)
      lastSent.current=0
      onFix(position)
      if(!document.hidden){beginWatch();void requestWake()}
      setNotice("Location sharing is on. Keep this page open — security stops receiving updates if you lock your phone or switch to another app or tab.")
    }catch(e){
      const code=(e as GeolocationPositionError)?.code
      setError(code===1?"Location permission denied. You can still use the QR and campus map.":
        code===3?"GPS timed out. Try again near an open area.":
        e instanceof Error?e.message:"Could not obtain a location. Ask school security for assistance.")
    }finally{setBusy(false)}
  }

  if(permission==="checking")return <section className="mt-5 rounded-xl bg-white p-4 text-sm" role="status">
    Checking location sharing…
  </section>

  const mustShare=permission==="allowed"&&!watching&&!promptDismissed
  return <section aria-label="Required location sharing" className="mt-5 rounded-2xl border border-[#ead2da] bg-[#fff8fa] p-4 sm:p-5">
    {mustShare&&<div role="dialog" aria-modal="true" aria-labelledby="loc-required-title"
      className="ba-fade-in fixed inset-0 z-[90] grid place-items-center bg-[#471320]/80 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-2xl">
        <p className="mx-auto grid size-14 place-items-center rounded-full bg-[#f3e5e9] text-2xl" aria-hidden="true">📍</p>
        <h2 id="loc-required-title" className="mt-3 text-xl font-extrabold text-[#82172a]">Location sharing is required</h2>
        <p className="mt-2 text-sm leading-relaxed text-gray-700">
          While you are inside the campus, school security must be able to see your approximate position
          so they can assist you. It stops and is cleared when you check out.
        </p>
        {error&&<p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-900">{error}</p>}
        <button type="button" onClick={()=>void start()} disabled={busy}
          className="mt-5 w-full rounded-xl bg-[#82172a] px-4 py-4 text-base font-extrabold text-white disabled:opacity-60">
          {busy?"Processing…":remoteSharing?"Resume Location Sharing":"Share My Location"}
        </button>
        <button type="button" onClick={()=>setPromptDismissed(true)}
          className="mt-3 text-sm font-semibold text-gray-600 underline">
          I can&apos;t share right now — ask a guard for help
        </button>
      </div>
    </div>}
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="text-lg font-extrabold text-[#82172a]">Required Phone Location</h3>
        <p className="mt-1 text-xs leading-relaxed text-gray-700">
          Sharing your phone location is required while you are inside the campus, so school security
          can assist you. Only approved on-duty security personnel can see a recent approximate position.
          Sharing stops and your position is cleared when you check out. This is not indoor room tracking
          or emergency monitoring. Phone GPS needs permission, HTTPS, a visible page and internet access.
        </p>
      </div>
      <span className={"rounded-full px-3 py-1 text-xs font-bold "+(watching?
        "bg-emerald-100 text-emerald-900":"bg-gray-100 text-gray-700")}>
        {watching?(pageVisible?"Sharing while open":"Paused in background"):
          remoteSharing?"Paused / not updating":"Not sharing"}
      </span>
    </div>
    {permission==="denied"?<p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
      {error||"Tracking is available only from the browser used to verify and register this visitor."}
      {" "}Your QR pass and school directions still work.
    </p>:<>
      {updatedAt&&<p className="mt-3 text-sm text-gray-700">
        Last accepted location: <strong>{format(updatedAt)} PH</strong>
        {accuracy!==null?" · Approximate accuracy ±"+Math.round(accuracy)+" m":""}
      </p>}
      {error&&<p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-900">{error}</p>}
      {notice&&<p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {!pageVisible&&<p className="mt-3 text-sm text-amber-800">Location updates pause while the page is in the background.</p>}
      {watching&&pageVisible&&<p className="mt-3 rounded-xl bg-blue-50 p-3 text-xs text-blue-900">
        Keep this page open while walking on campus. {screenAwake?"Your screen will stay on while sharing.":"Your phone may lock the screen; unlock it and return here to resume updates."} Switching apps or tabs pauses sharing.
      </p>}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={()=>void start()} disabled={busy||watching}
          className="flex-1 rounded-xl bg-[#82172a] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
          {busy?"Processing…":remoteSharing?"Resume Location Sharing":"Start Sharing My Location"}
        </button>
        {remoteSharing&&<button type="button" disabled={busy} onClick={()=>void stop()}
          className="flex-1 rounded-xl border border-[#82172a] px-4 py-3 text-sm font-bold text-[#82172a] disabled:opacity-50">
          Stop & Clear My Location
        </button>}
      </div>
    </>}
    <p className="mt-3 text-xs text-gray-600">
      Showing a QR never shares GPS on its own. If your phone cannot share, ask a security guard for help;
      your QR still works for checkout.
    </p>
  </section>
}
