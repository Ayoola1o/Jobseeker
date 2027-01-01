import { generateLeadSolutionPack, filterAuditFindingsForPersona } from './audit.mjs';

const socialFields = ['facebook','instagram','twitter','linkedin','youtube','tiktok'];
const siteFields = ['siteTitle','metaDescription','aboutSummary','logoUrl','ogImage','contactPage','contactFormSource','robotsTxtUrl','sitemapXmlUrl','platform','techStack','siteImages','keyLinks','schemaTypes','ctaButtons','blockingScriptUrls','serverMeta','crawledPages','robotsTxtOk','sitemapXmlOk','brokenLinks','brokenAssets','externalLinksBroken','unreachableLinks','shopifyMeta','shopifyProducts','headings','signals','detectedPlatforms','platformsByCategory','ecommercePlatform','emailMarketingCrm','newsletterPlatform','landingPagePlatform','pageTypes','forms','verificationStatus','canonicalUrl','mainWebpage','rootDomain','pageRelation','websiteHierarchy','isEcommerceSite'];
export function logDossierEvent(lead, type, title, detail='', now=new Date().toISOString()) {
  const list=Array.isArray(lead.dossierEvents)?lead.dossierEvents:[];
  lead.dossierEvents=[...list,{id:globalThis.crypto?.randomUUID?.() || type+'-'+now, type,title,detail,createdAt:now}].slice(-150);
}
export function applyDossierReview(lead, found) {
  if (!found?.auditReport || !found.website || found.websiteScanStatus==='unavailable') throw new Error('No confirmed website review was returned.');
  const prior=lead.website || '';
  // Website-derived values are a snapshot of this successful review, not a union of old campaign data.
  for (const key of siteFields) {
    if (found[key] !== undefined) lead[key]=found[key];
    else if (key in lead) delete lead[key];
  }
  lead.website=found.website;
  lead.discoveredUrl=lead.discoveredUrl || found.discoveredUrl || prior || found.website;
  if(found.channelResolution) lead.channelMeta={...(lead.channelMeta||{}),...found.channelResolution};
  lead.mainWebsiteResolved=true;
  lead.mainWebsiteResolution={status:'verified',fromUrl:lead.discoveredUrl,toUrl:found.website,source:'website_review'};
  if(lead.channelMeta)lead.channelMeta={...lead.channelMeta,hasStandaloneSite:true,resolvedStandaloneWebsite:found.website};
  const oldEmail=lead.email;
  // Never change a user-entered/communicated recipient without their approval.
  if (!oldEmail && found.email) lead.email=found.email;
  if (!lead.phone && found.phone) { lead.phone=found.phone; if(found.phoneSource)lead.phoneSource=found.phoneSource; }
  lead.emails=[...new Set([lead.email,...(found.emails||[])].filter(Boolean))];
  lead.emailSources={...(oldEmail && lead.emailSources?.[oldEmail] ? {[oldEmail]:lead.emailSources[oldEmail]} : {}),...(found.emailSources||{})};
  lead.emailVerification={...(lead.emailVerification||{}),...(found.emailVerification||{})};
  if(found.emailVerificationCheckedAt)lead.emailVerificationCheckedAt=found.emailVerificationCheckedAt;
  const check=lead.emailVerification?.[String(lead.email||'').toLowerCase()];
  if(lead.email && !['verified_active','bounced'].includes(lead.emailStatus) && (check||lead.email===found.email)){
    lead.mxValid=Boolean(check?check.mxValid:found.mxValid);lead.mxHost=(check?check.mxHost:found.mxHost)||'';lead.emailStatus=(check?check.status:found.emailStatus)||'unverified';
  }
  for(const k of socialFields) lead[k]=found[k]||'';
  lead.auditReport=found.auditReport;
  lead.scanned=true; delete lead.websiteScanError;
  if(found.brandName) lead.websiteBrandName=found.brandName;
  if(found.registeredLocation) lead.registeredLocation=found.registeredLocation;
  const at=found.auditReport.auditedAt || found.serverMeta?.auditedAt || new Date().toISOString();
  logDossierEvent(lead,'audit_completed','Website review completed',found.website+' · '+(found.auditReport.totalDiscoveredFindings ?? found.auditReport.findings?.length ?? 0)+' findings',at);
  if(prior && prior!==found.website)logDossierEvent(lead,'website_resolved','Official website updated',prior+' → '+found.website,at);
}
export function evidenceSolutionSignature(lead) {
  return JSON.stringify([lead.website||'',lead.auditReport?.auditedAt||lead.serverMeta?.auditedAt||'',(lead.auditReport?.findings||[]).map(f=>[f.title,f.recommendation,f.category]),lead.userSpottedIssues||'']);
}
export function buildEvidenceSolutionPack(lead, settings, tier, previous) {
  const base=generateLeadSolutionPack(lead,settings,tier);
  const findings=filterAuditFindingsForPersona(lead.auditReport?.findings||[],settings,tier).primary;
  const rows=[];
  for(const f of findings) {
    if(!f?.title||!f?.recommendation)continue;
    const phase=f.category==='bugs'||f.category==='security'?'Phase 1':f.category==='seo'||f.category==='performance'?'Phase 2':'Phase 3';
    rows.push({problem:f.title,solution:f.recommendation,expectedOutcome:f.businessImpact||'Validate the impact after implementation.',phase});
  }
  for(const text of String(lead.userSpottedIssues||'').split(/[\r\n;]+/).map(t=>t.trim()).filter(Boolean))rows.push({problem:'User observation: '+text,solution:'Reproduce and verify the observation before making changes.',expectedOutcome:'Confirm and address the issue if reproducible.',phase:'Phase 1'});
  const matrix=rows.filter((r,i)=>rows.findIndex(x=>x.problem===r.problem)===i);
  const done=new Set((previous?.phases||[]).flatMap(p=>p.tasks||[]).filter(t=>t.done).map(t=>t.text));
  const phases=['Phase 1','Phase 2','Phase 3'].map((phase,i)=>{
    const relevant=matrix.filter(row=>row.phase===phase);
    return {id:'phase_'+(i+1),badge:phase,title:['Priority fixes','Visibility & performance','Additional improvements'][i],goal:'Address recorded findings for this phase.',deliverables:'Verify each implemented fix against the original finding.',tasks:relevant.map((r,j)=>({id:'p'+i+'_'+j,text:r.solution,done:done.has(r.solution)}))};
  }).filter(p=>p.tasks.length);
  if(matrix.length) phases.push({id:'phase_4',badge:'Validation',title:'Retest and handover',goal:'Confirm actual improvements, not promised gains.',deliverables:'Before/after evidence and verification notes.',tasks:[{id:'validation',text:'Rerun the website review and verify each completed finding.',done:done.has('Rerun the website review and verify each completed finding.')}]});
  const replyProposalBody=matrix.length?'Hi '+(lead.name||'there')+' team,\n\nBased on the recorded observations, here are the improvements I suggest for review:\n\n'+matrix.map(r=>r.problem+'\nSuggested action: '+r.solution).join('\n\n')+'\n\nWe can confirm these priorities together before any work starts.':'';
  return {...base,evidenceSignature:evidenceSolutionSignature(lead),matrix,phases,replyProposalSubject:matrix.length?'Website improvement plan for '+lead.name:'',replyProposalBody};
}
