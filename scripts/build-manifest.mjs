import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  ENTRIES_DIR,
  MANIFEST_PATH,
  ROOT,
  isMain,
  listEntryDirs,
  parseArgs,
  readJsonIfExists,
  validateEntry,
  writeJson
} from './lib.mjs';

const DEFAULT_SITE = {
  title: 'Single HTML',
  tagline: 'One file. One world.',
  description: 'A living archive of single-file websites, films, experiments and worlds.',
  author: '',
  repoUrl: '',
  baseUrl: ''
};

export async function buildManifest({ includeDrafts = false, check = false } = {}) {
  const siteConfig = (await readJsonIfExists(path.join(ROOT, 'site.config.json'))) ?? {};
  const site = {
    ...DEFAULT_SITE,
    ...siteConfig,
    baseUrl: siteConfig.baseUrl ? String(siteConfig.baseUrl).replace(/\/+$/, '') + '/' : ''
  };

  const slugs = await listEntryDirs();
  const entries = [];
  const errors = [];

  for (const slug of slugs) {
    const result = await validateEntry(slug);
    if (result.meta?.draft && !includeDrafts) continue;
    if (result.errors.length) {
      errors.push(...result.errors.map((error) => `entries/${slug}: ${error}`));
      continue;
    }

    const { meta, sizeBytes, entryFile } = result;
    const entryPath = `entries/${slug}/${entryFile.split(path.sep).join('/')}`;
    const viewerPath = `viewer.html?slug=${encodeURIComponent(slug)}`;

    entries.push({
      slug,
      title: meta.title,
      summary: meta.summary ?? '',
      model: meta.model,
      kind: meta.kind,
      tags: meta.tags ?? [],
      tech: meta.tech ?? [],
      createdAt: meta.createdAt,
      featured: Boolean(meta.featured),
      ...(meta.order !== undefined ? { order: meta.order } : {}),
      entry: entryFile,
      cover: meta.cover ?? null,
      live: meta.live ?? null,
      series: meta.series ?? null,
      variant: meta.variant ?? null,
      ...(meta.prompt ? { prompt: meta.prompt } : {}),
      ...(meta.notes ? { notes: meta.notes } : {}),
      ...(meta.sourceFile ? { sourceFile: meta.sourceFile } : {}),
      path: entryPath,
      viewerPath,
      url: `${site.baseUrl}${entryPath}`,
      viewerUrl: `${site.baseUrl}${viewerPath}`,
      sizeBytes
    });
  }

  if (errors.length) {
    const message = ['Manifest build failed:', ...errors.map((error) => `  - ${error}`)].join('\n');
    throw new Error(message);
  }

  entries.sort((a, b) => {
    const orderA = a.order ?? Number.POSITIVE_INFINITY;
    const orderB = b.order ?? Number.POSITIVE_INFINITY;
    if (orderA !== orderB) return orderA - orderB;
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    const titleA = a.title.toLowerCase();
    const titleB = b.title.toLowerCase();
    return titleA < titleB ? -1 : titleA > titleB ? 1 : 0;
  });

  const previous = await readJsonIfExists(MANIFEST_PATH);
  const payload = {
    schemaVersion: 1,
    site,
    count: entries.length,
    entries
  };

  const previousBody = previous ? { ...previous } : null;
  if (previousBody) delete previousBody.generatedAt;
  const unchanged = previousBody ? isDeepStrictEqual(previousBody, payload) : false;

  if (check) {
    if (!unchanged) {
      throw new Error('manifest.json is out of date. Run: npm run build');
    }
    return { changed: false, count: entries.length };
  }

  const generatedAt = unchanged ? previous.generatedAt : new Date().toISOString();
  await writeJson(MANIFEST_PATH, { schemaVersion: 1, generatedAt, ...payload });
  return { changed: !unchanged, count: entries.length };
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  try {
    const { changed, count } = await buildManifest({
      includeDrafts: Boolean(args['include-drafts']),
      check: Boolean(args.check)
    });
    if (args.check) {
      console.log(`manifest.json is current (${count} ${count === 1 ? 'entry' : 'entries'}).`);
    } else {
      console.log(`${changed ? 'Updated' : 'No change:'} manifest.json (${count} ${count === 1 ? 'entry' : 'entries'}).`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
