/** Shared input parsing and matching policy. This is a fail-closed data match, not face recognition. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const PHONE = /^09\d{9}$/
export const PURPOSES = ['Child Emergency','Visit Student','Teacher Appointment','School Business','Delivery','Other'] as const
/** School-approved visitor classifications (beta feedback #5). Legacy rows keep their stored values. */
export const VISITOR_TYPES = ['Parent','Guardian','Guest','Alumni'] as const
export const GUARDIAN_VISITOR_TYPES = ['Parent','Guardian'] as const

export function normalizedWords(input: string): string {
  return input.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-PH')
}
export function normalizedAddress(input: string): string {
  return normalizedWords(input).replace(/[.,#]/g,'').replace(/\s+/g,' ')
}
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year,month,day] = value.split('-').map(Number)
  const d = new Date(Date.UTC(year,month-1,day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month-1 && d.getUTCDate() === day &&
    d.getTime() <= Date.now() && year >= 1900
}
export function ageOn(birthday: string, reference=new Date()): number | null {
  if (!validDate(birthday)) return null
  const [y,m,d]=birthday.split('-').map(Number)
  const age=reference.getUTCFullYear()-y-
    (reference.getUTCMonth()+1 < m || (reference.getUTCMonth()+1===m && reference.getUTCDate()<d)?1:0)
  return age >= 0 && age <= 130 ? age : null
}
export type GuardianClaim = {
  fullName:string; contactNumber:string; birthDate:string; address:string;
  studentFullName:string; studentGrade:string; studentSection:string
}
/*
 * Guardian matching policy (beta feedback #7).
 *
 * Previously all seven free-text fields had to be identical after only case/space
 * normalization, so "Grade 7" vs "7", "Ma. Santos" vs "Maria Santos", a missing
 * middle initial or a differently typed address produced a false MISMATCH.
 *
 * Identity is now anchored on the strong signals: the SMS-verified mobile number,
 * the exact birth date, and an active school-recorded guardian→student link.
 * Names are compared on given name + surname (middle names/initials, suffixes,
 * accents and punctuation ignored). Grade is compared numerically. Section and
 * address are reported to staff but do not block, because they are the fields
 * most often recorded differently (and sections change every school year).
 */
const NAME_SUFFIXES=new Set(['jr','sr','ii','iii','iv','v'])
const SURNAME_PARTICLES=new Set(['de','dela','del','delos','della','la','los','las','san','santa','sta','van','von','di'])
const GIVEN_ALIASES:Record<string,string>={ma:'maria',fco:'francisco'}
function nameTokens(input:string):string[]{
  return input.normalize('NFKD').replace(/[̀-ͯ]/g,'').toLocaleLowerCase('en-PH')
    .replace(/[^a-z\s-]/g,' ').replace(/-/g,' ').split(/\s+/).filter(Boolean)
    .filter(t=>!NAME_SUFFIXES.has(t))
}
/** Surname keeps leading particles joined ("dela cruz" === "delacruz"). */
function surnameKey(tokens:string[]):string{
  if(!tokens.length)return ''
  let start=tokens.length-1
  while(start>1&&SURNAME_PARTICLES.has(tokens[start-1]))start--
  return tokens.slice(start).join('')
}
export function personNamesMatch(a:string,b:string):boolean{
  const x=nameTokens(a),y=nameTokens(b)
  if(x.length<2||y.length<2)return x.join('')===y.join('')&&x.length>0
  const given=(t:string)=>GIVEN_ALIASES[t]||t
  if(given(x[0])!==given(y[0]))return false
  const sx=surnameKey(x),sy=surnameKey(y)
  // Accept either form of a compound surname when one side omitted the particle.
  return sx===sy||sx.endsWith(sy)&&sy.length>=3||sy.endsWith(sx)&&sx.length>=3
}
const ROMAN:Record<string,string>={i:'1',ii:'2',iii:'3',iv:'4',v:'5',vi:'6',vii:'7',viii:'8',ix:'9',x:'10',xi:'11',xii:'12'}
export function normalizedGrade(input:string):string{
  let v=input.normalize('NFKC').toLocaleLowerCase('en-PH').replace(/[.\-_]/g,' ')
    .replace(/\b(grade|gr|g|year|yr|level|baitang)\b/g,' ').replace(/\s+/g,'').trim()
  if(ROMAN[v])v=ROMAN[v]
  if(/^(k|kinder|kindergarten)$/.test(v))return 'k'
  return v.replace(/^0+(?=\d)/,'')
}
export function normalizedSection(input:string):string{
  return input.normalize('NFKD').replace(/[̀-ͯ]/g,'').toLocaleLowerCase('en-PH')
    .replace(/\b(section|sec|sect)\b/g,' ').replace(/[^a-z0-9]/g,'')
}
export type GuardianMatchReport={
  contactNumber:boolean; birthDate:boolean; guardianName:boolean
  studentName:boolean; grade:boolean; section:boolean; address:boolean
}
/** Fields that must agree; section and address are advisory only. */
export const BLOCKING_FIELDS:(keyof GuardianMatchReport)[]=['contactNumber','birthDate','guardianName','studentName','grade']
export const FIELD_LABELS:Record<keyof GuardianMatchReport,string>={
  contactNumber:'Guardian mobile number',birthDate:'Guardian birthday',guardianName:'Guardian name',
  studentName:'Student name',grade:'Student grade',section:'Student section',address:'Guardian address'
}
export function guardianMatchReport(claim:GuardianClaim, record:{
  full_name:string;contact_number:string;birth_date:string;address:string;
}, student:{full_name:string;grade:string;section:string}):GuardianMatchReport {
  return {
    contactNumber:claim.contactNumber===record.contact_number,
    birthDate:claim.birthDate===record.birth_date,
    guardianName:personNamesMatch(claim.fullName,record.full_name),
    studentName:personNamesMatch(claim.studentFullName,student.full_name),
    grade:normalizedGrade(claim.studentGrade)===normalizedGrade(student.grade),
    section:normalizedSection(claim.studentSection)===normalizedSection(student.section),
    address:normalizedAddress(claim.address)===normalizedAddress(record.address),
  }
}
export function reportPasses(report:GuardianMatchReport):boolean{
  return BLOCKING_FIELDS.every(f=>report[f])
}
export function guardianDetailsMatch(claim:GuardianClaim, record:{
  full_name:string;contact_number:string;birth_date:string;address:string;
}, student:{full_name:string;grade:string;section:string}):boolean {
  return reportPasses(guardianMatchReport(claim,record,student))
}
export function requiresGuardianCheck(_visitorType:string,purpose:string):boolean {
  // All child-related access requires a school-verified guardian relationship.
  // Visitors cannot escape student verification by selecting "Guest" instead of "Parent".
  return purpose==='Child Emergency' || purpose==='Visit Student'
}
export function parsePhoto(input:unknown):Buffer|null {
  if(typeof input!=='string'||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(input))return null
  const raw=input.slice('data:image/jpeg;base64,'.length)
  if(raw.length>700000)return null
  const bytes=Buffer.from(raw,'base64')
  if(bytes.length<100||bytes.length>512000||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255)return null
  return bytes
}
