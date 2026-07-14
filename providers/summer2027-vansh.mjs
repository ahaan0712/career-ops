// @ts-check
/** @typedef {import('./_types.js').Provider} Provider */
//
// LAYER 1 — Broad market sweep provider.
//
// Ingests the ENTIRE daily-updated internship table from
// github.com/vanshb03/Summer2027-Internships (raw README.md). NOT scoped to any
// company list — every row becomes a posting. scan.mjs then applies the CPT gate
// and the configured title_filter; nothing here narrows by employer.
//
// Wire in via a `job_boards:` entry with `provider: summer2027-vansh`.

import { parseInternshipTable } from './_feed-markdown.mjs';

const README_URL = 'https://raw.githubusercontent.com/vanshb03/Summer2027-Internships/main/README.md';

/** @type {Provider} */
export default {
  id: 'summer2027-vansh',

  /**
   * @param {{ name?: string, feed_url?: string }} entry
   * @param {{ fetchText: (url: string, opts?: { redirect?: 'error'|'follow'|'manual' }) => Promise<string> }} ctx
   * @returns {Promise<Array<object>>}
   */
  async fetch(entry, ctx) {
    const url = typeof entry.feed_url === 'string' && entry.feed_url ? entry.feed_url : README_URL;
    // redirect:'error' blocks SSRF via a server-side redirect.
    const md = await ctx.fetchText(url, { redirect: 'error' });
    const rows = parseInternshipTable(md);
    return rows.map(r => ({
      title: r.title,
      url: r.url,
      company: r.company || entry.name || 'Summer2027 (vansh)',
      location: r.location,
      description: r.description,
      postedAt: r.postedAt,
      workAuth: r.workAuth,
    }));
  },
};
