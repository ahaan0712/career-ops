// tests/providers/summer2027-feeds.test.mjs
//
// Layer 1 (broad market sweep) coverage: the shared markdown-table parser
// (_feed-markdown.mjs), the CPT work-authorization gate (_cpt-gate.mjs), and the
// two feed providers (summer2027-vansh / summer2027-sndsh). Deterministic — no
// network; every ctx.fetchText is mocked. Pins the behavior scan.mjs relies on:
// full-feed ingestion (no company allowlist), ↳ company inheritance, emoji
// work-auth extraction, 🔒-closed dropping, and CPT verdicts.
import { pass, fail, ROOT } from '../helpers.mjs';
import { join } from 'path';
import { pathToFileURL } from 'url';

console.log('\nProvider — summer2027 feeds (Layer 1)');

const load = (rel) => import(pathToFileURL(join(ROOT, rel)).href);

try {
  const { parseInternshipTable, extractHref, extractRole, cleanLocation, parseFeedDate } =
    await load('providers/_feed-markdown.mjs');
  const { classifyCpt } = await load('providers/_cpt-gate.mjs');

  // ── extractHref: both markup styles + bare URL ──────────────────────
  const vanshCell = '<a href="https://ex.com/job/1?utm=x"><img src="a.png"></a>';
  if (extractHref(vanshCell) === 'https://ex.com/job/1?utm=x') pass('extractHref: <a href> anchor');
  else fail(`extractHref anchor → ${extractHref(vanshCell)}`);
  if (extractHref('[apply](https://ex.com/job/2)') === 'https://ex.com/job/2') pass('extractHref: [md](link)');
  else fail('extractHref markdown link');
  if (extractHref('no link here') === '') pass('extractHref: empty when no URL');
  else fail('extractHref no-url');

  // ── extractRole: emoji work-auth markers ────────────────────────────
  const cit = extractRole('Data Scientist Intern 🇺🇸');
  if (cit.workAuth.citizenship && !cit.closed && cit.title === 'Data Scientist Intern')
    pass('extractRole: 🇺🇸 → citizenship flag, title cleaned');
  else fail(`extractRole 🇺🇸 → ${JSON.stringify(cit)}`);
  const spon = extractRole('ML Intern 🛂');
  if (spon.workAuth.noSponsorship && !spon.workAuth.citizenship) pass('extractRole: 🛂 → noSponsorship flag');
  else fail(`extractRole 🛂 → ${JSON.stringify(spon)}`);
  const closed = extractRole('Analyst Intern 🔒');
  if (closed.closed) pass('extractRole: 🔒 → closed flag');
  else fail('extractRole 🔒');

  // ── cleanLocation: <details> + </br> ────────────────────────────────
  const loc = cleanLocation('<details><summary>**4 locations**</summary>NYC</br>Miami, FL</details>');
  if (loc.includes('NYC') && loc.includes('Miami') && !loc.includes('<'))
    pass('cleanLocation: expands <details>, strips HTML');
  else fail(`cleanLocation → ${JSON.stringify(loc)}`);

  // ── parseFeedDate: ISO + "Mon DD" (no year) ─────────────────────────
  const now = Date.parse('2026-07-14T00:00:00Z');
  if (parseFeedDate('2026-07-09', now) === Date.parse('2026-07-09T00:00:00Z')) pass('parseFeedDate: ISO');
  else fail('parseFeedDate ISO');
  const monDate = parseFeedDate('Jul 09', now);
  if (monDate === Date.parse('2026-07-09T00:00:00Z')) pass('parseFeedDate: "Mon DD" infers most-recent non-future year');
  else fail(`parseFeedDate "Jul 09" → ${monDate && new Date(monDate).toISOString()}`);

  // ── parseInternshipTable: full feed, ↳ inheritance, closed dropped ──
  const md = [
    '## Legend',
    '- 🔒 closed',
    '',
    '| Company | Role | Location | Apply | Date |',
    '| --- | --- | --- | --- | --- |',
    '| Acme | Data Scientist Intern | NYC | [apply](https://a.com/1) | 2026-07-09 |',
    '| ↳ | Data Analyst Intern | Boston, MA | [apply](https://a.com/2) | 2026-07-08 |',
    '| Beta | SWE Intern 🇺🇸 | SF, CA | [apply](https://b.com/3) | 2026-07-07 |',
    '| Gamma | Ops Intern 🔒 | Remote | [apply](https://g.com/4) | 2026-07-06 |',
    '| Delta | ML Intern 🛂 | Austin, TX | [apply](https://d.com/5) | 2026-07-05 |',
    '| BadRow | No Link Role | X | (nothing) | 2026-07-04 |',
  ].join('\n');
  const rows = parseInternshipTable(md, { now });

  // 6 data rows: closed (Gamma) dropped, BadRow (no url) dropped → 4 kept.
  if (rows.length === 4) pass('parseInternshipTable: keeps 4 (drops 🔒-closed + no-URL rows)');
  else fail(`parseInternshipTable kept ${rows.length}: ${rows.map(r => r.company + '/' + r.title).join(', ')}`);

  if (rows[1] && rows[1].company === 'Acme') pass('parseInternshipTable: ↳ inherits previous company (Acme)');
  else fail(`↳ inheritance → ${rows[1] && rows[1].company}`);

  const beta = rows.find(r => r.company === 'Beta');
  if (beta && beta.workAuth.citizenship && /citizenship/i.test(beta.description))
    pass('parseInternshipTable: 🇺🇸 lifted into workAuth + description');
  else fail(`Beta workAuth → ${JSON.stringify(beta && beta.workAuth)}`);

  // ── classifyCpt verdicts ────────────────────────────────────────────
  if (classifyCpt({ title: 'SWE', workAuth: { citizenship: true } }).verdict === 'fail')
    pass('classifyCpt: 🇺🇸 structured flag → fail');
  else fail('classifyCpt citizenship flag');
  if (classifyCpt({ title: 'Analyst', description: 'Requires active security clearance' }).verdict === 'fail')
    pass('classifyCpt: clearance text → fail');
  else fail('classifyCpt clearance');
  const noSpon = classifyCpt({ title: 'ML Intern', workAuth: { noSponsorship: true } });
  if (noSpon.verdict === 'unknown' && noSpon.flags.includes('no-sponsorship'))
    pass('classifyCpt: 🛂 (no sponsorship) → unknown+flag, NOT a CPT fail');
  else fail(`classifyCpt 🛂 → ${JSON.stringify(noSpon)}`);
  if (classifyCpt({ title: 'Data Scientist Intern', location: 'NYC' }).verdict === 'unknown')
    pass('classifyCpt: no signal → unknown (kept, flagged downstream)');
  else fail('classifyCpt unknown');
  if (classifyCpt({ title: 'Intern', description: 'CPT and OPT candidates welcome' }).verdict === 'pass')
    pass('classifyCpt: explicit CPT-friendly → pass');
  else fail('classifyCpt friendly');

  // ── Providers: id, full-feed mapping, SSRF guard ────────────────────
  for (const [id, rel] of [
    ['summer2027-vansh', 'providers/summer2027-vansh.mjs'],
    ['summer2027-sndsh', 'providers/summer2027-sndsh.mjs'],
  ]) {
    const prov = (await load(rel)).default;
    if (prov.id === id) pass(`${id}.id correct`);
    else fail(`${id}.id is ${JSON.stringify(prov.id)}`);

    let capturedOpts = null;
    const jobs = await prov.fetch(
      { name: id, feed_url: 'https://raw.example/README.md' },
      { fetchText: async (_url, opts) => { capturedOpts = opts; return md; } },
    );
    // Full feed ingested (no company allowlist): 4 kept, same as parser.
    if (jobs.length === 4) pass(`${id}.fetch() ingests the whole feed (no company filter)`);
    else fail(`${id}.fetch() returned ${jobs.length}`);
    if (capturedOpts && capturedOpts.redirect === 'error') pass(`${id}.fetch() passes redirect:"error" (SSRF guard)`);
    else fail(`${id}.fetch() SSRF guard missing`);
    if (jobs.every(j => j.title && /^https?:\/\//.test(j.url) && j.company))
      pass(`${id}.fetch() yields well-formed {title,url,company}`);
    else fail(`${id}.fetch() malformed rows`);
  }
} catch (err) {
  fail(`summer2027 feeds test threw: ${err.stack || err.message}`);
}
