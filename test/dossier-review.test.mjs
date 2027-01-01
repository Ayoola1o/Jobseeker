import test from 'node:test';
import assert from 'node:assert/strict';
import { credibleBusinessHomepage, rankMainWebsiteCandidates } from '../public/discovery.mjs';
import { applyDossierReview, buildEvidenceSolutionPack, evidenceSolutionSignature } from '../public/dossier-review.mjs';
import { buildLeadTimeline } from '../public/timeline.mjs';

test('website resolution refuses unrelated vendor links and shared-platform root; accepts same-business site',()=>{
  assert.equal(credibleBusinessHomepage({sourceUrl:'https://promo.acmeplumbing.com/offer',destinationUrl:'https://acmeplumbing.com/'}),true);
  assert.equal(credibleBusinessHomepage({sourceUrl:'https://linktr.ee/acmeplumbing',destinationUrl:'https://example.com/',businessName:'Acme Plumbing',title:'Unrelated vendor',reasons:['website_cta_label']}),false);
  assert.equal(credibleBusinessHomepage({sourceUrl:'https://linktr.ee/acmeplumbing',destinationUrl:'https://acmeplumbing.com/',businessName:'Acme Plumbing',title:'Acme Plumbing | Home',reasons:['website_cta_label']}),true);
  assert.equal(credibleBusinessHomepage({sourceUrl:'https://acmeplumbing.com/promo',destinationUrl:'https://acmeplumbing.com/promo?utm_source=test'}),false);
  assert.equal(credibleBusinessHomepage({sourceUrl:'https://linktr.ee/acmeplumbing',destinationUrl:'https://acmeplumbing.com/',businessName:'Acme Plumbing',title:'Acme Plumbing',reasons:['outbound_link']}),false);
});
test('confirmed review refreshes site evidence, retains existing recipient, records chronological events',()=>{
  const lead={id:'a',name:'Acme Plumbing',website:'https://promo.acmeplumbing.com/offer',email:'manual@acmeplumbing.com',emailStatus:'verified_active',techStack:['Old funnel'],siteImages:[{url:'https://old.example/img'}],savedAt:1700000000000};
  applyDossierReview(lead,{website:'https://acmeplumbing.com/',brandName:'Acme Plumbing',email:'info@acmeplumbing.com',emails:['info@acmeplumbing.com'],techStack:['WordPress'],crawledPages:['https://acmeplumbing.com/'],auditReport:{auditedAt:'2027-01-01T00:00:00Z',findings:[{title:'Broken link'}]}});
  assert.equal(lead.website,'https://acmeplumbing.com/');
  assert.equal(lead.discoveredUrl,'https://promo.acmeplumbing.com/offer');
  assert.equal(lead.email,'manual@acmeplumbing.com');
  assert.equal(lead.emailStatus,'verified_active');
  assert.deepEqual(lead.techStack,['WordPress']);
  assert.equal(lead.siteImages,undefined);
  assert.ok(buildLeadTimeline(lead).some(e=>e.type==='audit_completed'));
  assert.ok(buildLeadTimeline(lead).some(e=>e.type==='website_resolved'));
  assert.throws(()=>applyDossierReview(lead,{website:'https://bad.example/',websiteScanStatus:'unavailable'}));
  assert.equal(lead.website,'https://acmeplumbing.com/');
});
test('solution plans are based on findings and verified observations, never generic tasks',()=>{
  const settings={persona:'web_dev'};
  const lead={name:'Acme',website:'https://acmeplumbing.com/'};
  assert.deepEqual(buildEvidenceSolutionPack(lead,settings,5).matrix,[]);
  const reviewed={...lead,auditReport:{auditedAt:'2027-01-01',findings:[{title:'Broken navigation link',category:'bugs',module:'web_tech',severity:'warning',recommendation:'Repair the broken link',businessImpact:'Visitors can navigate'}]}};
  const pack=buildEvidenceSolutionPack(reviewed,settings,5);
  assert.equal(pack.matrix.length,1);
  assert.equal(pack.matrix[0].problem,'Broken navigation link');
  assert.ok(pack.phases.flatMap(p=>p.tasks).some(t=>t.text==='Repair the broken link'));
  assert.notEqual(evidenceSolutionSignature(lead),evidenceSolutionSignature(reviewed));
});

test('website review follows an expired campaign to a reachable official root and does not audit an unrelated link',async()=>{
  const {fetchWebsiteEmails}=await import('../server.mjs');
  const lookupFn=async()=>[{address:'93.184.216.34',family:4}];
  const req=async input=>{
    const u=new URL(input);
    if(u.hostname==='promo.acmeplumbing.com')return new Response('Expired',{status:404});
    if(u.hostname==='acmeplumbing.com'&&u.pathname==='/')return new Response('<html><head><title>Acme Plumbing</title></head><body><h1>Acme Plumbing</h1><a href="/contact">Contact</a></body></html>',{status:200,headers:{'content-type':'text/html'}});
    if(u.hostname==='linktr.ee')return new Response('<html><head><title>Acme Plumbing</title></head><body><a href="https://unrelatedvendor.com/">Website</a></body></html>',{status:200,headers:{'content-type':'text/html'}});
    if(u.hostname==='unrelatedvendor.com')return new Response('<html><head><title>Unrelated Vendor</title></head><body>Different business</body></html>',{status:200,headers:{'content-type':'text/html'}});
    return new Response('Fixture',{status:404});
  };
  const opts={businessName:'Acme Plumbing',requireConfirmedWebsite:true,lookupFn,fetchFn:req,verifyMxFn:async()=>({mxValid:false})};
  const found=await fetchWebsiteEmails('https://promo.acmeplumbing.com/offer',opts);
  assert.equal(new URL(found.website).hostname,'acmeplumbing.com');
  assert.equal(found.auditReport.url,found.website);
  assert.equal(found.discoveredUrl,'https://promo.acmeplumbing.com/offer');
  assert.ok(found.auditReport);
  await assert.rejects(fetchWebsiteEmails('https://linktr.ee/acmeplumbing',opts),/official business homepage/);
});

test('verified discovery homepage takes precedence over an original campaign; suggestions do not',async()=>{
  const {selectAuditWebsite,confirmedAuditWebsite}=await import('../public/discovery.mjs');
  const old='https://linktr.ee/acme-plumbing',root='https://acmeplumbing.com/';
  const lead={website:old,discoveredUrl:old,mainWebsiteResolution:{status:'verified',fromUrl:old,toUrl:root}};
  assert.equal(confirmedAuditWebsite(lead),root);
  assert.equal(selectAuditWebsite(lead,old),root);
  assert.equal(selectAuditWebsite(lead,'https://other-confirmed.example/'),'https://other-confirmed.example/');
  assert.equal(selectAuditWebsite({...lead,mainWebsiteResolution:{status:'suggested',toUrl:root}}),old);
  assert.equal(selectAuditWebsite({website:'https://acmeplumbing.com/offer',mainWebpage:root,parentHomepageInspected:true}),root);
  assert.equal(selectAuditWebsite({website:'https://acmeplumbing.com/offer',mainWebpage:root,rootWebsiteCombed:true}),'https://acmeplumbing.com/offer');
});
test('MX verification distinguishes valid, null, absent and uncertain records',async()=>{
  const {verifyEmailDomainMx}=await import('../server.mjs');
  const address='contact@acmeplumbing.com';
  assert.equal((await verifyEmailDomainMx(address,{resolveMxFn:async()=>[{priority:10,exchange:'mail.acmeplumbing.com'}]})).status,'mx_valid');
  const noMail=await verifyEmailDomainMx(address,{resolveMxFn:async()=>[{priority:0,exchange:'.'}]});
  assert.equal(noMail.mxValid,false);assert.equal(noMail.status,'null_mx');
  assert.equal((await verifyEmailDomainMx(address,{resolveMxFn:async()=>[]})).status,'no_mx');
  assert.equal((await verifyEmailDomainMx(address,{resolveMxFn:async()=>{throw Object.assign(Error('temporary'),{code:'ETIMEOUT'});}})).status,'unknown');
});
test('source-backed contacts prefer contact and about page emails and reject random/no-reply/null-MX addresses',async()=>{
  const {verifyDiscoveredBusinessEmails,combRootWebsiteDetails}=await import('../server.mjs');
  const root='https://acmeplumbing.com/';
  const visited=[];
  const crawled=await combRootWebsiteDetails(root,{existingRootHtml:'<html><footer><a href="mailto:info@acmeplumbing.com">Contact</a><a href="/contact-us">Contact Us</a><a href="/about">About</a></footer></html>',maxContactPages:2,fetchPageFn:async url=>{visited.push(url);return {url,html:url.endsWith('/about')?'<p>owner@acmeplumbing.com</p>':'<a href="mailto:contact@acmeplumbing.com">Contact</a>'};}});
  assert.ok(visited.some(u=>u.endsWith('/contact-us')));assert.ok(visited.some(u=>u.endsWith('/about')));
  assert.ok(crawled.emails.includes('contact@acmeplumbing.com'));assert.ok(crawled.emails.includes('owner@acmeplumbing.com'));
  const results=await verifyDiscoveredBusinessEmails([...crawled.emails,'random@unrelatedvendor.com','noreply@acmeplumbing.com','dead@acmeplumbing.com'],{...crawled.emailSources,'random@unrelatedvendor.com':root,'noreply@acmeplumbing.com':root+'contact-us','dead@acmeplumbing.com':root+'contact-us'},root,async email=>({mxValid:!email.startsWith('dead'),status:email.startsWith('dead')?'null_mx':'mx_valid',mxHost:'mail.acmeplumbing.com'}));
  assert.ok(['contact@acmeplumbing.com','owner@acmeplumbing.com'].includes(results.email));assert.equal(results.mxValid,true);
  assert.equal(results.emailVerification[results.email].mailboxVerified,false);
  assert.ok(!results.emails.includes('random@unrelatedvendor.com'));assert.ok(!results.emails.includes('noreply@acmeplumbing.com'));assert.ok(!results.emails.includes('dead@acmeplumbing.com'));
});

test('a later successfully reviewed website replaces stale resolution metadata',async()=>{const {selectAuditWebsite}=await import('../public/discovery.mjs');const lead={website:'https://old.example/',mainWebsiteResolution:{status:'verified',toUrl:'https://old.example/'}};applyDossierReview(lead,{website:'https://new.example/',auditReport:{findings:[]}});assert.equal(selectAuditWebsite(lead),'https://new.example/');});
