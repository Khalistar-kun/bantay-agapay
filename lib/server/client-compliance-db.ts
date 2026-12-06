import { createClient } from '@supabase/supabase-js'
import { NextRequest, NextResponse } from 'next/server'
import { verifyStaff } from '@/lib/auth/verifyStaff'
import { GuardianClaim, GuardianMatchReport, guardianMatchReport, reportPasses, requiresGuardianCheck } from '@/lib/client-compliance'

export function schoolDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) throw new Error('School data service is unavailable')
  return createClient(url, serviceKey, { auth: { autoRefreshToken:false, persistSession:false } })
}
export function denyCrossOrigin(req:NextRequest):NextResponse|null {
  const origin=req.headers.get('origin')
  return origin && origin !== req.nextUrl.origin
    ? NextResponse.json({ error:'Cross-origin request denied' },{status:403}) : null
}
export async function requireStaff(role:'ADMIN'|'SECURITY'='SECURITY') {
  const staff=await verifyStaff()
  if (!staff || (role==='ADMIN' && staff.role!=='ADMIN')) return null
  return staff
}
export const noStore={'Cache-Control':'no-store, private'}
export const qrTokenPattern=/^[a-f0-9]{32}$/i

/** Staff-only explanation of why a guardian claim did or did not match. Never return to the public. */
export type GuardianResolution={
  matched:boolean;guardianId:string|null;studentId:string|null
  report:GuardianMatchReport|null
  reason:'MATCH'|'NO_GUARDIAN_FOR_PHONE'|'BIRTHDATE_DIFFERS'|'GUARDIAN_NOT_VERIFIED'|'NO_ACTIVE_STUDENT_LINK'|'DETAILS_DIFFER'
}
type GuardianRow={id:string;full_name:string;contact_number:string;birth_date:string;address:string;active:boolean;verified_at:string|null}
type StudentRow={id:string;full_name:string;grade:string;section:string;active:boolean}

export async function resolveAuthorizedGuardian(
  db:ReturnType<typeof schoolDb>,
  claim: GuardianClaim,
):Promise<GuardianResolution> {
  // Look up by the SMS-verified number; birth date and the rest are compared in code so
  // staff can be told exactly which field differs instead of a bare "mismatch".
  const {data:guardians,error}=await db.from('authorized_guardians')
    .select('id,full_name,contact_number,birth_date,address,active,verified_at')
    .eq('contact_number',claim.contactNumber)
    .eq('active',true).limit(15)
  if(error)throw Error('Guardian registry unavailable')
  const rows=(guardians||[]) as GuardianRow[]
  if(!rows.length)return {matched:false,guardianId:null,studentId:null,report:null,reason:'NO_GUARDIAN_FOR_PHONE'}
  const sameBirth=rows.filter(g=>g.birth_date===claim.birthDate)
  if(!sameBirth.length)return {matched:false,guardianId:null,studentId:null,report:null,reason:'BIRTHDATE_DIFFERS'}
  const verified=sameBirth.filter(g=>g.verified_at)
  if(!verified.length)return {matched:false,guardianId:null,studentId:null,report:null,reason:'GUARDIAN_NOT_VERIFIED'}
  let best:{score:number;guardian:GuardianRow;student:StudentRow;report:GuardianMatchReport}|null=null
  for(const guardian of verified) {
    const {data:links,error:linkError}=await db.from('student_guardians')
      .select('student_id,active,students(id,full_name,grade,section,active)')
      .eq('guardian_id',guardian.id).eq('active',true)
    if(linkError)throw Error('Guardian relationships unavailable')
    for(const link of links||[]) {
      const student=link.students as unknown as StudentRow|null
      if(!student?.active)continue
      const report=guardianMatchReport(claim,guardian,student)
      if(reportPasses(report))
        return {matched:true,guardianId:guardian.id,studentId:student.id,report,reason:'MATCH'}
      const score=Object.values(report).filter(Boolean).length+(report.studentName?3:0)
      if(!best||score>best.score)best={score,guardian,student,report}
    }
  }
  if(!best)return {matched:false,guardianId:null,studentId:null,report:null,reason:'NO_ACTIVE_STUDENT_LINK'}
  return {matched:false,guardianId:null,studentId:null,report:best.report,reason:'DETAILS_DIFFER'}
}
export const RESOLUTION_MESSAGES:Record<GuardianResolution['reason'],string>={
  MATCH:'Guardian and student details match the school registry.',
  NO_GUARDIAN_FOR_PHONE:'No active registry guardian uses this mobile number. Enroll the guardian or correct the number in the registry.',
  BIRTHDATE_DIFFERS:'A guardian with this mobile number exists, but the birthday entered differs from the registry.',
  GUARDIAN_NOT_VERIFIED:'The guardian exists but has not been verified by the school.',
  NO_ACTIVE_STUDENT_LINK:'The guardian has no active link to an enrolled student. Link the student in the registry.',
  DETAILS_DIFFER:'The guardian was found, but some details differ from the registry (see field results).',
}
export function guardianClaimOf(pr:{
  full_name:string;contact_number:string;guardian_birth_date:string|null;guardian_address:string|null
  student_full_name:string|null;student_grade:string|null;student_section:string|null
}):GuardianClaim|null{
  if(!pr.guardian_birth_date||!pr.guardian_address||!pr.student_full_name||!pr.student_grade||!pr.student_section)return null
  return {fullName:pr.full_name,contactNumber:pr.contact_number,birthDate:pr.guardian_birth_date,
    address:pr.guardian_address,studentFullName:pr.student_full_name,
    studentGrade:pr.student_grade,studentSection:pr.student_section}
}
export async function resolveRegistration(
  db:ReturnType<typeof schoolDb>,
  pr:Parameters<typeof guardianClaimOf>[0]&{visitor_type:string;purpose:string}
):Promise<GuardianResolution|null>{
  if(!requiresGuardianCheck(pr.visitor_type,pr.purpose))return null
  const claim=guardianClaimOf(pr)
  if(!claim)return {matched:false,guardianId:null,studentId:null,report:null,reason:'DETAILS_DIFFER'}
  return resolveAuthorizedGuardian(db,claim)
}
export async function revalidateGuardianRegistration(
  db:ReturnType<typeof schoolDb>,
  pr:Parameters<typeof resolveRegistration>[1]
):Promise<boolean> {
  const result=await resolveRegistration(db,pr)
  return result===null||result.matched
}
export function safeText(input:unknown,min=2,max=200):string|null {
  if(typeof input!=='string')return null
  const value=input.trim().replace(/\s+/g,' ')
  return value.length>=min&&value.length<=max ? value : null
}
export function consentNotice(){
  return 'Your registration is pending security verification. The QR code is not entry approval.'
}
