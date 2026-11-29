import { getActivePersonaModules } from './audit.mjs';
import { classifyRentedOrIntermediaryUrl } from './discovery.mjs';

/* ==========================================================================
   1. SIGNATURE, ROLE TITLE & JOB-CHANGE ALERT EXTRACTOR (NON-PERSONAL B2B)
   ========================================================================== */
const ROLE_TITLE_REGEX = /\b((?:Co-)?Founder|Owner|CEO|Chief Executive Officer|Managing Director|President|Partner|Principal|CMO|Chief Marketing Officer|VP of Marketing|Head of Growth|Head of E-?Commerce|Marketing Director|Marketing Manager|E-?Commerce Manager|Operations Manager|Practice Manager|General Manager|Clinic Director|Store Manager|Creative Director|Sales Director)\b/i;

const JOB_CHANGE_PATTERNS = [
  /\bno longer (?:works?|working|employed) (?:at|with|for)\b/i,
  /\bhas left (?:the company|our organization|the firm|the practice)\b/i,
  /\bi have moved on from\b/i,
  /\bno longer with (?:the company|us|this organization)\b/i,
  /\bmy last day (?:at|with) .{1,40} was\b/i,
  /\bthis email address is no longer monitored because .{1,40} left\b/i
];

export function extractSignatureDetails(rawText = '') {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  if (!text.trim()) {
    return { roleTitle: '', businessPhone: '', website: '', jobChangeDetected: false, jobChangeSnippet: '' };
  }

  let jobChangeDetected = false;
  let jobChangeSnippet = '';
  for (const pat of JOB_CHANGE_PATTERNS) {
    const m = text.match(pat);
    if (m) {
      jobChangeDetected = true;
      const idx = Math.max(0, (m.index || 0) - 20);
      jobChangeSnippet = text.slice(idx, idx + 140).replace(/\s+/g, ' ').trim();
      break;
    }
  }

  // Inspect bottom 18 lines where business email signatures typically live
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const sigWindow = lines.slice(-18).join('\n');

  const roleMatch = sigWindow.match(ROLE_TITLE_REGEX) || text.match(ROLE_TITLE_REGEX);
  const roleTitle = roleMatch ? roleMatch[1].trim() : '';

  const phoneMatch = sigWindow.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]?\d{3,4}/);
  const cleanDigits = phoneMatch ? phoneMatch[0].replace(/\D/g, '') : '';
  const businessPhone = cleanDigits.length >= 8 && cleanDigits.length <= 15 ? phoneMatch[0].trim() : '';

  const urlMatch = sigWindow.match(/https?:\/\/([a-z0-9-]+\.)+[a-z]{2,}/i);
  const website = urlMatch && !/(gmail\.com|yahoo\.com|outlook\.com|hotmail\.com|linkedin\.com|facebook\.com|instagram\.com)/i.test(urlMatch[0])
    ? urlMatch[0]
    : '';

  return {
    roleTitle,
    businessPhone,
    website,
    jobChangeDetected,
    jobChangeSnippet
  };
}

/* ==========================================================================
   2. BUYER INTENT SIGNAL ENGINE (NATIVE CRAWL + VISITOR + BOMBORA TOPICS)
   ========================================================================== */
export function computeIntentSignals(lead = {}) {
  const signals = [];
  let surgeScore = 15; // Baseline business presence

  const ch = lead.channelMeta?.channel || '';
  const visits = Array.isArray(lead.visitorHits) ? lead.visitorHits.length : (Number(lead.visitorCount) || 0);

  if (visits > 0) {
    const pts = Math.min(45, 30 + (visits - 1) * 5);
    surgeScore += pts;
    signals.push({
      type: 'website_visitor',
      label: visits > 1 ? `Visited Your Website (${visits}x)` : 'Visited Your Website',
      boost: pts
    });
  }

  if (lead.redditMeta?.intentType === 'Hiring Now' || ch === 'job_board') {
    surgeScore += 32;
    signals.push({
      type: 'active_hiring',
      label: lead.channelMeta?.openRole ? `Hiring: ${String(lead.channelMeta.openRole).slice(0, 34)}` : 'Actively Hiring Now',
      boost: 32
    });
  } else if (lead.redditMeta?.intentType) {
    surgeScore += 24;
    signals.push({
      type: 'owner_pain',
      label: `Active Buyer Post (r/${lead.redditMeta.subreddit || 'business'})`,
      boost: 24
    });
  }

  if (ch === 'new_domain') {
    surgeScore += 28;
    signals.push({
      type: 'new_domain',
      label: `Newly Registered Domain (${lead.channelMeta?.certIssuedAt || 'crt.sh'})`,
      boost: 28
    });
  } else if (ch === 'launch') {
    surgeScore += 24;
    signals.push({
      type: 'product_launch',
      label: 'Recent Product Launch',
      boost: 24
    });
  }

  const stack = Array.isArray(lead.techStack) ? lead.techStack : [];
  if (ch === 'ad_funnel' || stack.some(t => /Meta Pixel|TikTok Pixel|Google Ads/i.test(t))) {
    surgeScore += 18;
    signals.push({
      type: 'ad_spend',
      label: 'Active Paid-Ads / Funnel Spend',
      boost: 18
    });
  }

  if (Array.isArray(lead.intentTopics) && lead.intentTopics.length) {
    const topTopic = lead.intentTopics[0];
    const topicBoost = Math.min(35, Math.max(15, Math.round((Number(topTopic.surgeScore) || 70) * 0.35)));
    surgeScore += topicBoost;
    signals.push({
      type: 'bombora_surge',
      label: `Intent Surge: ${topTopic.topic || 'B2B Solution Research'} (${topTopic.surgeScore || 75})`,
      boost: topicBoost
    });
  }

  if (lead.classification === 'interested') {
    surgeScore += 30;
    signals.push({
      type: 'replied_interested',
      label: 'Warm Reply Received',
      boost: 30
    });
  }

  surgeScore = Math.min(100, surgeScore);
  const surgeLevel = surgeScore >= 65 ? 'High Surge' : surgeScore >= 40 ? 'Rising' : 'Baseline';

  return {
    surgeScore,
    surgeLevel,
    signals
  };
}

/* ==========================================================================
   3. AI-POWERED LEAD SCORING ENGINE (0-100 + GRADE A+..C + EXPLAINABLE WHY)
   ========================================================================== */
export function scoreLead(lead = {}, senderSettings = {}, tierLevel = 5) {
  const { persona, activeModules } = getActivePersonaModules(senderSettings, tierLevel);
  const reasons = [];

  // Dimension 1: ICP & Persona Tech Fit (0 - 30 pts)
  let icpFit = 12;
  const plat = String(lead.platform || '');
  const stack = Array.isArray(lead.techStack) ? lead.techStack : [];
  if (lead.industry && lead.city) icpFit += 6;
  if (persona.id === 'shopify_cro' && /Shopify|WooCommerce|BigCommerce|Etsy|Faire/i.test(plat)) {
    icpFit += 12;
    reasons.push('+12 E-Commerce ICP Match');
  } else if (persona.id === 'web_dev' && (!lead.website || classifyRentedOrIntermediaryUrl(lead.website).isIntermediary || /Wix|WordPress|Squarespace/i.test(plat))) {
    icpFit += 10;
    reasons.push('+10 Web Build/Redesign Fit');
  } else if (persona.id === 'seo_specialist' && ((lead.searchRank || 0) >= 15 || lead.signals?.hasMetaDescription === false)) {
    icpFit += 11;
    reasons.push('+11 High-ROI SEO Target');
  } else if (persona.id === 'digital_marketer' && (lead.signals?.hasAnalytics === false || stack.some(t => /Pixel|Ads|Klaviyo/i.test(t)))) {
    icpFit += 10;
    reasons.push('+10 Paid Funnel / CRO Fit');
  } else if (lead.website) {
    icpFit += 6;
  }
  icpFit = Math.min(30, icpFit);

  // Dimension 2: Digital Pain & Opportunity Urgency (0 - 30 pts)
  let painUrgency = 0;
  const auditScore = lead.auditReport?.overallScore;
  if (auditScore !== undefined && auditScore !== null) {
    if (auditScore < 55) {
      painUrgency += 18;
      reasons.push(`+18 Critical Site Audit (${auditScore}/100)`);
    } else if (auditScore < 78) {
      painUrgency += 12;
      reasons.push(`+12 Site Audit Gaps (${auditScore}/100)`);
    }
  }
  if (!lead.website || lead.signals?.rentedPlatformOnly || lead.channelMeta?.hasStandaloneSite === false || classifyRentedOrIntermediaryUrl(lead.website).isIntermediary) {
    painUrgency += 14;
    reasons.push('+14 Needs Standalone Website');
  }
  if ((lead.searchRank || 0) >= 21 || (lead.searchPage || 0) >= 3) {
    painUrgency += 10;
    reasons.push(`+10 Buried at Rank #${lead.searchRank || '21+'}`);
  }
  if (activeModules.has('ads_funnel') && lead.website && lead.signals?.hasBookingOrForm === false) {
    painUrgency += 6;
  }
  if (lead.signals?.https === false) {
    painUrgency += 8;
    reasons.push('+8 Insecure HTTP Site');
  }
  painUrgency = Math.min(30, painUrgency);

  // Dimension 3: Buyer Intent Signals (0 - 25 pts)
  const intent = computeIntentSignals(lead);
  const buyerIntent = Math.min(25, Math.round((intent.surgeScore - 15) * 0.42));
  if (intent.signals[0]) {
    reasons.push(`+${Math.max(6, buyerIntent)} ${intent.signals[0].label}`);
  }

  // Dimension 4: Contact Deliverability & Reachability (0 - 15 pts)
  let reachability = 0;
  const emailStatus = lead.emailStatus || (lead.bounced ? 'bounced' : '');
  if (emailStatus === 'bounced' || lead.classification === 'bounced') {
    reachability = 0;
    reasons.push('− Bounced Email (Needs Alt Contact)');
  } else if (lead.email) {
    if (emailStatus === 'verified_active') {
      reachability += 11;
      reasons.push('+11 Reply-Verified Active Email');
    } else if (lead.mxValid === true || emailStatus === 'mx_valid') {
      reachability += 9;
      reasons.push('+9 MX-Verified Business Email');
    } else {
      reachability += 6;
    }
  }
  if (lead.phone && lead.phoneStatus !== 'invalid_phone') {
    reachability += 4;
  }
  if (lead.instagram || lead.linkedin || lead.facebook) {
    reachability += 2;
  }
  reachability = Math.min(15, reachability);

  let total = icpFit + painUrgency + buyerIntent + reachability;
  if (lead.classification === 'unsubscribe' || lead.classification === 'declined') {
    total = Math.min(total, 20);
  }
  total = Math.max(5, Math.min(100, total));

  const grade = total >= 82 ? 'A+' : total >= 68 ? 'A' : total >= 50 ? 'B' : 'C';
  const label = total >= 82 ? 'Hot' : total >= 68 ? 'Warm' : total >= 50 ? 'Qualified' : 'Cold';

  return {
    score: total,
    grade,
    label,
    breakdown: { icpFit, painUrgency, buyerIntent, reachability },
    intent,
    reasons: reasons.slice(0, 4)
  };
}

/* ==========================================================================
   4. FIVE MULTICHANNEL SALES SEQUENCES (COLD EMAIL + COLD CALL + SOCIAL DM)
   ========================================================================== */
export const SALES_SEQUENCES_CATALOG = [
  {
    id: 'audit_call_closer',
    name: 'Website Audit Proof + Cold Call Closer',
    badge: 'Highest Booking Rate',
    targetFit: 'Businesses with website bugs, slow load speed, or missing conversion funnels',
    steps: [
      {
        step: 1,
        dayOffset: 0,
        channel: 'email',
        title: 'Personalized Audit Proof Email',
        subject: 'Quick note on {{business_name}}\'s website ({{city}})',
        body: 'Hi {{business_name}} team,\n\nI was reviewing {{industry}} businesses in {{city}} and ran a quick diagnostic on your site. I spotted {{specific_opportunity}} that is likely costing you inbound inquiries right now.\n\nI help businesses with {{your_service}} and put together a quick breakdown of how to fix this in under a week. Open to me sending over the 2-minute summary?\n\nBest,\n{{your_name}}'
      },
      {
        step: 2,
        dayOffset: 2,
        channel: 'call',
        title: 'Warm Follow-Up Cold Call',
        scriptFocus: 'Reference the website diagnostic note sent 2 days ago and offer a 10-minute walkthrough.'
      },
      {
        step: 3,
        dayOffset: 5,
        channel: 'email',
        title: 'Value Follow-Up & Quick Win',
        subject: 'Re: Quick note on {{business_name}}\'s website ({{city}})',
        body: 'Hi {{business_name}} team,\n\nFloating this back to the top of your inbox — even fixing {{specific_opportunity}} alone typically lifts inquiry conversion noticeably for {{industry}} teams.\n\nHappy to share the exact checklist with no strings attached if helpful.\n\nBest regards,\n{{your_name}}'
      },
      {
        step: 4,
        dayOffset: 8,
        channel: 'dm',
        title: 'Social / LinkedIn / Instagram Touchpoint',
        body: 'Hey {{business_name}} team! Sent over a quick note earlier this week with 2 ideas for your {{city}} website around {{specific_opportunity}} — let me know if you\'d like me to share the screenshots here!'
      }
    ]
  },
  {
    id: 'low_rank_rescue',
    name: 'Low Search Rank (Page 3+) Rescue Cadence',
    badge: 'SEO & Local Growth',
    targetFit: 'Businesses buried past Page 2 on search engines while local competitors take Page 1',
    steps: [
      {
        step: 1,
        dayOffset: 0,
        channel: 'email',
        title: 'Search Visibility Gap Email',
        subject: 'Found {{business_name}} buried in {{city}} search results',
        body: 'Hi {{business_name}} team,\n\nWhile searching for {{industry}} in {{city}} today, I noticed {{business_name}} is currently buried behind local competitors ({{specific_opportunity}}).\n\nI specialize in {{your_service}} to move strong local businesses onto Page 1 where ready-to-buy customers actually click. Would you be open to a 10-minute chat this week?\n\nThanks,\n{{your_name}}'
      },
      {
        step: 2,
        dayOffset: 2,
        channel: 'call',
        title: 'Page-1 Competitor Gap Call',
        scriptFocus: 'Ask how they currently generate local inquiries and highlight their current search page position.'
      },
      {
        step: 3,
        dayOffset: 5,
        channel: 'email',
        title: '3-Step Local Ranking Plan',
        subject: 'Re: Found {{business_name}} buried in {{city}} search results',
        body: 'Hi {{business_name}} team,\n\nJust following up — we mapped out the 3 quick on-page and local profile fixes keeping {{business_name}} off Page 1 in {{city}}. Want me to send the action plan over?\n\nBest,\n{{your_name}}'
      }
    ]
  },
  {
    id: 'rented_to_owned',
    name: 'Rented Profile (Linktree / Booksy / Etsy) → Own Website',
    badge: 'Web Design & DTC',
    targetFit: 'Brands relying on Linktree, booking directories, or marketplaces with no standalone domain',
    steps: [
      {
        step: 1,
        dayOffset: 0,
        channel: 'email',
        title: 'Own Your Brand & Zero-Commission Pitch',
        subject: 'Dedicated website idea for {{business_name}}',
        body: 'Hi {{business_name}} team,\n\nCame across your {{industry}} profile in {{city}} and loved your work! I noticed you\'re currently sending customers to a third-party profile rather than your own Google-indexed website.\n\nI help {{industry}} brands launch fast, high-converting websites ({{your_service}}) so you own 100% of your bookings and Google traffic. Open to seeing a homepage layout concept for {{business_name}}?\n\nBest,\n{{your_name}}'
      },
      {
        step: 2,
        dayOffset: 3,
        channel: 'call',
        title: 'Direct Owner Discovery Call',
        scriptFocus: 'Compliment their reviews/work and ask if they have considered owning their own direct booking/storefront site.'
      },
      {
        step: 3,
        dayOffset: 6,
        channel: 'dm',
        title: 'Direct Social Message + Mockup Offer',
        body: 'Hi {{business_name}}! Put together a quick standalone website concept so clients in {{city}} can find you on Google and book directly without platform fees. Want me to send the preview link?'
      }
    ]
  },
  {
    id: 'new_domain_launch',
    name: 'New Business Launch (crt.sh) Fast-Mover',
    badge: 'Early-Mover Timing',
    targetFit: 'Newly registered domains & fresh product launches needing immediate setup',
    steps: [
      {
        step: 1,
        dayOffset: 0,
        channel: 'email',
        title: 'Congrats on the New Launch Email',
        subject: 'Congrats on launching {{business_name}}!',
        body: 'Hi {{business_name}} team,\n\nSpotted your new domain launch and wanted to say congratulations! When launching a new {{industry}} brand, getting initial search indexing, trust signals, and lead capture right from Day 1 saves months of ramp time.\n\nI help new launches with {{your_service}}. Open to a quick 10-minute launch review?\n\nCheers,\n{{your_name}}'
      },
      {
        step: 2,
        dayOffset: 2,
        channel: 'call',
        title: 'Founder Launch Check-In Call',
        scriptFocus: 'Congratulate them on the new launch and ask what their #1 priority is for customer acquisition this month.'
      },
      {
        step: 3,
        dayOffset: 5,
        channel: 'email',
        title: 'Day-1 Launch Growth Checklist',
        subject: 'Re: Congrats on launching {{business_name}}!',
        body: 'Hi {{business_name}} team,\n\nFollowing up quickly — happy to send over our 5-point launch conversion checklist tailored for {{business_name}} whenever you\'re ready.\n\nBest,\n{{your_name}}'
      }
    ]
  },
  {
    id: 'visitor_intent_surge',
    name: 'Website Visitor & High-Intent Fast-Track',
    badge: 'Hot Intent Surge',
    targetFit: 'Companies actively hiring, running paid ads, or visiting your website',
    steps: [
      {
        step: 1,
        dayOffset: 0,
        channel: 'email',
        title: 'Timely Growth Bottleneck Email',
        subject: 'Helping {{business_name}} scale {{industry}} growth',
        body: 'Hi {{business_name}} team,\n\nNoticed {{business_name}} is actively investing in growth right now, and I spotted an immediate win around {{specific_opportunity}}.\n\nInstead of waiting months on trial-and-error, I help teams implement {{your_service}} with measurable ROI in the first 14 days. Worth a brief 10-minute chat this Thursday?\n\nBest,\n{{your_name}}'
      },
      {
        step: 2,
        dayOffset: 1,
        channel: 'call',
        title: 'Same-Week Priority Executive Call',
        scriptFocus: 'Strike while buyer intent is hot — lead directly with speed-to-execution and ROI.'
      },
      {
        step: 3,
        dayOffset: 4,
        channel: 'email',
        title: 'ROI Case & Calendar Nudge',
        subject: 'Re: Helping {{business_name}} scale {{industry}} growth',
        body: 'Hi {{business_name}} team,\n\nQuick nudge in case my note got buried during a busy week — would Tuesday or Thursday work for a quick 10-minute intro on {{your_service}}?\n\nThanks,\n{{your_name}}'
      }
    ]
  }
];

/* ==========================================================================
   5. COLD CALLING SCRIPT & OBJECTION BATTLECARD GENERATOR
   ========================================================================== */
export function generateColdCallPlaybook(lead = {}, senderSettings = {}) {
  const biz = lead.name || 'your business';
  const city = lead.city || 'your area';
  const industry = lead.industry || 'your industry';
  const sender = senderSettings.senderName || 'my team';
  const service = senderSettings.senderService || 'web conversion, SEO, and client acquisition';

  const topFinding = lead.auditReport?.findings?.[0]?.title ||
    (lead.searchRank >= 21 ? `you're currently sitting at Rank #${lead.searchRank} on Page ${lead.searchPage || Math.ceil(lead.searchRank / 10)} in ${city}` : '') ||
    (lead.channelMeta?.hasStandaloneSite === false ? `customers are landing on a rented ${lead.channelMeta?.rentedPlatform || 'directory'} profile instead of your own website` : '') ||
    `a couple of quick conversion gaps on your online presence in ${city}`;

  return {
    opener: `"Hi, is this the owner or manager at ${biz}? Hey — this is ${sender}. I know I'm calling out of the blue, mind if I take 25 seconds to tell you why I called, and you can tell me if it's even relevant?"`,
    hook: `"I was looking at ${industry} businesses in ${city} today and noticed ${topFinding}. Usually when we fix that for ${industry} teams with ${service}, it turns missed visitors into booked customers pretty quickly."`,
    qualifyQuestion: `"How are you currently handling new online inquiries for ${biz} — are most people finding you on Google, referrals, or social right now?"`,
    closeCta: `"I already put together a 2-page visual breakdown specifically for ${biz} showing the exact fix. Do you have 10 minutes tomorrow at 11 AM or Thursday afternoon so I can walk you through it on a quick screen-share?"`,
    voicemail: `"Hi ${biz} team, this is ${sender}. I just ran a quick review of your ${city} online presence and spotted one quick fix around ${topFinding.slice(0, 80)}. I'll shoot over a short email with the subject line 'Quick note for ${biz}' — feel free to reply there or call me back. Have a great day!"`,
    objections: [
      {
        objection: '"Just send me an email."',
        response: `"Happy to! What's the best email so it doesn't hit a generic spam folder? Also, just so I don't send you irrelevant fluff — are you more focused on getting higher on Google right now or converting more website visitors into bookings?"`
      },
      {
        objection: '"We already have a web / marketing person."',
        response: `"That's great — I'm definitely not looking to replace anyone doing a good job. Most of the teams we help already have someone in-house, and they use our diagnostic checklist to hand their developer 2–3 quick wins they haven't had time to spot. Mind if I send the report so you can share it with them?"`
      },
      {
        objection: '"We don\'t have budget right now."',
        response: `"Totally fair — I'm not asking you to buy anything today. Let me walk you through the 2 quick fixes we found on ${biz} in a free 10-minute review; you can implement them yourself right away, and if it makes sense to work together down the road, great."`
      },
      {
        objection: '"We get enough business from word of mouth."',
        response: `"Word of mouth is the best lead source there is! What we see is that even referred clients Google '${biz} ${city}' before calling — and fixing ${topFinding.slice(0, 65)} makes sure referrals don't bounce to a competitor."`
      }
    ]
  };
}

export const STARTER_LEADGEN_TIPS = [
  {
    id: 'list_building',
    title: '1. Lay the Foundation with Smart List Building',
    summary: 'Filter the Job Hunta B2B Contact Database by industry, installed tech stack, verified emails, and AI Score (70+) so every prospect matches your exact offer.',
    ctaLabel: 'Open B2B Database',
    targetAction: 'b2b_db'
  },
  {
    id: 'cold_email',
    title: '2. Personalize Cold Emails with Live Proof',
    summary: 'Reference specific audit findings, search rank (#21+), or intent triggers. Verified MX & bounce tracking keeps your sender reputation clean.',
    ctaLabel: 'Launch 5 Sequences',
    targetAction: 'sequences'
  },
  {
    id: 'multichannel_calls',
    title: '3. Book 24% More Meetings with Cold Calls + Email',
    summary: 'Combine automated audit emails with real-time phone calls using Job Hunta\'s dynamic Cold Call Scripts, Objection Battlecards, and Call Logger.',
    ctaLabel: 'View Call Scripts',
    targetAction: 'playbooks'
  }
];
