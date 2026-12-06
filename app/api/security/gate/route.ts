import { NextRequest,NextResponse } from 'next/server'
import { schoolDb,requireStaff,denyCrossOrigin,qrTokenPattern,noStore,safeText,
  resolveRegistration,RESOLUTION_MESSAGES,type GuardianResolution } from '@/lib/server/client-compliance-db'
import { requiresGuardianCheck,UUID,VISITOR_TYPES,GUARDIAN_VISITOR_TYPES,validDate,FIELD_LABELS,BLOCKING_FIELDS,
  type GuardianMatchReport } from '@/lib/client-compliance'
import { compareEnrolledFaces,faceComparisonConfigured } from '@/lib/biometrics/face-comparator'

export const dynamic='force-dynamic'
const forbidden=()=>NextResponse.json({error:'Security login required'},{status:401})
const adminOnly=()=>NextResponse.json({error:'Only a school administrator can correct or clear a flagged registration'},{status:403})

const PR_FIELDS='id,public_token,reference_number,full_name,contact_number,visitor_type,purpose,destination_id,visitor_photo_path,guardian_birth_date,guardian_address,student_full_name,student_grade,student_section,guardian_id,student_id,guardian_details_status,photo_review_status,biometric_status,biometric_confidence,status,expires_at,submitted_at,visit_id,reviewed_at,denial_reason'
type PreRegistration={
  id:string;public_token:string;reference_number:string;full_name:string;contact_number:string;visitor_type:string
  purpose:string;destination_id:string;visitor_photo_path:string|null;guardian_birth_date:string|null
  guardian_address:string|null;student_full_name:string|null;student_grade:string|null;student_section:string|null
  guardian_id:string|null;student_id:string|null;guardian_details_status:string;photo_review_status:string
  biometric_status:string;biometric_confidence:number|null;status:string;expires_at:string;submitted_at:string
  visit_id:string|null;reviewed_at:string|null;denial_reason:string|null
}
type Db=ReturnType<typeof schoolDb>

async function loadRegistration(db:Db,by:{token?:string;id?:string}):Promise<PreRegistration|null>{
  let query=db.from('pre_registrations').select(PR_FIELDS)
  query=by.id?query.eq('id',by.id):query.eq('public_token',by.token as string)
  const {data,error}=await query.maybeSingle()
  if(error)throw error
  return data as unknown as PreRegistration|null
}
/** Confirms the registration photo actually exists in storage (not just a path in the row). */
async function photoAvailable(db:Db,path:string|null):Promise<boolean>{
  if(!path)return false
  const signed=await db.storage.from('visitor-faces').createSignedUrl(path,30)
  return !signed.error&&Boolean(signed.data?.signedUrl)
}
async function guardianReference(db:Db,guardianId:string|null):Promise<{url:string|null}>{
  if(!guardianId)return {url:null}
  const {data:guardian}=await db.from('authorized_guardians').select('reference_photo_path').eq('id',guardianId).maybeSingle()
  if(!guardian?.reference_photo_path)return {url:null}
  const ref=await db.storage.from('guardian-references').createSignedUrl(guardian.reference_photo_path,900)
  return {url:ref.data?.signedUrl||null}
}
function mismatchedFields(report:GuardianMatchReport|null){
  if(!report)return {blocking:[] as string[],advisory:[] as string[]}
  const keys=Object.keys(report) as (keyof GuardianMatchReport)[]
  return {
    blocking:keys.filter(k=>!report[k]&&BLOCKING_FIELDS.includes(k)).map(k=>FIELD_LABELS[k]),
    advisory:keys.filter(k=>!report[k]&&!BLOCKING_FIELDS.includes(k)).map(k=>FIELD_LABELS[k]),
  }
}
/** Every reason ordinary entry approval is currently blocked, in plain language for staff. */
function entryBlockers(pr:PreRegistration,resolution:GuardianResolution|null,hasPhoto:boolean,hasReference:boolean):string[]{
  const out:string[]=[]
  const guardian=requiresGuardianCheck(pr.visitor_type,pr.purpose)
  if(pr.status==='NEEDS_REVIEW')out.push('Flagged for review. An administrator must correct the details or clear the flag before entry can be approved.')
  else if(pr.status!=='PRE_REGISTERED')out.push('This registration is already '+pr.status.replace(/_/g,' ').toLowerCase()+'.')
  if(new Date(pr.expires_at).getTime()<=Date.now())out.push('This QR pass has expired. The visitor must register again, or an administrator may clear and extend it.')
  if(!hasPhoto)out.push('No registered photograph is available. Visual identity verification cannot be completed; do not treat this visitor as photo-verified.')
  if(pr.photo_review_status==='FAILED')out.push('A guard referred the photo for review because it did not match the person at the gate.')
  else if(pr.photo_review_status!=='PASSED')out.push('Compare the person at the gate with the registered photo, then record "Photo Checked".')
  if(guardian){
    if(resolution&&!resolution.matched){
      const fields=mismatchedFields(resolution.report).blocking
      out.push(RESOLUTION_MESSAGES[resolution.reason]+(fields.length?' Differences: '+fields.join(', ')+'.':''))
    }
    if(!hasReference)out.push('No enrolled guardian reference photo is available for side-by-side comparison.')
    if(faceComparisonConfigured()&&pr.biometric_status!=='MATCH')out.push('Run the approved face comparison (required when the school has a comparison provider).')
  }
  return out
}

export async function GET(req:NextRequest){
  const staff=await requireStaff()
  if(!staff)return forbidden()
  try{
    const db=schoolDb()
    if(req.nextUrl.searchParams.get('list')==='pending'){
      // Pending passes that are still valid, plus flagged ones from the last 7 days even if
      // expired, so an administrator can still find and resolve them.
      const now=new Date().toISOString()
      const weekAgo=new Date(Date.now()-7*86400_000).toISOString()
      const {data,error}=await db.from('pre_registrations')
        .select('id,reference_number,full_name,visitor_type,purpose,status,submitted_at,expires_at,guardian_details_status,photo_review_status,biometric_status,biometric_confidence,destinations(name)')
        .or(`and(status.eq.PRE_REGISTERED,expires_at.gte.${now}),and(status.eq.NEEDS_REVIEW,submitted_at.gte.${weekAgo})`)
        .order('submitted_at',{ascending:false}).limit(100)
      if(error)throw error
      return NextResponse.json({registrations:(data||[]).map(r=>({...r,photoUrl:'/api/staff/visitor-photo?pr='+r.id}))},{headers:noStore})
    }
    const token=req.nextUrl.searchParams.get('token')
    const id=req.nextUrl.searchParams.get('id')
    if(id){if(!UUID.test(id))return NextResponse.json({error:'Invalid registration id'},{status:400})}
    else if(!token||!qrTokenPattern.test(token))return NextResponse.json({error:'Invalid QR code'},{status:400})
    const pr=await loadRegistration(db,id?{id}:{token:token as string})
    if(!pr)return NextResponse.json({error:id?'Registration not found':'QR code not registered'},{status:404})
    const guardianVisit=requiresGuardianCheck(pr.visitor_type,pr.purpose)
    const resolution=await resolveRegistration(db,pr)
    const hasPhoto=await photoAvailable(db,pr.visitor_photo_path)
    const reference=guardianVisit?await guardianReference(db,resolution?.guardianId||pr.guardian_id):{url:null}
    const {data:dest}=await db.from('destinations').select('name,building').eq('id',pr.destination_id).maybeSingle()
    const fields=mismatchedFields(resolution?.report||null)
    return NextResponse.json({
      registration:{
        id:pr.id,token:pr.public_token,reference:pr.reference_number,fullName:pr.full_name,
        visitorType:pr.visitor_type,purpose:pr.purpose,contactNumber:pr.contact_number,
        studentName:pr.student_full_name,studentGrade:pr.student_grade,studentSection:pr.student_section,
        guardianBirthday:pr.guardian_birth_date,guardianAddress:pr.guardian_address,
        destination:dest?.name||'Unknown',building:dest?.building||'',
        submittedAt:pr.submitted_at,expiresAt:pr.expires_at,
        status:pr.status,photoReviewStatus:pr.photo_review_status,
        guardianDetailsStatus:resolution===null?'NOT_APPLICABLE':resolution.matched?'MATCH':'MISMATCH',
        guardianReason:resolution?RESOLUTION_MESSAGES[resolution.reason]:null,
        guardianFieldResults:resolution?.report||null,
        mismatchedFields:fields.blocking,advisoryDifferences:fields.advisory,
        biometricStatus:pr.biometric_status,biometricConfidence:pr.biometric_confidence,
        faceComparisonAvailable:faceComparisonConfigured(),
        photoAvailable:hasPhoto,
        photoUrl:hasPhoto?'/api/staff/visitor-photo?pr='+pr.id:null,
        referencePhotoUrl:reference.url,
        blockers:entryBlockers(pr,resolution,hasPhoto,Boolean(reference.url)),
        canAdminister:staff.role==='ADMIN',
        visitId:pr.visit_id,denialReason:pr.denial_reason
      }
    },{headers:noStore})
  }catch{
    return NextResponse.json({error:'Could not retrieve school visitor record'},{status:500})
  }
}

export async function POST(req:NextRequest){
  const staff=await requireStaff()
  if(!staff)return forbidden()
  const cross=denyCrossOrigin(req);if(cross)return cross
  try{
    const body=await req.json()
    const token=body?.token,action=body?.action
    if(typeof token!=='string'||!qrTokenPattern.test(token))
      return NextResponse.json({error:'Invalid QR code'},{status:400})
    const db=schoolDb()
    const pr=await loadRegistration(db,{token})
    if(!pr)return NextResponse.json({error:'Registration not found'},{status:404})
    const guardianVisit=requiresGuardianCheck(pr.visitor_type,pr.purpose)

    if(action==='compare-face'){
      if(!guardianVisit)
        return NextResponse.json({error:'Biometric comparison is only required for a child-related visit'},{status:400})
      if(!faceComparisonConfigured())
        return NextResponse.json({error:'No face comparison provider is configured. Compare the visitor with the enrolled reference photo side by side instead.'},{status:400})
      const resolution=await resolveRegistration(db,pr)
      if(pr.status!=='PRE_REGISTERED'||!resolution?.matched)
        return NextResponse.json({error:'Guardian record is not eligible for comparison'},{status:403})
      if(!pr.visitor_photo_path)return NextResponse.json({error:'Visitor photo missing'},{status:422})
      const {data:guardian,error:guardianError}=await db.from('authorized_guardians')
        .select('reference_photo_path,active,verified_at').eq('id',resolution.guardianId as string).maybeSingle()
      if(guardianError||!guardian?.active||!guardian.verified_at||!guardian.reference_photo_path)
        return NextResponse.json({error:'Approved guardian reference missing'},{status:422})
      const [live,reference]=await Promise.all([
        db.storage.from('visitor-faces').download(pr.visitor_photo_path),
        db.storage.from('guardian-references').download(guardian.reference_photo_path)
      ])
      if(live.error||reference.error||!live.data||!reference.data)
        return NextResponse.json({error:'Could not load protected comparison images'},{status:503})
      const result=await compareEnrolledFaces(Buffer.from(await live.data.arrayBuffer()),Buffer.from(await reference.data.arrayBuffer()))
      const biometricStatus=result.status
      const updated=await db.from('pre_registrations')
        .update({biometric_status:biometricStatus,biometric_confidence:result.confidence,
          ...(biometricStatus==='NO_MATCH'?{status:'NEEDS_REVIEW'}:{})})
        .eq('id',pr.id).eq('status','PRE_REGISTERED').select('id').maybeSingle()
      if(updated.error||!updated.data)
        return NextResponse.json({error:'Comparison result could not be saved'},{status:409})
      await db.from('identity_verification_attempts').insert({
        pre_registration_id:pr.id,reviewer_id:staff.profileId,kind:'BIOMETRIC',
        outcome:biometricStatus==='MATCH'?'MATCH':biometricStatus==='NO_MATCH'?'MISMATCH':'INCONCLUSIVE',
        notes:result.modelVersion?'Provider model: '+result.modelVersion:null
      })
      if(biometricStatus==='NO_MATCH'){
        await db.from('security_incidents').insert({
          pre_registration_id:pr.id,category:'PHOTO_REVIEW',details:'Automatic face comparison did not pass',
          created_by:staff.profileId
        })
      }
      return NextResponse.json({
        status:biometricStatus,confidence:result.confidence,
        message:biometricStatus==='MATCH'?'Comparison passed. Manual identity review is still required.':
          'Automatic comparison did not pass. Entry remains blocked for school review.'
      })
    }

    if(action==='review-photo'){
      if(pr.status!=='PRE_REGISTERED'&&pr.status!=='NEEDS_REVIEW')
        return NextResponse.json({error:'This registration is already closed'},{status:409})
      const decision=body.decision
      if(decision!=='PASSED'&&decision!=='FAILED')
        return NextResponse.json({error:'Explicit photo decision required'},{status:400})
      if(decision==='PASSED'&&!await photoAvailable(db,pr.visitor_photo_path))
        return NextResponse.json({error:'No registered photograph is available, so the photo cannot be marked as checked.'},{status:422})
      if(guardianVisit&&body.referenceReviewed!==true&&decision==='PASSED')
        return NextResponse.json({error:'Review the enrolled guardian reference photo before confirming'},{status:422})
      if(decision==='PASSED'&&pr.status==='NEEDS_REVIEW')
        return NextResponse.json({error:'This registration is flagged. An administrator must correct the details or clear the flag first.'},{status:403})
      const {error:save}=await db.from('pre_registrations')
        .update({photo_review_status:decision,...(decision==='FAILED'?{status:'NEEDS_REVIEW'}:{}),
          reviewed_by:staff.profileId,reviewed_at:new Date().toISOString()})
        .eq('id',pr.id).in('status',['PRE_REGISTERED','NEEDS_REVIEW'])
      if(save)return NextResponse.json({error:'Could not save photo review'},{status:500})
      await db.from('identity_verification_attempts').insert({
        pre_registration_id:pr.id,reviewer_id:staff.profileId,kind:'PHOTO_MANUAL',
        outcome:decision==='PASSED'?'MATCH':'MISMATCH',
        notes:safeText(body.notes,0,500)||null
      })
      await db.from('audit_logs').insert({user_id:staff.profileId,action:'PHOTO_REVIEW_'+decision,
        entity_type:'pre_registration',entity_id:pr.id})
      return NextResponse.json({success:true,photoReviewStatus:decision})
    }

    if(action==='correct-details'){
      if(staff.role!=='ADMIN')return adminOnly()
      if(pr.status!=='PRE_REGISTERED'&&pr.status!=='NEEDS_REVIEW')
        return NextResponse.json({error:'Only open registrations can be corrected'},{status:409})
      const note=safeText(body.note,3,500)
      if(!note)return NextResponse.json({error:'Record why the details are being corrected (for the audit trail)'},{status:400})
      const f=body.fields&&typeof body.fields==='object'?body.fields:{}
      const update:Record<string,string>={}
      const invalid:string[]=[]
      const text=(key:string,column:keyof PreRegistration,min:number,max:number)=>{
        if(f[key]===undefined)return
        const v=safeText(f[key],min,max)
        if(!v)invalid.push(key);else if(v!==pr[column])update[column]=v
      }
      text('fullName','full_name',3,200)
      if(guardianVisit){
        text('guardianAddress','guardian_address',5,500)
        text('studentName','student_full_name',3,200)
        text('studentGrade','student_grade',1,32)
        text('studentSection','student_section',1,100)
        if(f.guardianBirthDate!==undefined){
          if(!validDate(f.guardianBirthDate))invalid.push('guardianBirthDate')
          else if(f.guardianBirthDate!==pr.guardian_birth_date)update.guardian_birth_date=f.guardianBirthDate
        }
      }
      if(f.visitorType!==undefined&&f.visitorType!==pr.visitor_type){
        const allowed:readonly string[]=guardianVisit?GUARDIAN_VISITOR_TYPES:VISITOR_TYPES
        if(!allowed.includes(f.visitorType))invalid.push('visitorType');else update.visitor_type=f.visitorType
      }
      if(invalid.length)return NextResponse.json({error:'Some corrected values are invalid: '+invalid.join(', ')},{status:400})
      if(!Object.keys(update).length)return NextResponse.json({error:'No details were changed'},{status:400})
      const corrected={...pr,...update} as PreRegistration
      const resolution=await resolveRegistration(db,corrected)
      const matched=resolution===null||resolution.matched
      const clearFlag=pr.status==='NEEDS_REVIEW'&&matched&&pr.photo_review_status!=='FAILED'&&pr.biometric_status!=='NO_MATCH'
      const {data:saved,error:saveError}=await db.from('pre_registrations').update({
        ...update,
        guardian_details_status:resolution===null?'NOT_APPLICABLE':matched?'MATCH':'MISMATCH',
        guardian_id:resolution?.guardianId??null,student_id:resolution?.studentId??null,
        ...(clearFlag?{status:'PRE_REGISTERED'}:{}),
        reviewed_by:staff.profileId,reviewed_at:new Date().toISOString()
      }).eq('id',pr.id).eq('status',pr.status).select('id').maybeSingle()
      if(saveError||!saved)return NextResponse.json({error:'The registration changed while you were editing. Reload and try again.'},{status:409})
      await db.from('audit_logs').insert({user_id:staff.profileId,action:'REGISTRATION_CORRECTED',
        entity_type:'pre_registration',entity_id:pr.id,
        metadata:{fields:Object.keys(update),note,guardian_match:resolution===null?'NOT_APPLICABLE':matched?'MATCH':'MISMATCH'}})
      if(guardianVisit)await db.from('identity_verification_attempts').insert({
        pre_registration_id:pr.id,reviewer_id:staff.profileId,kind:'DETAILS',
        outcome:matched?'MATCH':'MISMATCH',notes:'Administrator correction: '+note
      })
      const fields=mismatchedFields(resolution?.report||null)
      return NextResponse.json({success:true,guardianMatched:matched,flagCleared:clearFlag,
        message:matched
          ?(clearFlag?'Details corrected and verified. The registration is ready for gate photo check and entry approval.'
            :'Details corrected and verified against the school registry.')
          :(resolution?RESOLUTION_MESSAGES[resolution.reason]:'Details saved.')+
            (fields.blocking.length?' Still different: '+fields.blocking.join(', ')+'.':'')})
    }

    if(action==='resolve-review'){
      if(staff.role!=='ADMIN')return adminOnly()
      if(pr.status!=='NEEDS_REVIEW')return NextResponse.json({error:'This registration is not flagged for review'},{status:409})
      const note=safeText(body.note,3,500)
      if(!note)return NextResponse.json({error:'Record what you verified before clearing the flag'},{status:400})
      const resolution=await resolveRegistration(db,pr)
      if(resolution&&!resolution.matched){
        const fields=mismatchedFields(resolution.report).blocking
        return NextResponse.json({error:'Cannot clear: '+RESOLUTION_MESSAGES[resolution.reason]+
          (fields.length?' Differences: '+fields.join(', ')+'. Correct the details or update the school registry first.':''),
          blockers:fields},{status:422})
      }
      const expired=new Date(pr.expires_at).getTime()<=Date.now()
      const {data:saved,error:saveError}=await db.from('pre_registrations').update({
        status:'PRE_REGISTERED',
        // The guard must still compare the person in front of them at the gate.
        photo_review_status:'PENDING',
        biometric_status:guardianVisit&&faceComparisonConfigured()?'PENDING':'NOT_REQUIRED',
        guardian_details_status:resolution===null?'NOT_APPLICABLE':'MATCH',
        guardian_id:resolution?.guardianId??null,student_id:resolution?.studentId??null,
        ...(expired?{expires_at:new Date(Date.now()+24*3600_000).toISOString()}:{}),
        reviewed_by:staff.profileId,reviewed_at:new Date().toISOString()
      }).eq('id',pr.id).eq('status','NEEDS_REVIEW').select('id').maybeSingle()
      if(saveError||!saved)return NextResponse.json({error:'The registration changed. Reload and try again.'},{status:409})
      await db.from('audit_logs').insert({user_id:staff.profileId,action:'REVIEW_FLAG_CLEARED',
        entity_type:'pre_registration',entity_id:pr.id,metadata:{note,extended:expired}})
      return NextResponse.json({success:true,message:'Flag cleared'+(expired?' and pass extended by 24 hours':'')+
        '. A guard must still compare the visitor with the registered photo at the gate before approving entry.'})
    }

    if(action==='approve'){
      const resolution=await resolveRegistration(db,pr)
      const hasPhoto=await photoAvailable(db,pr.visitor_photo_path)
      const reference=guardianVisit?await guardianReference(db,resolution?.guardianId||pr.guardian_id):{url:null}
      const blockers=entryBlockers(pr,resolution,hasPhoto,Boolean(reference.url))
      if(blockers.length){
        if(pr.status==='PRE_REGISTERED')await db.from('security_incidents').insert({
          pre_registration_id:pr.id,category:resolution&&!resolution.matched?'GUARDIAN_MISMATCH':'PHOTO_REVIEW',
          details:'Entry held: '+blockers[0].slice(0,300),created_by:staff.profileId
        })
        return NextResponse.json({error:'Entry is blocked: '+blockers.join(' '),blockers},{status:403})
      }
      // Persist the current registry match (the registry may have been corrected after the
      // visitor registered) so the database admission check evaluates today's facts.
      if(guardianVisit&&resolution){
        const synced=await db.from('pre_registrations').update({
          guardian_details_status:'MATCH',guardian_id:resolution.guardianId,student_id:resolution.studentId,
          ...(faceComparisonConfigured()?{}:{biometric_status:'NOT_REQUIRED'})
        }).eq('id',pr.id).eq('status','PRE_REGISTERED').select('id').maybeSingle()
        if(synced.error||!synced.data)return NextResponse.json({error:'Registration changed. Scan again.'},{status:409})
      }
      const result=await db.rpc('admit_pre_registration',{p_id:pr.id,p_staff_id:staff.profileId})
      if(result.error||!result.data?.length)return NextResponse.json({
        error:'Entry could not be approved: '+(result.error?.message||'the pass is no longer open')},{status:409})
      return NextResponse.json({success:true,status:'INSIDE',visitId:result.data[0].visit_id,visitorName:result.data[0].visitor_name})
    }

    if(action==='checkout'){
      if(pr.status!=='ADMITTED'){
        await db.from('security_incidents').insert({
          pre_registration_id:pr.id,category:'DUPLICATE_SCAN',
          details:'Exit attempted for a pass that is not actively checked in',created_by:staff.profileId
        })
        return NextResponse.json({error:'No active entry. Duplicate exit attempt blocked.'},{status:409})
      }
      const result=await db.rpc('checkout_pre_registration',{p_id:pr.id,p_staff_id:staff.profileId})
      if(result.error||!result.data?.length)return NextResponse.json({error:'Checkout could not be recorded'},{status:409})
      return NextResponse.json({success:true,status:'EXITED',visitorName:result.data[0].visitor_name})
    }

    if(action==='deny'){
      const reason=safeText(body.reason,3,500)
      if(!reason)return NextResponse.json({error:'A denial reason is required'},{status:400})
      const result=await db.from('pre_registrations')
        .update({status:'DENIED',denial_reason:reason,reviewed_by:staff.profileId,reviewed_at:new Date().toISOString()})
        .eq('id',pr.id).in('status',['PRE_REGISTERED','NEEDS_REVIEW']).select('id').maybeSingle()
      if(result.error||!result.data)return NextResponse.json({error:'Registration is already closed'},{status:409})
      await db.from('audit_logs').insert({user_id:staff.profileId,action:'GATE_ENTRY_DENIED',
        entity_type:'pre_registration',entity_id:pr.id,metadata:{reason}})
      return NextResponse.json({success:true,status:'DENIED'})
    }
    return NextResponse.json({error:'Unknown gate action'},{status:400})
  }catch{
    return NextResponse.json({error:'Gate action failed'},{status:500})
  }
}
