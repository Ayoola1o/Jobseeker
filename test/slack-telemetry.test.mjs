import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createDefaultOpsState } from '../ops-guardrails.mjs';
import { collectSlackTelemetry,claimSlackTelemetry,acknowledgeSlackTelemetry,buildSlackTelemetryPayload,buildSlackErrorPayload,publicSlackConfig } from '../slack-alerts.mjs';
const env={SLACK_WEBHOOK_URL:'https://hooks.slack.com/services/FAKE/TEAM/SECRET',SLACK_ADMIN_LOGS_WEBHOOK_URL:'https://hooks.slack.com/services/FAKE/ADMIN/SECRET'};
const now=1700000000000;
const ts=(diff=0)=>new Date(now+diff).toISOString();
test('telemetry includes the four admin-feed severities with safe service, status and path only',()=>{
 const state=createDefaultOpsState();
 state.apiUsageLogs=[
  {time:ts(-100),service:'python_worker',severity:'info',endpoint:'/healthz',method:'GET',status:200,latencyMs:16},
  {time:ts(-200),service:'gemini',severity:'warning',endpoint:'/api/analyze/client@example.com?token=abcdef',method:'POST',status:429,latencyMs:4000,message:'Bearer secret'},
  {time:ts(-300),service:'python_worker',severity:'error',endpoint:'/v1/research',method:'POST',status:401,latencyMs:40},
  {time:ts(-400),service:'huggingface',severity:'fatal',endpoint:'/v1/embeddings',method:'POST',status:0,latencyMs:7000},
  {time:ts(-400000),severity:'info',status:200}
 ];
 state.errorEvents=[{lastSeenAt:ts(-500),source:'client',severity:'error',route:'/api/leads/PRIVATE-ID',status:400,message:'customer@example.com'}];
 const result=collectSlackTelemetry(state,now-300000,now);
 assert.deepEqual(result.counts,{info:1,warn:1,error:2,critical:1});
 const payload=buildSlackTelemetryPayload(result);
 assert.match(payload.text,/Live System Logs & Telemetry Feed/);
 assert.match(payload.text,/INFO 1 \| WARNING 1 \| ERROR 2 \| CRITICAL 1/);
 assert.match(payload.text,/python_worker · GET · \/healthz · HTTP 200/);
 assert.match(payload.text,/HTTP timeout/);
 assert.doesNotMatch(payload.text,/client@example|customer@example|PRIVATE-ID|abcdef|Bearer/);
 assert.match(buildSlackErrorPayload({severity:'critical',route:'/v1/research',status:0}).text,/Unreachable \/ timeout/);
});
test('scheduled telemetry respects switches, windows, failed attempts and successful acknowledgements',()=>{
 const s=createDefaultOpsState();
 s.apiUsageLogs=[{time:ts(-200),severity:'info',service:'python_worker',method:'GET',endpoint:'/healthz',status:200}];
 assert.equal(claimSlackTelemetry(s,now,env),null);
 s.opsConfig.slack.enabled=true;
 s.opsConfig.slack.telemetryEnabled=false;
 assert.equal(claimSlackTelemetry(s,now,env),null);
 s.opsConfig.slack.telemetryEnabled=true;
 assert.equal(claimSlackTelemetry(s,now,{...env,SLACK_ADMIN_LOGS_WEBHOOK_URL:env.SLACK_WEBHOOK_URL}),null);
 assert.equal(publicSlackConfig(s.opsConfig.slack,env).telemetryIntervalSec,300);
 const first=claimSlackTelemetry(s,now,env);
 assert.equal(first.counts.info,1);
 assert.equal(claimSlackTelemetry(s,now+1000,env),null);
 const retry=claimSlackTelemetry(s,now+300000,env);
 assert.equal(retry.counts.info,1); // failed send did not advance cursor
 acknowledgeSlackTelemetry(s,retry);
 s.apiUsageLogs.unshift({time:ts(300001),severity:'warn',status:429,service:'gemini'});
 const next=claimSlackTelemetry(s,now+600000,env);
 assert.equal(next.counts.info,0);assert.equal(next.counts.warn,1);
});
test('the live feed has admin routing navigation and scheduled Slack dispatch',async()=>{
 const [js,server]=await Promise.all(['public/admin.js','server.mjs'].map(x=>readFile(new URL('../'+x,import.meta.url),'utf8')));
 assert.match(js,/Route Live System Logs & Telemetry Feed to Slack/);
 assert.match(js,/Slack telemetry routing/);
 assert.match(server,/Promise\.allSettled\(\[flushSlackTelemetry\(\)\]\)/);
 assert.match(server,/dispatchSlackTelemetry\(buildSlackTelemetryPayload\(snapshot\)\)/);
});