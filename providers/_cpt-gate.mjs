// @ts-check
//
// CPT work-authorization gate (F-1 students).
//
// Ahaan is on an F-1 visa and REQUIRES CPT authorization for any internship —
// a hard, non-negotiable constraint (see modes/_profile.md). This module is the
// deterministic, zero-token first pass the scanner runs over EVERY posting
// (Layer 1 feeds AND Layer 2 watchlist companies) before any title or fit
// scoring. It is intentionally conservative: it drops only clear blockers and
// keeps everything else flagged, so the broad sweep never silently discards a
// role that might actually be CPT-eligible.
//
// Verdicts:
//   'fail'    → drop. A signal that F-1/CPT cannot satisfy:
//               • requires U.S. citizenship (🇺🇸, or citizenship/clearance text)
//               • requires an active U.S. security clearance
//   'unknown' → KEEP, flagged. No work-auth signal present (the common case for
//               aggregator rows). The deep CPT check happens later at evaluation
//               time; we must not drop these — that's the whole point of Layer 1.
//   'pass'    → KEEP. Explicitly CPT/OPT/international-friendly.
//
// NOTE on 🛂 ("does not offer sponsorship"): this is NOT a CPT blocker. CPT is
// authorized by the student's university, not sponsored by the employer, so an
// internship that "doesn't sponsor" is still workable on CPT. We surface it as a
// caution flag (it matters for FUTURE full-time conversion), never a 'fail'.
//
// Files prefixed with _ are never loaded as providers by scan.mjs.

// U.S.-citizenship requirements — an F-1 student can never satisfy these.
const CITIZENSHIP_RE = [
  /\bu\.?\s?s\.?\s+citizen(ship)?\b/i,
  /\bunited states citizen/i,
  /\bmust be a (u\.?s\.?\s+)?citizen/i,
  /\bcitizenship (is )?required\b/i,
  /\bus citizens only\b/i,
];

// Active-clearance requirements imply citizenship + are off-limits on CPT.
const CLEARANCE_RE = [
  /\bsecurity clearance\b/i,
  /\bactive .*clearance\b/i,
  /\bts\/sci\b/i,
  /\b(secret|top secret) clearance\b/i,
  /\bpolygraph\b/i,
];

// Explicitly welcoming signals — treat as pass (keep, no flag needed).
const FRIENDLY_RE = [
  /\bcpt\b/i,
  /\bopt\b/i,
  /\bf-?1\b/i,
  /\binternational students?\b.*\b(welcome|encouraged|eligible)\b/i,
  /\bsponsorship (available|provided|offered)\b/i,
];

/**
 * Classify a posting's CPT eligibility from the text and any structured
 * work-auth signal a feed provider attached (job.workAuth).
 *
 * @param {{ title?: string, description?: string, location?: string,
 *   workAuth?: { citizenship?: boolean, noSponsorship?: boolean } }} job
 * @returns {{ verdict: 'pass'|'fail'|'unknown', reason: string, flags: string[] }}
 */
export function classifyCpt(job = {}) {
  const flags = [];
  const text = `${job.title || ''} \n ${job.description || ''} \n ${job.location || ''}`;

  // Structured marker from the aggregator feeds wins first — it's the most reliable.
  if (job.workAuth && job.workAuth.citizenship) {
    return { verdict: 'fail', reason: 'requires U.S. citizenship (🇺🇸)', flags: ['citizenship'] };
  }

  for (const re of CITIZENSHIP_RE) {
    if (re.test(text)) return { verdict: 'fail', reason: 'requires U.S. citizenship', flags: ['citizenship'] };
  }
  for (const re of CLEARANCE_RE) {
    if (re.test(text)) return { verdict: 'fail', reason: 'requires U.S. security clearance', flags: ['clearance'] };
  }

  if (job.workAuth && job.workAuth.noSponsorship) flags.push('no-sponsorship');
  if (/\bno .{0,20}sponsor/i.test(text) || /\bwithout sponsorship\b/i.test(text)) {
    if (!flags.includes('no-sponsorship')) flags.push('no-sponsorship');
  }

  for (const re of FRIENDLY_RE) {
    if (re.test(text)) return { verdict: 'pass', reason: 'CPT/OPT/international-friendly', flags };
  }

  return { verdict: 'unknown', reason: 'no work-authorization signal', flags };
}

export default classifyCpt;
