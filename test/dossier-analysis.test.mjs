import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLeadIntelligence } from '../server.mjs';
import { dossierEvidence, generateDossierAnalysis, refineDossierDraft } from '../agents/dossier-analysis.mjs';
const lead = { name:'Fixture Plumbing', industry:'Plumbing', city:'New York', website:'https://fixture.example' };
const sender = { senderName:'Fixture Analyst', senderService:'website improvement', persona:'seo_specialist' };

test('dossier evidence distinguishes missing data from explicit recorded scan findings', () => {
  const evidence = dossierEvidence(lead);
  assert.equal(evidence.websiteChecked, false);
  assert.ok(evidence.unknown.some(x=>/reviews not verified/.test(x)));
  assert.ok(evidence.unknown.some(x=>/Operating hours not verified/.test(x)));
  const brief = buildLeadIntelligence(lead,sender,'','',3);
  assert.ok(!brief.gaps.some(g=>/No star rating|Missing Operating Hours|Lack of Social Media Presence/.test(g)));
  assert.ok(!brief.pitchBody.includes('No map reviews displayed'));
  const scanned = dossierEvidence({...lead,crawledPages:[lead.website],signals:{hasBookingOrForm:false}});
  assert.equal(scanned.websiteChecked,true);
  assert.ok(scanned.observed.some(x=>x.label==='Booking or contact form'&&x.value.includes('Not detected')));
});

test('new short fallback draft is concise and never claims a full audit of an unscanned lead', () => {
  const brief=buildLeadIntelligence(lead,sender,'','',3,{format:'short'});
  assert.equal(brief.format,'short');
  assert.equal(brief.analysisState,'fallback');
  assert.ok(brief.pitchBody.split(/\s+/).length<150);
  assert.ok(!/completed a full|just reviewed/.test(brief.pitchBody));
  assert.equal(buildLeadIntelligence(lead,sender,'','',3).format,'audit');
});

test('routed dossier model creates a validated analysis and reports fallback explicitly', async () => {
  const baseline=buildLeadIntelligence(lead,sender,'','',3,{format:'short'});
  const response={overview:'Recorded lead',gaps:['Potential opportunity to review'],angle:'Verify first',pitchSubject:'Fixture draft',pitchBody:'A concise draft.',followUpMessage:'Checking in'};
  const model={provider:'fixture',model:'fake',generateJson:async ({system,prompt})=>{assert.match(system,/Unknown values do not prove absence/);const payload=JSON.parse(prompt);assert.ok(payload.evidence.unknown.length);assert.equal(payload.format,'short');return response;}};
  const result=await generateDossierAnalysis({baseline,model,lead,senderSettings:sender,format:'short'});
  assert.equal(result.aiSource,'routed-ai');assert.equal(result.analysisState,'generated');assert.equal(result.pitchBody,response.pitchBody);
  const failed=await generateDossierAnalysis({baseline,model:{generateJson:async()=>{throw Error('fixture provider error')}},lead,senderSettings:sender});
  assert.equal(failed.aiSource,'smart-engine');assert.equal(failed.analysisState,'fallback');assert.equal(failed.pitchBody,baseline.pitchBody);assert.match(failed.analysisNote,/rule-based draft/);
});

test('refine uses current user-edited text without regenerating analysis', async () => {
  const draft={subject:'Edited subject',body:'Edited email original'};
  const result=await refineDossierDraft({draft,instruction:'Make warmer',evidence:dossierEvidence(lead),model:{generateJson:async({prompt,system})=>{assert.match(system,/CURRENT edited email/);assert.equal(JSON.parse(prompt).draft.body,'Edited email original');return {pitchSubject:'Edited subject',pitchBody:'Warm revised body'};}}});
  assert.equal(result.pitchBody,'Warm revised body');assert.equal(draft.body,'Edited email original');
  await assert.rejects(refineDossierDraft({draft,instruction:'Make warmer',model:{generateJson:async()=>({})}}),/Incomplete refinement/);
  assert.equal(draft.body,'Edited email original');
});
