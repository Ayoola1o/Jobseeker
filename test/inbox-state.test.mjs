import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inboxGroupKey, inboxThreadFlags, resolveInboxSelection, inboxDraftKey, getInboxDraft, updateInboxDraft, clearInboxDraft, inboxMessageLabel, inboxAuditScore, sameInboxContext } from '../public/inbox-state.mjs';
test('draft is recipient + account scoped and survives latest-message changes/rerenders', () => {
 const drafts = new Map(), key = inboxDraftKey('u','qa@example.test','recipient@example.test');
 const a = getInboxDraft(drafts,key);
 updateInboxDraft(a,'Manual reply');
 a.attachments.push({filename:'proof.pdf'});
 const b = getInboxDraft(drafts,key);
 assert.equal(b.text,'Manual reply'); assert.equal(b.attachments.length,1);
 b.sending=true; assert.equal(getInboxDraft(drafts,key).sending,true);
 assert.equal(getInboxDraft(drafts,inboxDraftKey('other','qa@example.test','recipient@example.test')).text,'');
 assert.equal(getInboxDraft(drafts,inboxDraftKey('u','qa@example.test','someoneelse@example.test')).text,'');
 b.requestId='old'; updateInboxDraft(b,'Edited'); assert.equal(b.requestId,null);
 updateInboxDraft(b,'Suggested',{usedCopilot:true}); assert.equal(b.usedCopilot,true);
 clearInboxDraft(b); assert.equal(b.text,''); assert.equal(b.attachments.length,0);
});
test('selection never returns a conversation hidden by filters and supports legacy thread key', () => {
 const a={key:'a',entries:[{conversation:{mailbox:'qa',id:'1'}}]}, b={key:'b',entries:[{conversation:{mailbox:'qa',id:'2'}}]};
 assert.equal(resolveInboxSelection([a,b],[b],'a',true),null);
 assert.equal(resolveInboxSelection([a,b],[],'a',true),null);
 assert.equal(resolveInboxSelection([a,b],[b],'qa:2'),b);
 assert.equal(resolveInboxSelection([a,b],[b],null,false),null);
 assert.equal(resolveInboxSelection([a,b],[b],null,true),b);
});
test('only classified human reply qualifies for reply count; bounce, automatic, review labeled separately', () => {
 const msgs=[{sent:true,kind:'sent'},{sent:false,kind:'automatic'},{sent:false,kind:'bounce'},{sent:false,kind:'review'}];
 assert.deepEqual(inboxThreadFlags(msgs),{hasReply:false,hasAutomatic:true,hasBounce:true,hasReview:true,sentCount:1});
 assert.equal(inboxThreadFlags([...msgs,{sent:false,kind:'reply'}]).hasReply,true);
 assert.equal(inboxMessageLabel(msgs[1]),'Automatic reply'); assert.equal(inboxMessageLabel(msgs[2]),'Delivery failure');
 assert.equal(inboxMessageLabel(msgs[3]),'Unverified sender');
});
test('audit only displays real valid recorded scores and rejects stale account/mailbox updates',()=>{
 assert.equal(inboxAuditScore({website:'https://example.test'}),null);
 assert.equal(inboxAuditScore({auditReport:{overallScore:0}}),0);
 assert.equal(inboxAuditScore({auditReport:{overallScore:'75'}}),75);
 assert.equal(inboxAuditScore({auditReport:{overallScore:NaN}}),null);
 assert.equal(sameInboxContext('u','one','u','one'),true); assert.equal(sameInboxContext('v','one','u','one'),false);
 assert.equal(sameInboxContext('u','two','u','one'),false);
 assert.equal(inboxGroupKey({to:'A@EXAMPLE.TEST'}),'a@example.test');
});
