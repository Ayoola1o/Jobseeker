// Pure eligibility rules shared by campaign controls and the authenticated call API.
const emailPattern = /^[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const terminal = new Set(['bounced','unsubscribe','declined']);
const invalidEmailStatus = new Set(['bounced','no_mx','null_mx','invalid_email','invalid']);
export const canonicalCampaignEmail = value => String(value || '').trim().toLowerCase();
export const validCallPhone = value => /^[+]?[0-9]{8,15}$/.test(String(value || '').trim().replace(/[\s().-]/g,''));
export const internationalCallPhone = value => {
 const phone = String(value || '').trim().replace(/[\s().-]/g,'');
 return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : '';
};
export function campaignEmailEligible(lead, blocked = () => false) {
 const email = canonicalCampaignEmail(lead?.email);
 return Boolean(email && email.length <= 254 && emailPattern.test(email) &&
  !terminal.has(lead.classification) && !invalidEmailStatus.has(lead.emailStatus) && !blocked(email) &&
  !(Array.isArray(lead.suppressed) && lead.suppressed.some(value => canonicalCampaignEmail(value) === email)));
}
export function campaignAudience(list, type, blocked = () => false, status = () => '') {
 const seen = new Set();
 return (Array.isArray(list) ? list : []).filter(lead => {
  if (!campaignEmailEligible(lead, blocked)) return false;
  if (type === 'verified' && !(lead.emailStatus === 'verified_active' || lead.emailStatus === 'mx_valid' || lead.mxValid === true)) return false;
  if (type === 'new' && (lead.threads?.length || lead.replied || lead.classification === 'interested')) return false;
  if (type === 'due' && status(lead) !== 'Follow-up due') return false;
  if (type === 'shopify' && lead.platform !== 'Shopify') return false;
  const email = canonicalCampaignEmail(lead.email);
  if (seen.has(email)) return false;
  seen.add(email);
  return true;
 });
}
export function sequencePauseReason(lead, blocked = () => false) {
 if (!lead?.id) return 'Missing saved lead';
 if (lead.replied || lead.classification === 'interested' || terminal.has(lead.classification)) return 'Outreach stopped';
 if (lead.email && (blocked(canonicalCampaignEmail(lead.email)) || (Array.isArray(lead.suppressed) && lead.suppressed.some(value => canonicalCampaignEmail(value) === canonicalCampaignEmail(lead.email))))) return 'Outreach stopped';
 if (!campaignEmailEligible(lead, blocked) && (!validCallPhone(lead.phone) || lead.phoneStatus === 'invalid_phone')) return 'No usable contact';
 return '';
}
export const sequenceEligible = (lead, blocked) => !sequencePauseReason(lead, blocked);
export const campaignDraftKey = (userId, templateId) => JSON.stringify([userId || '', templateId || '']);
export const CALL_OUTCOMES = Object.freeze({
 booked_meeting:'Booked Meeting',
 connected_followup:'Connected – Follow Up',
 voicemail:'Left Voicemail',
 no_answer:'No Answer',
 wrong_number:'Wrong Number'
});


export function callContactAllowed(lead, blocked = () => false) {
 if (!lead?.id || !validCallPhone(lead.phone) || lead.phoneStatus === 'invalid_phone' || terminal.has(lead.classification)) return false;
 const email = canonicalCampaignEmail(lead.email);
 return !email || (!blocked(email) && !(Array.isArray(lead.suppressed) && lead.suppressed.some(value => canonicalCampaignEmail(value) === email)));
}
