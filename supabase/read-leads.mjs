export async function fetchAllLeadRows({
  supabaseUrl, userId, headers, fetchImpl = fetch, pageSize = 500
}) {
  const allRows = [];
  const safePageSize = Math.max(1, Math.min(1000, Math.trunc(Number(pageSize) || 500)));
  for (let offset = 0; ; offset += safePageSize) {
    const params = new URLSearchParams({
      user_id: 'eq.' + userId,
      select: '*',
      order: 'updated_at.desc,id.desc',
      limit: String(safePageSize),
      offset: String(offset)
    });
    const response = await fetchImpl(`${supabaseUrl}/rest/v1/jobhunta_leads?${params}`, {
      headers,
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) {
      const error = new Error(`Supabase lead page ${Math.floor(offset / safePageSize) + 1} returned HTTP ${response.status}.`);
      error.status = response.status;
      throw error;
    }
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error('Supabase returned an invalid lead page.');
    allRows.push(...page);
    if (page.length < safePageSize) return allRows;
  }
}
