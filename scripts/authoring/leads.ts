#!/usr/bin/env node
/**
 * Where a second source for an About claim is likely to be.
 *
 * A claim cited to Wikipedia alone usually has a footnote in the article it
 * came from: a book, a newspaper, a registry entry. Following that footnote is
 * faster and far more often successful than searching for the dish again. For
 * each claim this prints the nearest sentences of the article, the sources
 * those sentences cite, and the same article in other languages.
 *
 * A lead is not a citation. Open it and confirm it states the claim.
 *
 * Usage: node scripts/authoring/leads.ts <out-dir> <slug> [<slug> …]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const UA = 'XefyImagePipeline/0.1 (https://github.com/kiarashfa/Xefy; static recipe reference)';

const STOP = new Set(
  'the and for was were are from with that this its into than their they has have had more one also but not which been'.split(
    ' ',
  ),
);

const tokens = (text: string) =>
  new Set(
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );

const strip = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&#91;\d+&#93;|\[\d+\]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&[#a-z0-9]+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function api(origin: string, params: Record<string, string>): Promise<any> {
  const url = new URL(`${origin}/w/api.php`);
  for (const [k, v] of Object.entries({ format: 'json', formatversion: '2', ...params }))
    url.searchParams.set(k, v);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, attempt ? 10000 * attempt : 1000));
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (res.ok) return res.json();
    if (res.status !== 429) break;
  }
  return null;
}

interface Article {
  sentences: { text: string; words: Set<string>; notes: string[] }[];
  notes: Map<string, { links: string[]; text: string }>;
  languages: string[];
}

const cache = new Map<string, Article | null>();

async function article(address: string): Promise<Article | null> {
  if (cache.has(address)) return cache.get(address)!;
  const url = new URL(address);
  const title = decodeURIComponent(url.pathname.split('/wiki/')[1] ?? '');
  const data = await api(url.origin, {
    action: 'parse',
    page: title,
    prop: 'text|langlinks',
    redirects: '1',
  });
  if (!data?.parse) {
    cache.set(address, null);
    return null;
  }
  const html = String(data.parse.text).replace(/&#95;/g, '_');

  const notes: Article['notes'] = new Map();
  for (const match of html.matchAll(/<li id="(cite_note-[^"]+)"[\s\S]*?<\/li>/g)) {
    let body = match[0];
    // A short footnote ("Smith 2001, p. 4") points at the full entry lower down.
    const short = body.match(/href="#(CITEREF[^"]+)"/)?.[1];
    if (short) {
      const at = html.indexOf(`id="${short}"`);
      if (at >= 0) body += html.slice(at, html.indexOf('</cite>', at));
    }
    const links = [...body.matchAll(/href="(https?:[^"]+)"/g)]
      .map((m) => m[1]!.replace(/&amp;/g, '&'))
      .filter((l) => !/wikipedia\.org|wikidata\.org|wikimedia\.org/.test(l));
    notes.set(match[1]!, { links: [...new Set(links)], text: strip(body).slice(0, 220) });
  }

  const sentences: Article['sentences'] = [];
  for (const block of html.matchAll(/<(p|li|td)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    if (block[2]!.includes('mw-cite-backlink')) continue;
    for (const part of block[2]!.split(/(?<=[.!?](?:<sup[\s\S]*?<\/sup>)*)\s+(?=[A-Z<])/)) {
      const cited = [...part.matchAll(/href="#(cite_note-[^"]+)"/g)].map((m) => m[1]!);
      const text = strip(part);
      if (text.length > 30) sentences.push({ text, words: tokens(text), notes: cited });
    }
  }

  const languages = (data.parse.langlinks ?? []).map(
    (l: { lang: string; url: string }) => `${l.lang}: ${l.url}`,
  );
  const result = { sentences, notes, languages };
  cache.set(address, result);
  return result;
}

async function leads(slug: string): Promise<string> {
  const source = await readFile(`src/content/recipes/${slug}/about.mdx`, 'utf8');
  const [, front = '', body = ''] = source.split(/^---\s*$/m);
  const sources = [...front.matchAll(/- id: (\S+)[\s\S]*?url: (\S+)/g)].map((m) => ({
    id: m[1]!,
    url: m[2]!.replace(/["']/g, ''),
  }));
  const wiki = new Map(
    sources.filter((s) => s.url.includes('wikipedia.org')).map((s) => [s.id, s.url]),
  );

  const out = [`# ${slug}`];
  let previous = 0;
  const languages = new Set<string>();
  for (const run of body.matchAll(/(?:<Cite\b[^>]*?\/?>[\s.,;:]*)+/g)) {
    const refs = [...run[0].matchAll(/ref="([^"]+)"/g)].map((m) => m[1]!);
    const segment = body.slice(previous, run.index).replace(/\s+/g, ' ').trim();
    previous = run.index + run[0].length;
    if (!refs.every((r) => wiki.has(r))) continue;

    const claim = segment
      .split(/(?<=[.!?]) /)
      .slice(-2)
      .join(' ');
    out.push(`\n## ${claim}`);
    for (const ref of refs) {
      const found = await article(wiki.get(ref)!);
      if (!found) {
        out.push(`- could not read ${wiki.get(ref)}`);
        continue;
      }
      found.languages
        .filter((l) => /^(fr|it|es|ja|ko|zh|tr|ar|de|pt|th|vi|fa|ru|hi|ka|el):/.test(l))
        .forEach((l) => languages.add(l));
      const wanted = tokens(claim);
      const best = found.sentences
        .map((s) => ({
          s,
          score: [...wanted].filter((w) => s.words.has(w)).length / (wanted.size || 1),
        }))
        .filter((x) => x.score >= 0.18)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
      if (best.length === 0) out.push('- no matching sentence in the English article');
      for (const { s } of best) {
        out.push(`- article: "${s.text.slice(0, 220)}"`);
        for (const id of s.notes) {
          const note = found.notes.get(id);
          if (note) out.push(`  - cites: ${note.links.slice(0, 2).join(' ') || note.text}`);
        }
      }
    }
  }
  if (languages.size) out.push(`\nOther languages:\n${[...languages].join('\n')}`);
  return out.join('\n') + '\n';
}

const [dir, ...slugs] = process.argv.slice(2);
if (!dir || slugs.length === 0) {
  console.error('usage: node scripts/authoring/leads.ts <out-dir> <slug> [<slug> …]');
  process.exit(1);
}
await mkdir(dir, { recursive: true });
for (const slug of slugs) {
  await writeFile(path.join(dir, `${slug}.md`), await leads(slug));
  console.log(slug);
}
