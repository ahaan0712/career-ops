// @ts-check
//
// Shared markdown-table parser for the Summer-2027 internship aggregator feeds
// (Layer 1 — broad market sweep). Both github.com/vanshb03/Summer2027-Internships
// and github.com/sndsh404/summer-2027-internships publish a daily-updated
// markdown table with the columns:
//
//   | Company | Role | Location | Apply | Date |
//
// The two repos differ only in link markup and date format:
//   - vansh:  Apply = <a href="URL"><img .../></a>,  Date = "Jul 09"  (no year)
//   - sndsh:  Apply = [apply](URL),                   Date = "2026-07-09" (ISO)
//
// Both share the SimplifyJobs emoji legend, which this parser lifts into a
// structured `workAuth` object (consumed by providers/_cpt-gate.mjs):
//   🇺🇸 → requires U.S. citizenship   (a hard CPT blocker for F-1 students)
//   🛂 → does NOT offer sponsorship   (NOT a blocker for a CPT internship)
//   🔒 → application closed            (dropped — a dead link, not an opportunity)
//
// The `↳` company cell means "same company as the row above" — a compaction the
// upstream repos use for multi-role listings. We expand it back to the real name.
//
// Files prefixed with _ are never loaded as providers by scan.mjs.

const CLOSED = '🔒';
const CITIZENSHIP = '🇺🇸';
const NO_SPONSORSHIP = '🛂';

// The "same company as previous row" continuation markers used upstream.
const DITTO = new Set(['↳', '**↳**', '⤷', '"']);

/**
 * Extract the first application URL from an Apply cell, tolerating both feeds'
 * markup: an <a href="…"> anchor, a [text](url) markdown link, or a bare URL.
 * Returns '' when no http(s) URL is present.
 * @param {string} cell
 * @returns {string}
 */
export function extractHref(cell) {
  if (typeof cell !== 'string') return '';
  const anchor = cell.match(/<a[^>]*\shref\s*=\s*["']([^"']+)["']/i);
  if (anchor && /^https?:\/\//i.test(anchor[1])) return anchor[1].trim();
  const md = cell.match(/\]\(\s*(https?:\/\/[^)\s]+)\s*\)/i);
  if (md) return md[1].trim();
  const bare = cell.match(/https?:\/\/[^\s|)<>"']+/i);
  return bare ? bare[0].trim() : '';
}

/**
 * Lift the SimplifyJobs emoji markers out of a Role cell and return the cleaned
 * title plus a structured work-authorization signal.
 * @param {string} roleCell
 * @returns {{title: string, closed: boolean, workAuth: {citizenship: boolean, noSponsorship: boolean}}}
 */
export function extractRole(roleCell) {
  const raw = typeof roleCell === 'string' ? roleCell : '';
  const workAuth = {
    citizenship: raw.includes(CITIZENSHIP),
    noSponsorship: raw.includes(NO_SPONSORSHIP),
  };
  const closed = raw.includes(CLOSED);
  const title = raw
    .replaceAll(CITIZENSHIP, '')
    .replaceAll(NO_SPONSORSHIP, '')
    .replaceAll(CLOSED, '')
    .replace(/<[^>]+>/g, ' ') // strip any stray HTML
    .replace(/\s+/g, ' ')
    .trim();
  return { title, closed, workAuth };
}

/**
 * Normalize a Location cell: expand <details> multi-location blocks, turn
 * </br> and <br> into "; ", strip remaining HTML, collapse whitespace.
 * @param {string} cell
 * @returns {string}
 */
export function cleanLocation(cell) {
  if (typeof cell !== 'string') return '';
  return cell
    .replace(/<summary>.*?<\/summary>/gis, ' ') // drop the "**N locations**" toggle label
    .replace(/<\/?br\s*\/?>/gi, '; ')
    .replace(/<[^>]+>/g, ' ') // strip <details>, <img>, etc.
    .replace(/\*\*/g, '')
    .replace(/\s*;\s*/g, '; ')
    .replace(/\s+/g, ' ')
    .replace(/^[;\s]+|[;\s]+$/g, '')
    .trim();
}

/**
 * Parse a feed date cell to epoch ms. Handles ISO ("2026-07-09") and the
 * abbreviated "Mon DD" form ("Jul 09"), which carries no year — for those we
 * pick the most recent year whose date is not in the future relative to `now`.
 * Returns undefined when the cell can't be parsed (scan.mjs tolerates absence).
 * @param {string} cell
 * @param {number} now - epoch ms reference (defaults to Date.now()).
 * @returns {number|undefined}
 */
export function parseFeedDate(cell, now = Date.now()) {
  if (typeof cell !== 'string') return undefined;
  const s = cell.replace(/<[^>]+>/g, ' ').trim();
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const t = Date.parse(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00Z`);
    return Number.isNaN(t) ? undefined : t;
  }
  const mon = s.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2})$/);
  if (mon) {
    const nowDate = new Date(now);
    for (let y = nowDate.getUTCFullYear(); y >= nowDate.getUTCFullYear() - 1; y--) {
      const t = Date.parse(`${mon[1]} ${mon[2]}, ${y} UTC`);
      if (!Number.isNaN(t) && t <= now) return t;
    }
    const fallback = Date.parse(`${mon[1]} ${mon[2]}, ${nowDate.getUTCFullYear()} UTC`);
    return Number.isNaN(fallback) ? undefined : fallback;
  }
  return undefined;
}

/**
 * Split one markdown table row "| a | b | c |" into trimmed cells, dropping the
 * empty edges produced by the leading/trailing pipes. Escaped pipes (\|) inside
 * a cell are preserved.
 * @param {string} line
 * @returns {string[]}
 */
function splitRow(line) {
  const cells = [];
  let buf = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && line[i + 1] === '|') { buf += '|'; i++; continue; }
    if (ch === '|') { cells.push(buf); buf = ''; continue; }
    buf += ch;
  }
  cells.push(buf);
  // Drop the empty first/last cells created by the outer pipes.
  if (cells.length && cells[0].trim() === '') cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.map(c => c.trim());
}

const SEP_RE = /^:?-{2,}:?$/;

/**
 * Parse a full README markdown document into normalized internship postings.
 * Not company-scoped: EVERY table row becomes a posting (Layer 1 ingests the
 * entire feed). Closed (🔒) rows are dropped as dead links. Rows without a
 * usable http(s) URL or title are skipped.
 *
 * @param {string} md - Raw markdown.
 * @param {{ now?: number }} [opts]
 * @returns {Array<{company: string, title: string, url: string, location: string,
 *   postedAt: (number|undefined), workAuth: {citizenship: boolean, noSponsorship: boolean},
 *   description: string}>}
 */
export function parseInternshipTable(md, { now = Date.now() } = {}) {
  if (typeof md !== 'string' || md.trim() === '') return [];
  const out = [];
  let lastCompany = '';
  let seenHeader = false;

  for (const line of md.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('|')) continue;
    const cells = splitRow(t);
    if (cells.length < 4) continue;

    // Skip the separator row (|---|---|...).
    if (cells.every(c => SEP_RE.test(c) || c === '')) continue;

    // Skip the header row; remember we've passed it.
    const head = cells[0].toLowerCase();
    if (!seenHeader && head === 'company') { seenHeader = true; continue; }
    if (head === 'company' && cells[1]?.toLowerCase() === 'role') continue;

    const [companyCell, roleCell, locationCell, applyCell, dateCell] = cells;

    // Company continuation (↳) inherits the previous real company name.
    let company = companyCell
      .replace(/<[^>]+>/g, ' ')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (DITTO.has(companyCell.trim()) || DITTO.has(company) || company === '') {
      company = lastCompany;
    } else {
      lastCompany = company;
    }

    const { title, closed, workAuth } = extractRole(roleCell);
    if (closed) continue; // dead link — not an opportunity
    const url = extractHref(applyCell);
    if (!title || !url) continue;

    const location = cleanLocation(locationCell);
    const postedAt = parseFeedDate(dateCell, now);

    // Encode the work-auth signal into the description so both the CPT gate AND
    // the downstream LLM evaluation see it (the scanner is zero-token; this is
    // the only place the signal survives into pipeline.md / reports).
    const authNote = [];
    if (workAuth.citizenship) authNote.push('Requires U.S. citizenship');
    if (workAuth.noSponsorship) authNote.push('Does not offer visa sponsorship');
    const description = authNote.length ? `Work authorization: ${authNote.join('; ')}.` : '';

    out.push({ company, title, url, location, postedAt, workAuth, description });
  }
  return out;
}
