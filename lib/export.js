// Builds export files (CSV, Excel-compatible CSV, JSON, TXT). Pure functions.
import { resolveCompany } from './company.js';
import { sourceType, SOURCE_LABELS } from './careers.js';

export const RESULT_COLUMNS = [
  ['url', 'URL'],
  ['display', 'Visible address (when no URL)'],
  ['title', 'Title'],
  ['company', 'Company'],
  ['companySource', 'Company found in'],
  ['source', 'Source (direct apply = company site / career system)'],
  ['domain', 'Domain'],
  ['snippet', 'Snippet'],
  ['query', 'First dork'],
  ['dorkIds', 'Dork IDs'],
  ['seenCount', 'Found by dorks'],
  ['engine', 'Engine'],
  ['page', 'Page'],
  ['rank', 'Rank'],
  ['capturedAt', 'Captured at'],
  ['enrich', 'Page visit status'],
];

export function cellText(v) {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(cellText).join(' | ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Excel mode: ';' separator (German Excel), UTF-8 BOM, and a leading
// apostrophe on cells that Excel would otherwise run as a formula.
export function csvCell(v, excel = false) {
  let s = cellText(v);
  if (excel && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",;\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function toCsv(rows, columns, { excel = false } = {}) {
  const sep = excel ? ';' : ',';
  const out = [columns.map(([, label]) => csvCell(label, excel)).join(sep)];
  for (const row of rows) out.push(columns.map(([key]) => csvCell(row[key], excel)).join(sep));
  return (excel ? '﻿' : '') + out.join('\r\n') + '\r\n';
}

export function toJson(rows) {
  return JSON.stringify(rows, null, 2);
}

export function toTxt(lines) {
  return lines.map((l) => cellText(l).replace(/[\r\n]+/g, ' ')).join('\r\n') + (lines.length ? '\r\n' : '');
}

function iso(ts) {
  return ts ? new Date(ts).toISOString() : '';
}

// Flattens a stored result (incl. extracted page fields) into one export row.
export function flattenResult(r) {
  const row = {
    url: r.url || '',
    display: r.url ? '' : (r.display || ''),
    title: r.title,
    company: resolveCompany(r).company,
    companySource: resolveCompany(r).source,
    source: SOURCE_LABELS[sourceType(r)],
    domain: r.domain,
    snippet: r.snippet,
    query: r.query,
    dorkIds: r.dorkIds,
    seenCount: r.seenCount,
    engine: r.engine,
    page: r.page != null ? r.page + 1 : '',
    rank: r.rank,
    capturedAt: iso(r.capturedAt),
    enrich: r.enrich,
  };
  for (const [k, v] of Object.entries(r.extracted || {})) row['x_' + k] = v;
  return row;
}

// Column list = fixed columns + every extracted field that appears.
export function columnsFor(rows) {
  const extra = new Set();
  for (const r of rows) for (const k of Object.keys(r)) if (k.startsWith('x_')) extra.add(k);
  return [...RESULT_COLUMNS, ...[...extra].sort().map((k) => [k, k.slice(2)])];
}

// One row per company: how many ads, their titles and links. Results without
// a known company (job-board pages) are left out.
export function companySummary(results) {
  const map = new Map();
  for (const r of results) {
    const { company } = resolveCompany(r);
    if (!company) continue;
    const key = company.toLowerCase();
    const e = map.get(key) || { company, ads: 0, titles: [], links: [], domains: new Set() };
    e.ads++;
    if (r.title && e.titles.length < 10) e.titles.push(r.title);
    if (r.url && e.links.length < 10) e.links.push(r.url);
    if (r.domain) e.domains.add(r.domain);
    map.set(key, e);
  }
  return [...map.values()]
    .map((e) => ({ company: e.company, ads: e.ads, domains: [...e.domains].join(' | '), titles: e.titles.join(' | '), links: e.links.join(' | ') }))
    .sort((a, b) => b.ads - a.ads || a.company.localeCompare(b.company));
}
export const COMPANY_COLUMNS = [['company', 'Company'], ['ads', 'Ads found'], ['domains', 'Domains'], ['titles', 'Job titles'], ['links', 'Links']];
