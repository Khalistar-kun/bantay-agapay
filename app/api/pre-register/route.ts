import { NextRequest,NextResponse } from 'next/server'
import { randomBytes,randomUUID } from 'crypto'
import { schoolDb,denyCrossOrigin,noStore,consentNotice,safeText,qrTokenPattern,resolveAuthorizedGuardian } from '@/lib/server/client-compliance-db'
import { PHONE,PURPOSES,VISITOR_TYPES,requiresGuardianCheck,validDate,parsePhoto,UUID } from '@/lib/client-compliance'
import { consumeRateLimit } from '@/lib/server/rate-limit'
import {locationSessionCookie} from '@/lib/server/location-session'
import { faceComparisonConfigured } from '@/lib/biometrics/face-comparator'
import { loadAnchorProfile,loadGrantedPhoto,loadReturningProfile,verifyReturningGrant } from '@/lib/server/returning-visitor'
import { anchorStillValid,moveAnchor,pinProblem,setPinIfAbsent } from '@/lib/server/returning-pin'
import { isPassExpired } from '@/lib/pass-expiry'

export const dynamic='force-dynamic'

export async function GET(req:NextRequest){
  const token=req.nextUrl.searchParams.get('token')
  if(!token||!qrTokenPattern.test(token))return NextResponse.json({error:'Invalid QR token'},{status:400})
  try{
    const db=schoolDb()
    const {data,error}=await db.from('pre_registrations').select(
      'reference_number,full_name,visitor_type,purpose,status,submitted_at,expires_at,visit_id,destinations(name,building)'
    ).eq('public_token',token).maybeSingle()
    if(error)return NextResponse.json({error:'Could not read pass'},{status:500})
    if(!data)return NextResponse.json({error:'Pass not found'},{status:404})
    const dest=data.destinations as unknown as {name:string,building:string|null}|null
    return NextResponse.json({
      pass:{reference:data.reference_number,name:data.full_name,type:data.visitor_type,purpose:data.purpose,
        status:data.status,submittedAt:data.submitted_at,expiresAt:data.expires_at,
        expired:isPassExpired(data.expires_at),
        destination:dest?.name||'',building:dest?.building||'',checkedIn:Boolean(data.visit_id),
        notice:consentNotice()}
    },{headers:noStore})
  }catch{
    return NextResponse.json({error:'Registration service unavailable'},{status:503})
  }
}

export async function POST(req:NextRequest){
  const cross=denyCrossOrigin(req);if(cross)return cross
  try{
    const raw=await req.text()
    if(raw.length>780_000)return NextResponse.json({error:'Photo or form is too large'},{status:413})
    const body=JSON.parse(raw)
    if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Invalid request'},{status:400})
    // Simplified returning-visitor registration: only purpose and destination come from the client.
    // Identity and guardian/student details are re-derived from the stored record of the SMS-verified
    // number; client-supplied copies of them are ignored.
    if(body.useSavedDetails===true){
      const savedGrant=typeof body.contactNumber==='string'&&PHONE.test(body.contactNumber)?verifyReturningGrant(body.reusePhotoGrant,body.contactNumber):null
      if(!savedGrant)
        return NextResponse.json({error:'Your verification expired. Please sign in again or enter your details.'},{status:401})
      // A PIN grant only ever unlocks its own anchor registration (and only while the PIN still exists).
      if(savedGrant.anchorId&&!await anchorStillValid(schoolDb(),body.contactNumber,savedGrant.anchorId))
        return NextResponse.json({error:'Your sign-in expired. Please sign in again or enter your details.'},{status:401})
      const {profile}=savedGrant.anchorId
        ?await loadAnchorProfile(schoolDb(),body.contactNumber,savedGrant.anchorId)
        :await loadReturningProfile(schoolDb(),body.contactNumber)
      if(!profile)return NextResponse.json({error:'No saved details were found. Please enter your details.'},{status:400})
      Object.assign(body,{fullName:profile.fullName,visitorType:profile.visitorType,birthDate:profile.birthDate,
        address:profile.address,studentName:profile.studentName,studentGrade:profile.studentGrade,studentSection:profile.studentSection})
    }
    const fullName=safeText(body.fullName,3,200)
    const contactNumber=body.contactNumber
    const visitorType=body.visitorType
    const purpose=body.purpose
    const purposeOther=body.purposeOther
    const destinationId=body.destinationId
    if(!fullName||typeof contactNumber!=='string'||!PHONE.test(contactNumber)||
      !VISITOR_TYPES.includes(visitorType)||!PURPOSES.includes(purpose)||
      !UUID.test(destinationId)||body.privacyConsent!==true)
      return NextResponse.json({error:!VISITOR_TYPES.includes(visitorType)
        ?'Choose a visitor type: Parent, Guardian, Guest or Alumni'
        :'Complete all required registration information'},{status:400})
    const detail=purpose==='Other'?safeText(purposeOther,3,180):purpose
    if(!detail)return NextResponse.json({error:'Please specify your purpose of visit'},{status:400})
    // A returning visitor (SMS-verified lookup) may reuse their stored photo instead of capturing a new one.
    let photo=parsePhoto(body.facePhoto)
    const reuseGrant=photo?null:body.reusePhotoGrant
    if(!photo&&typeof reuseGrant!=='string')return NextResponse.json({error:'A valid face JPEG is required'},{status:400})
    const guardianVisit=requiresGuardianCheck(visitorType,purpose)
    if(guardianVisit && visitorType!=='Parent' && visitorType!=='Guardian')
      return NextResponse.json({error:'For "Visit Student" or "Child Emergency", choose Parent or Guardian as your visitor type'},{status:400})
    let birthDate:string|null=null,address:string|null=null,studentName:string|null=null
    let grade:string|null=null,section:string|null=null
    if(guardianVisit){
      birthDate=body.birthDate
      address=safeText(body.address,5,500)
      studentName=safeText(body.studentName,3,200)
      grade=safeText(body.studentGrade,1,32)
      section=safeText(body.studentSection,1,100)
      if(!validDate(birthDate)||!address||!studentName||!grade||!section)
        return NextResponse.json({error:'Guardian and student details are required'},{status:400})
    }
    // Optional PIN for faster registration next time. Validated BEFORE anything is stored; never logged or echoed.
    const wantsPin=typeof body.pin==='string'&&body.pin!==''
    if(wantsPin){
      const problem=pinProblem(body.pin,body.pinConfirm)
      if(problem)return NextResponse.json({error:problem},{status:400})
    }
    // SMS one-time-code verification was retired (school decision, 2026-12-06). Abuse is
    // bounded by the rate limits below; identity is established at the gate by the guard.
    try{
      const allowed=await consumeRateLimit(req,'prereg-ip','new',12,3600)
      if(!allowed)return NextResponse.json({error:'Registration rate limit reached. Ask school security for assistance.'},{status:429})
      const phoneAllowed=await consumeRateLimit(req,'prereg-phone',contactNumber,5,86400)
      if(!phoneAllowed)return NextResponse.json({error:'Daily registration limit reached. Contact school security.'},{status:429})
    }catch{
      return NextResponse.json({error:'Registration safety checks are temporarily unavailable. Contact the school.'},{status:503})
    }
    const db=schoolDb()
    const grantInfo=typeof body.reusePhotoGrant==='string'&&body.reusePhotoGrant?verifyReturningGrant(body.reusePhotoGrant,contactNumber):null
    if(grantInfo?.anchorId&&!await anchorStillValid(db,contactNumber,grantInfo.anchorId))
      return NextResponse.json({error:'Your sign-in expired. Please sign in again or enter your details.'},{status:401})
    if(!photo){
      photo=await loadGrantedPhoto(db,reuseGrant,contactNumber)
      if(!photo)return NextResponse.json({error:'Your saved photo could not be reused. Please take a new photo.'},{status:400})
    }
    const {data:destination,error:dError}=await db.from('destinations')
      .select('id').eq('id',destinationId).eq('active',true).maybeSingle()
    if(dError||!destination)return NextResponse.json({error:'Destination unavailable'},{status:400})
    // Do not allow unlimited public pre-registrations against one phone number.
    const since=new Date(Date.now()-24*3600*1000).toISOString()
    const {count,error:countError}=await db.from('pre_registrations')
      .select('id',{count:'exact',head:true}).eq('contact_number',contactNumber).gte('submitted_at',since)
    if(countError)return NextResponse.json({error:'Registration unavailable'},{status:503})
    if((count||0)>=5)return NextResponse.json({error:'Daily registration limit reached. Contact school security.'},{status:429})
    let detailsStatus='NOT_APPLICABLE',guardianId:null|string=null,studentId:null|string=null
    if(guardianVisit){
      const result=await resolveAuthorizedGuardian(db,{
        fullName,contactNumber,birthDate:birthDate as string,address:address as string,
        studentFullName:studentName as string,studentGrade:grade as string,studentSection:section as string
      })
      detailsStatus=result.matched?'MATCH':'MISMATCH'
      guardianId=result.guardianId
      studentId=result.studentId
    }
    const id=randomUUID(),token=randomBytes(16).toString('hex')
    const referenceNumber='B'+randomBytes(4).toString('hex').toUpperCase()
    const photoPath='pre-register/'+id+'/'+randomBytes(8).toString('hex')+'.jpg'
    const uploaded=await db.storage.from('visitor-faces').upload(photoPath,photo,{
      contentType:'image/jpeg',upsert:false
    })
    if(uploaded.error)return NextResponse.json({error:'Could not securely store your photo'},{status:500})
    // A registry mismatch is recorded for information only; the guard verifies the person face to face at the gate.
    const status='PRE_REGISTERED'
    const {error:saveError}=await db.from('pre_registrations').insert({
      id,public_token:token,reference_number:referenceNumber,
      full_name:fullName,contact_number:contactNumber,visitor_type:visitorType,
      purpose:detail,destination_id:destinationId,visitor_photo_path:photoPath,
      guardian_birth_date:birthDate,guardian_address:address,student_full_name:studentName,
      student_grade:grade,student_section:section,guardian_id:guardianId,student_id:studentId,
      guardian_details_status:detailsStatus,status,photo_review_status:'PENDING',
      // Without a contracted comparison provider an automated MATCH is impossible; the guard's
      // side-by-side review of the enrolled reference photo is then the required identity check.
      biometric_status:guardianVisit&&faceComparisonConfigured()?'PENDING':'NOT_REQUIRED',
      privacy_acknowledged_at:new Date().toISOString()
    })
    if(saveError){
      await db.storage.from('visitor-faces').remove([photoPath])
      return NextResponse.json({error:'Unable to save pre-registration'},{status:500})
    }
    // PIN: stored only when the number has none (never overwritten), silently, so the response cannot reveal
    // whether a PIN existed. A PIN-signed-in visitor's newest registration becomes the anchor (details stay current).
    if(grantInfo?.anchorId)await moveAnchor(db,contactNumber,grantInfo.anchorId,id)
    else if(wantsPin)await setPinIfAbsent(db,contactNumber,body.pin,id)
    // Never expose whether a student's information matched in public responses.
    // The location cookie is issued ONLY after registration succeeds; the QR token alone never suffices.
    // This grants no tracking consent; it merely protects a future opt-in.
    const response=NextResponse.json({
      token,referenceNumber,status:'PRE_REGISTERED',notice:consentNotice()
    },{status:201,headers:noStore})
    try{
      const cookie=locationSessionCookie(token)
      response.cookies.set(cookie.name,cookie.value,cookie.options)
    }catch{
      // Registration remains valid even if the optional tracking module is off.
    }
    return response
  }catch{
    return NextResponse.json({error:'Could not process registration'},{status:400})
  }
}
