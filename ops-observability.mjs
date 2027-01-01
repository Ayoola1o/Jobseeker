import { randomUUID } from 'node:crypto';
const outcomes = new Set(['queued','running','continuing','retry','completed','limited','failed','cancelled','interrupted']);
const modes = new Set(['background','stream','direct']);
const phases = new Set(['discover','enrich']);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const safeCount = value => Math.max(0, Math.min(1000000000, Math.floor(Number(value)||0)));
const quotaPart = (used, limit) => {
  const n=safeCount(used), cap=limit===null?null:safeCount(limit);
  return {used:n,limit:cap,percent:cap===null||cap===0?null:Math.min(100,Math.round(100*n/cap))};
};
export function recordDiscoveryOperation(state, {runId,userId,mode='background',outcome,phase='discover',stage=0,attempts=0,savedCount=0,quota,now=Date.now()}={}) {
  if(!uuid.test(runId||'')||!outcomes.has(outcome)||!modes.has(mode))return null;
  const rows=Array.isArray(state.discoveryOperations)?state.discoveryOperations:[];
  const row={id:randomUUID(),runId, userId:String(userId||'').slice(0,80),time:new Date(now).toISOString(),mode,outcome,
    phase:phases.has(phase)?phase:'discover',stage:safeCount(stage),attempts:safeCount(attempts),savedCount:safeCount(savedCount),
    severity:outcome==='failed'?'error':outcome==='retry'||outcome==='interrupted'?'warn':'info',
    ...(quota?{searchUsage:quotaPart(quota.searchesToday,quota.dailySearchLimit),resultUsage:quotaPart(quota.resultsToday,quota.dailyResultLimit)}:{})};
  rows.unshift(row);state.discoveryOperations=rows.slice(0,400);return row;
}
// Operation refs are random run identifiers; never export user IDs, contact details, search terms, or URLs.
export function discoveryNotificationLine(row) {
  if(!row||!uuid.test(row.runId||'')||!outcomes.has(row.outcome)) return '';
  const u=row.resultUsage;
  const quota=u&&Number.isFinite(u.used)?' | daily results '+safeCount(u.used)+'/'+(u.limit===null?'unlimited':safeCount(u.limit))+(Number.isFinite(u.percent)?' ('+safeCount(u.percent)+'%)':''):'';
  return (row.outcome==='failed'?'ERROR':row.outcome==='retry'||row.outcome==='interrupted'?'WARNING':'INFO')+
    ' | Discovery '+row.outcome+' | '+(phases.has(row.phase)?row.phase:'discover')+' stage '+safeCount(row.stage)+' | saved '+safeCount(row.savedCount)+quota+' | Ref '+row.runId;
}
// Capture only bounded route categories, never query strings, identifiers, body, or headers.
const requestAreas=new Set(['auth','account','admin','agents','agent','analyze','search','discovery','enrich','gmail','inbox','email','billing','paystack','webhooks','status','research','oauth','leads','workspace','copilot','client-errors','errors','campaigns','calls','support','feedback','inquiries','visitor']);
export function recordApplicationRequest(state,{url,method,status,latencyMs,now=Date.now()}={}) {
 let path;try{const u=new URL(url,'https://jobhunta.invalid');path=u.searchParams.get('__path')||u.pathname;}catch{return null;}
 if(!path.startsWith('/'))path='/'+path;
 if(!path.startsWith('/api/')||/^\/api\/(?:cron(?:\/|$)|admin\/(?:notifications|slack\/test|telegram\/test|status)(?:\/|$))/.test(path))return null;
 const raw=path.split('/')[2];const area=requestAreas.has(raw)?raw:'other';
 const verb=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(method)?method:'OTHER';
 const code=Number(status);if(!Number.isInteger(code)||code<100||code>=600)return null;
 const ms=Math.min(3600000,safeCount(latencyMs));
 const severity=code>=500?'critical':code===429||code===408||ms>=5000?'warn':code>=400?'error':'info';
 const row={id:randomUUID(),time:new Date(now).toISOString(),service:'app',source:'request',endpoint:'/api/'+area,method:verb,status:code,latencyMs:ms,severity};
 const logs=Array.isArray(state.apiUsageLogs)?state.apiUsageLogs:[];logs.unshift(row);state.apiUsageLogs=logs.slice(0,1500);return row;
}
export function newSupportInquiry(state,{userId,category,message,now=Date.now()}={}) {
 if(!userId||typeof message!=='string'||message.trim().length<10||message.length>2000)throw Object.assign(new Error('Enter a message between 10 and 2000 characters.'),{status:400});
 const rows=Array.isArray(state.supportInquiries)?state.supportInquiries:[];
 if(rows.some(r=>r.userId===userId&&now-Date.parse(r.time)<60000))throw Object.assign(new Error('Please wait a minute before submitting another inquiry.'),{status:429});
 if(rows.length>=500)throw Object.assign(new Error('Support inbox is full. Please try again later.'),{status:503});
 const row={id:randomUUID(),userId:String(userId).slice(0,80),category:['technical','billing','account','feedback','other'].includes(category)?category:'other',message:message.trim(),status:'open',time:new Date(now).toISOString()};
 rows.unshift(row);state.supportInquiries=rows;return row;
}
export function supportNotificationText(row) {
 if(!uuid.test(row?.id||''))return '';
 const category=['technical','billing','account','feedback','other'].includes(row.category)?row.category:'other';
 return 'Jobhunta | New support inquiry\nCategory: '+category+'\nReference: '+row.id+'\nOpen Admin > Events & Errors to review the message. No message content or user identity is shared here.';
}
const adminActions = new Set(['create_user','user_update','reset_quota','delete_user','record_transaction','verify_paystack','clear_pending_paystack','dismiss_pending_paystack','refresh_fx_rates','clear_upgrade_intents','billing_config','update_coadmins','publish_announcement','toggle_announcement','resolve_error','reopen_error','delete_error','resolve_all_errors','resolve_warning_errors','clear_resolved_errors','update_ops_config','trigger_restart','test_local_embeddings','self_heal_probe','test_slack_alert','telegram_test','telegram_verify','telegram_webhook_set','telegram_webhook_delete']);
const eventTypes = new Set(['signups','searches','results','emails','audits','aiBriefs','upgradeClicks','revenueUsd']);
export function collectAdditionalTelemetry(state,since,until) {
  const groups=new Map(), discovery=[];
  const inWindow=row=>Number.isFinite(Date.parse(row?.time))&&Date.parse(row.time)>since&&Date.parse(row.time)<=until;
  const count=(service,area,level='info')=>{const k=[service,area,level].join('|');const g=groups.get(k)||{service,area,level,method:'',http:'',count:0,maxLatency:0};g.count++;groups.set(k,g);};
  for(const r of state.auditLog||[])if(inWindow(r))count('admin',adminActions.has(r.action)?r.action:'other_admin_action');
  for(const r of state.recentEvents||[])if(inWindow(r))count('activity',eventTypes.has(r.type)?r.type:'other_activity');
  for(const r of state.supportInquiries||[])if(inWindow(r))count('support','new inquiry');
  for(const r of state.unusualUsageEvents||[])if(inWindow(r))count('security','rate-limit or unusual usage','warn');
  for(const r of state.discoveryOperations||[])if(inWindow(r)) {
    const line=discoveryNotificationLine(r);if(!line)continue;
    count('discovery',r.outcome,r.outcome==='failed'?'error':r.outcome==='retry'||r.outcome==='interrupted'?'warn':'info');
    discovery.push(line);
  }
  return {groups:[...groups.values()],discovery:discovery.slice(0,8),discoveryCount:discovery.length};
}
export function claimTelegramTelemetry(state,config,collect,now=Date.now()) {
 if(!config.enabled||!config.ready||config.telemetryEnabled!==true)return null;
 const meta=state.opsMeta||=( {} );
 const interval=( [60,300,900,1800,3600].includes(Number(config.telemetryIntervalSec))?Number(config.telemetryIntervalSec):300)*1000;
 if(Number.isFinite(meta.telegramTelemetryAttemptAt)&&now-meta.telegramTelemetryAttemptAt<interval)return null;
 const since=Number.isFinite(meta.telegramTelemetryAckAt)?Math.max(now-86400000,meta.telegramTelemetryAckAt):now-interval;
 const snapshot=collect(state,since,now);meta.telegramTelemetryAttemptAt=now;
 if(!Number.isFinite(meta.telegramTelemetryAckAt))meta.telegramTelemetryAckAt=since;
 if(!Object.values(snapshot.counts).some(Boolean)){meta.telegramTelemetryAckAt=now;return null;}
 return snapshot;
}
export function acknowledgeTelegramTelemetry(state,snapshot) {
 if(Number.isFinite(snapshot?.until))state.opsMeta.telegramTelemetryAckAt=Math.max(Number(state.opsMeta.telegramTelemetryAckAt)||0,snapshot.until);
}
