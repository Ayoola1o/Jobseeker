const MAX_ITEMS = 250;
const MAX_TEXT = 12000;

function boundedText(value, limit = MAX_TEXT) {
  return String(value ?? '').slice(0, limit);
}

export function createSharedContext(run, tasks = [], messages = []) {
  const context = {
    runId: run.id,
    userId: run.user_id,
    business: run.business || {},
    runSettings: run.settings_snapshot || {},
    results: {},
    checkpoints: {},
    messages: []
  };
  for (const task of [...tasks].sort((a, b) => (a.sequence || 0) - (b.sequence || 0))) {
    if (task.status === 'complete' && task.output) context.results[task.task_key] = task.output;
    if (task.checkpoint) context.checkpoints[task.task_key] = task.checkpoint;
  }
  context.messages = messages.slice(-MAX_ITEMS).map(message => ({
    id: message.id,
    agent: boundedText(message.agent_key || message.agent, 80),
    task: boundedText(message.task_key || message.task, 100),
    type: boundedText(message.message_type || message.type || 'note', 40),
    content: message.content && typeof message.content === 'object' ? message.content : { text: boundedText(message.content) },
    createdAt: message.created_at || message.createdAt || null
  }));
  return context;
}

export function addAgentMessage(context, message) {
  const safe = {
    agent: boundedText(message.agent, 80),
    task: boundedText(message.task, 100),
    type: boundedText(message.type || 'note', 40),
    content: message.content && typeof message.content === 'object' ? message.content : { text: boundedText(message.content) }
  };
  context.messages.push(safe);
  if (context.messages.length > MAX_ITEMS) context.messages.splice(0, context.messages.length - MAX_ITEMS);
  return safe;
}
