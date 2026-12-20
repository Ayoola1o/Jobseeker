export const TAG_COLOR_PRESETS = [
  { key: 'rose', label: 'Rose', dot: '#e11d48', bg: '#fff1f2', border: '#fecdd3', text: '#9f1239' },
  { key: 'orange', label: 'Orange', dot: '#ea580c', bg: '#fff7ed', border: '#fed7aa', text: '#9a3412' },
  { key: 'amber', label: 'Amber', dot: '#d97706', bg: '#fffbeb', border: '#fde68a', text: '#92400e' },
  { key: 'emerald', label: 'Emerald', dot: '#059669', bg: '#ecfdf5', border: '#a7f3d0', text: '#065f46' },
  { key: 'cyan', label: 'Cyan', dot: '#0891b2', bg: '#ecfeff', border: '#a5f3fc', text: '#155e75' },
  { key: 'blue', label: 'Blue', dot: '#2563eb', bg: '#eff6ff', border: '#bfdbfe', text: '#1e40af' },
  { key: 'violet', label: 'Violet', dot: '#7c3aed', bg: '#f5f3ff', border: '#ddd6fe', text: '#5b21b6' },
  { key: 'slate', label: 'Slate', dot: '#475569', bg: '#f1f5f9', border: '#cbd5e1', text: '#334155' }
];

const PRESET_MAP = new Map(TAG_COLOR_PRESETS.map(p => [p.key, p]));
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const VALID_CATEGORIES = new Set(['priority', 'campaign', 'custom']);

export const DEFAULT_STARTER_TAGS = [
  { id: 'tag-high-priority', name: 'High Priority', color: 'rose', category: 'priority' },
  { id: 'tag-warm-lead', name: 'Warm Lead', color: 'amber', category: 'priority' },
  { id: 'tag-vip', name: 'VIP Prospect', color: 'violet', category: 'priority' },
  { id: 'tag-q1-campaign', name: 'Active Campaign', color: 'emerald', category: 'campaign' }
];

function slugifyTagId(name = '', fallbackIdx = 0) {
  const slug = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return `tag-${slug || `custom-${fallbackIdx + 1}`}`;
}

export function getTagPalette(color = 'emerald') {
  const raw = String(color || '').trim().toLowerCase();
  if (PRESET_MAP.has(raw)) return PRESET_MAP.get(raw);
  if (HEX_COLOR_RE.test(raw)) {
    return {
      key: raw,
      label: raw.toUpperCase(),
      dot: raw,
      bg: `${raw}18`,
      border: `${raw}55`,
      text: raw
    };
  }
  return PRESET_MAP.get('emerald');
}

export function normalizeCustomTags(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  const out = [];
  const seenIds = new Set();
  const seenNames = new Set();

  for (let i = 0; i < rawTags.length && out.length < 60; i++) {
    const item = rawTags[i];
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 32);
    if (!name) continue;
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;

    let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!id || seenIds.has(id)) id = slugifyTagId(name, i);
    let suffix = 2;
    const baseId = id;
    while (seenIds.has(id)) {
      id = `${baseId.slice(0, 58)}-${suffix++}`;
    }

    const rawColor = String(item.color || 'emerald').trim().toLowerCase();
    const color = PRESET_MAP.has(rawColor) ? rawColor : (HEX_COLOR_RE.test(rawColor) ? rawColor : 'emerald');
    const rawCat = String(item.category || 'custom').trim().toLowerCase();
    const category = VALID_CATEGORIES.has(rawCat) ? rawCat : 'custom';

    seenIds.add(id);
    seenNames.add(nameKey);
    out.push({ id, name, color, category });
  }
  return out;
}

export function normalizeLeadTagIds(rawTagIds, validTagIds = null) {
  if (!Array.isArray(rawTagIds)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of rawTagIds) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id)) continue;
    if (validTagIds && !validTagIds.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 20) break;
  }
  return out;
}

export function getLeadTags(lead, customTags = []) {
  if (!lead || !Array.isArray(lead.tags) || !lead.tags.length) return [];
  const tagMap = new Map((Array.isArray(customTags) ? customTags : []).map(t => [t.id, t]));
  const out = [];
  const seen = new Set();
  for (const id of lead.tags) {
    if (seen.has(id)) continue;
    const tag = tagMap.get(id);
    if (tag) {
      seen.add(id);
      out.push(tag);
    }
  }
  return out;
}

export function countLeadsByTag(leads = [], customTags = []) {
  const counts = new Map();
  let untagged = 0;
  const validIds = new Set((Array.isArray(customTags) ? customTags : []).map(t => t.id));
  for (const t of customTags) counts.set(t.id, 0);

  for (const lead of leads) {
    const active = normalizeLeadTagIds(lead?.tags, validIds);
    if (!active.length) {
      untagged++;
      continue;
    }
    for (const id of active) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return { counts, untagged };
}

export function matchesTagFilter(lead, tagFilterId = '', customTags = []) {
  if (!tagFilterId) return true;
  const validIds = customTags.length ? new Set(customTags.map(t => t.id)) : null;
  const assigned = normalizeLeadTagIds(lead?.tags, validIds);
  if (tagFilterId === '__untagged__') return assigned.length === 0;
  return assigned.includes(tagFilterId);
}

export function buildTagSearchText(lead, customTags = []) {
  return getLeadTags(lead, customTags).map(t => t.name).join(' ');
}
