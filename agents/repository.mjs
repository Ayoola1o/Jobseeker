export function createAgentRepository({ userId, rows, claimTask }) {
  if (!userId || typeof rows !== 'function') throw new TypeError('A user-scoped row adapter is required.');
  const owner = { user_id: `eq.${userId}` };
  return {
    userId,
    async createRun(run) {
      const [created] = await rows('agent_runs', {}, 'POST', run);
      return created || run;
    },
    async createRuns(runs) {
      if (!Array.isArray(runs) || !runs.length) return [];
      return rows('agent_runs', {}, 'POST', runs, 'return=representation');
    },
    async getRun(runId) {
      const [run] = await rows('agent_runs', { ...owner, id: `eq.${runId}`, limit: '1' });
      return run || null;
    },
    async listRuns(limit = 50) {
      return rows('agent_runs', { ...owner, order: 'created_at.desc', limit: String(Math.max(1, Math.min(500, limit))) });
    },
    async updateRun(runId, patch) {
      const [updated] = await rows('agent_runs', { ...owner, id: `eq.${runId}` }, 'PATCH', patch);
      return updated || { id: runId, ...patch };
    },
    async updateRunIfStatus(runId, statuses, patch) {
      const allowed = [...new Set((Array.isArray(statuses) ? statuses : [statuses]).map(String).filter(Boolean))];
      const [updated] = await rows('agent_runs', {
        ...owner, id: `eq.${runId}`, status: `in.(${allowed.join(',')})`
      }, 'PATCH', patch);
      return updated || null;
    },
    async createTasks(tasks) {
      return rows('agent_tasks', {}, 'POST', tasks, 'return=representation');
    },
    async listTasks(runId) {
      return rows('agent_tasks', { ...owner, run_id: `eq.${runId}`, order: 'sequence.asc' });
    },
    async updateTask(taskId, patch) {
      const [updated] = await rows('agent_tasks', { ...owner, id: `eq.${taskId}` }, 'PATCH', patch);
      return updated || null;
    },
    async updateTaskIfStatus(taskId, statuses, patch) {
      const allowed = [...new Set((Array.isArray(statuses) ? statuses : [statuses]).map(String).filter(Boolean))];
      const [updated] = await rows('agent_tasks', {
        ...owner, id: `eq.${taskId}`, status: `in.(${allowed.join(',')})`
      }, 'PATCH', patch);
      return updated || null;
    },
    async updateClaimedTask(taskId, leaseUntil, patch) {
      const [updated] = await rows('agent_tasks', {
        ...owner, id: `eq.${taskId}`, status: 'eq.running', lease_until: `eq.${leaseUntil}`
      }, 'PATCH', patch);
      return updated || null;
    },
    async claimTask(taskId, lease) {
      return claimTask(taskId, userId, lease);
    },
    async appendMessage(runId, message) {
      const [created] = await rows('agent_messages', {}, 'POST', { ...message, run_id: runId, user_id: userId });
      return created || null;
    },
    async listMessages(runId, limit = 200) {
      return rows('agent_messages', { ...owner, run_id: `eq.${runId}`, order: 'created_at.asc', limit: String(limit) });
    },
    async appendActivity(runId, activity) {
      const { type, ...fields } = activity;
      const [created] = await rows('agent_activity', {}, 'POST', {
        ...fields,
        run_id: runId,
        user_id: userId,
        event_type: type || 'note',
        details: activity.details || {}
      });
      return created || null;
    },
    async appendActivities(activities) {
      if (!Array.isArray(activities) || !activities.length) return [];
      return rows('agent_activity', {}, 'POST', activities.map(activity => {
        const { type, ...fields } = activity;
        return {
          ...fields,
          run_id: activity.run_id,
          user_id: userId,
          event_type: type || 'note',
          details: activity.details || {}
        };
      }), 'return=minimal');
    },
    async listActivity(runId, limit = 200) {
      return rows('agent_activity', { ...owner, run_id: `eq.${runId}`, order: 'created_at.asc', limit: String(limit) });
    },
    async saveEvidence(runId, businessKey, evidence) {
      if (!Array.isArray(evidence)) return [];
      const rowsToInsert = evidence.slice(0, 100).map(item => ({
        user_id: userId,
        run_id: runId,
        business_key: businessKey,
        source_url: String(item.url || '').slice(0, 2000),
        source_type: String(item.kind || 'web').slice(0, 40),
        title: String(item.title || '').slice(0, 240),
        excerpt: String(item.content || item.excerpt || '').slice(0, 5000),
        metadata: { pass: item.pass || null }
      }));
      if (rowsToInsert.length) await rows('business_evidence', {}, 'POST', rowsToInsert, 'return=minimal');
      return rowsToInsert;
    },
    async saveAudit(runId, businessKey, audit) {
      const [saved] = await rows('business_audits', { on_conflict: 'run_id' }, 'POST', {
        run_id: runId, user_id: userId, business_key: businessKey, audit, updated_at: new Date().toISOString()
      }, 'resolution=merge-duplicates,return=representation');
      return saved || audit;
    },
    async saveDossier(runId, businessKey, dossier) {
      const [saved] = await rows('business_dossiers', { on_conflict: 'run_id' }, 'POST', {
        run_id: runId, user_id: userId, business_key: businessKey, dossier, updated_at: new Date().toISOString()
      }, 'resolution=merge-duplicates,return=representation');
      return saved || dossier;
    },
    async saveOpportunities(runId, businessKey, opportunities) {
      const rowsToInsert = (Array.isArray(opportunities) ? opportunities : []).slice(0, 30)
        .map(opportunity => ({ user_id: userId, run_id: runId, business_key: businessKey, opportunity }));
      if (rowsToInsert.length) await rows('commercial_opportunities', {}, 'POST', rowsToInsert, 'return=minimal');
      return rowsToInsert;
    },
    async saveDraft(runId, businessKey, draft) {
      if (!draft) return null;
      const [saved] = await rows('outreach_drafts', { on_conflict: 'id' }, 'POST', {
        id: draft.id || runId,
        user_id: userId,
        run_id: runId,
        business_key: businessKey,
        recipient: draft.to || '',
        subject: draft.subject || '',
        body: draft.body || '',
        source_refs: draft.claims || [],
        status: 'draft',
        updated_at: new Date().toISOString()
      }, 'resolution=merge-duplicates,return=representation');
      return saved || draft;
    },
    async listMemory(businessKey, limit = 20) {
      return rows('agent_memory', {
        ...owner, business_key: `eq.${businessKey}`, order: 'updated_at.desc', limit: String(Math.max(1, Math.min(50, limit)))
      });
    },
    async saveMemory(businessKey, sourceRunId, memoryType, content) {
      const [existing] = await rows('agent_memory', {
        ...owner, business_key: `eq.${businessKey}`, source_run_id: `eq.${sourceRunId}`, memory_type: `eq.${memoryType}`, limit: '1'
      });
      if (existing) {
        const [updated] = await rows('agent_memory', { ...owner, id: `eq.${existing.id}` }, 'PATCH', { content, updated_at: new Date().toISOString() });
        return updated || existing;
      }
      const [created] = await rows('agent_memory', {}, 'POST', {
        user_id: userId, business_key: businessKey, source_run_id: sourceRunId, memory_type: memoryType, content,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString()
      });
      return created || null;
    }
  };
}
