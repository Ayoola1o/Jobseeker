export function shouldContinueAgentQueue({
  dueWorkRemains = false,
  selectedRuns = 0,
  processedRuns = 0,
  budgetLow = false,
  capacityReached = false,
  unselectedRunsRemain = false,
  madeProgress = false
} = {}) {
  return Boolean(
    dueWorkRemains ||
    ((budgetLow || capacityReached) && processedRuns < selectedRuns) ||
    (unselectedRunsRemain && madeProgress)
  );
}

export function createAgentQueueWaker({
  isServerless = false,
  processQueue = async () => {},
  enqueueContinuation = async () => ({ enqueued: false, reason: 'Queue continuation is not configured.' }),
  schedule = callback => setImmediate(callback),
  onError = () => {}
} = {}) {
  let localWakeScheduled = false;
  const wake = async request => {
    if (isServerless) return enqueueContinuation(request);
    if (localWakeScheduled) return { enqueued: true, mode: 'local', coalesced: true };
    localWakeScheduled = true;
    schedule(async () => {
      let result = null;
      try {
        result = await processQueue();
      } catch (error) {
        try { onError(error); } catch {}
      } finally {
        localWakeScheduled = false;
      }
      if (result?.continuationSuggested) void wake(request);
    });
    return { enqueued: true, mode: 'local' };
  };
  return wake;
}
