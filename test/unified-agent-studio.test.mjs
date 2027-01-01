import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {sameResearchBusiness, activeBusinessResearch, previewFolderResearch} from '../server.mjs';

test('pipeline matches the same business across promotional and confirmed URL metadata',()=>{
  const lead={id:'lead-one',name:'Fixture Plumbing',city:'Ohio',website:'https://promo.fixture-plumbing.com/offer',mainWebsiteResolution:{status:'verified',toUrl:'https://fixture-plumbing.com/'}};
  const other={name:'Fixture Plumbing',city:'Ohio',website:'https://fixture-plumbing.com/'};
  assert.equal(sameResearchBusiness(lead,other),true);
  assert.equal(activeBusinessResearch(lead,[{status:'running',business:other}],'agent'),true);
  assert.equal(activeBusinessResearch(lead,[{stage:'evidence',business:other}],'scheduled'),true);
  assert.equal(activeBusinessResearch(lead,[{stage:'ready',business:other}],'scheduled'),false);
  assert.equal(activeBusinessResearch(lead,[{status:'complete',business:other}],'agent'),false);
});
test('scheduled folder preview excludes active agent investigations but preserves unrelated and existing jobs',()=>{
  const leads=[{id:'one',name:'Fixture Plumbing',city:'Ohio',website:'https://fixture-plumbing.com/',folder:'Test'},{id:'two',name:'Fixture Dental',city:'Ohio',website:'https://fixture-dental.com/',folder:'Test'}];
  const result=previewFolderResearch({leads,folderName:'Test',existingAgentRuns:[{status:'queued',business:{...leads[0]}}]});
  assert.equal(result.willQueueCount,1);
  assert.equal(result.breakdown.activeInvestigation,1);
  assert.equal(result.excluded[0].reason,'Already in an active Agent Studio investigation');
});
test('one visible agent workspace and legacy research route redirect',async()=>{
  const html=await readFile(new URL('../public/app.html',import.meta.url),'utf8');
  const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  assert.ok(!html.includes('href="#research"'));assert.ok(!html.includes('id="research"'));
  assert.ok(html.includes('href="#agents"'));assert.ok(app.includes("['scheduled', 'Scheduled research']"));
  assert.ok(app.includes("if(requested==='research'){selectedAgentTab='scheduled'"));
  assert.ok(app.includes("bulkFolderOpts, bulkFolders[0]?.name || ''"));
  assert.ok(app.includes("if(id==='scheduled'){renderResearchQueue(scheduledPanel);return;}"));
});
