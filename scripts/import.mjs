import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  ENTRIES_DIR,
  cleanText,
  csv,
  exists,
  extractDescription,
  extractTitle,
  fileDateISO,
  humanSize,
  inferKind,
  inferModel,
  listEntryDirs,
  parseArgs,
  readHead,
  readJsonIfExists,
  scanTech,
  sha256,
  slugify,
  titleFromFilename,
  uniqueSlug,
  walkHtml,
  writeJson
} from './lib.mjs';
import { buildManifest } from './build-manifest.mjs';

function usage() {
  console.log(`
Import one or more HTML files
-----------------------------
npm run import -- <file-or-folder> [more...] [options]

Options:
  --model <name>        Model that made them (otherwise guessed from filenames)
  --vendor <name>       Model vendor
  --kind <kind>         Force a kind: site | experience | film | artwork | tool | demo | other
  --tags <a,b,c>        Apply tags to every imported file
  --date <YYYY-MM-DD>   Override the date (defaults to each file's modified date)
  --summary <text>      Override the summary (single file only)
  --prompt <text>       Prompt used (applied to every imported file)
  --featured            Pin every imported file
  --slug <name>         Force a slug (single file only)
  --dry-run             Print what would happen without writing
  --force               Import even if the exact file already exists
`);
}

async function existingHashes() {
  const map = new Map();
  const slugs = await listEntryDirs();
  for (const slug of slugs) {
    const meta = await readJsonIfExists(path.join(ENTRIES_DIR, slug, 'meta.json'));
    const entry = meta?.entry ?? 'index.html';
    const file = path.join(ENTRIES_DIR, slug, entry);
    if (await exists(file)) {
      map.set(await sha256(file), slug);
    }
  }
  return map;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h || !args._.length) {
    usage();
    return;
  }

  const sources = [];
  for (const input of args._) {
    const resolved = path.resolve(input);
    if (!(await exists(resolved))) {
      console.log(`skip: ${input} does not exist`);
      continue;
    }
    const stat = await fs.stat(resolved);
    if (stat.isDirectory()) {
      sources.push(...(await walkHtml(resolved)));
    } else if (/\.html?$/i.test(resolved)) {
      sources.push(resolved);
    } else {
      console.log(`skip: ${input} is not an HTML file`);
    }
  }

  if (!sources.length) {
    console.log('Nothing to import.');
    return;
  }

  if (sources.length > 1 && typeof args.slug === 'string') {
    throw new Error('--slug can only be used when importing a single file.');
  }

  const dryRun = Boolean(args['dry-run']);
  const force = Boolean(args.force);
  const taken = new Set(await listEntryDirs());
  const hashes = await existingHashes();
  const imported = [];
  const skipped = [];

  for (const source of sources) {
    const stat = await fs.stat(source);
    const sourceName = path.basename(source);

    if (stat.size > 100 * 1024 * 1024) {
      skipped.push(`${sourceName} (${humanSize(stat.size)} — over GitHub's 100 MB limit)`);
      continue;
    }

    const hash = await sha256(source);
    if (hashes.has(hash) && !force) {
      skipped.push(`${sourceName} (duplicate of ${hashes.get(hash)})`);
      continue;
    }

    const head = await readHead(source);
    let title = extractTitle(head) ?? '';
    if (!title || /^(index|untitled|document|home)(\s*\(\d+\))?$/i.test(title)) {
      title = titleFromFilename(source);
    }
    title = cleanText(title);

    const tech = await scanTech(source);
    let summary = extractDescription(head) ?? '';
    if (typeof args.summary === 'string' && sources.length === 1) summary = cleanText(args.summary);
    summary = summary.slice(0, 320);

    const modelName =
      typeof args.model === 'string'
        ? args.model
        : inferModel(sourceName)?.name ?? 'Unknown model';
    const vendor =
      typeof args.vendor === 'string'
        ? args.vendor
        : inferModel(modelName)?.vendor;
    const kind =
      typeof args.kind === 'string'
        ? args.kind
        : inferKind({ title, tech, summary });
    const createdAt =
      typeof args.date === 'string' ? args.date : fileDateISO(stat);

    const baseSlug = slugify(
      sources.length === 1 && typeof args.slug === 'string' ? args.slug : title
    );
    const slug = uniqueSlug(baseSlug, taken);
    const meta = {
      title,
      slug,
      summary,
      createdAt,
      model: { name: modelName, ...(vendor ? { vendor } : {}) },
      ...(typeof args.prompt === 'string' ? { prompt: args.prompt } : {}),
      kind,
      tags: csv(args.tags),
      tech,
      featured: Boolean(args.featured),
      entry: 'index.html',
      sourceFile: sourceName
    };

    console.log(
      `${dryRun ? 'would import' : 'importing'} ${sourceName}  →  entries/${slug}/  (${kind}, ${modelName}, ${humanSize(stat.size)})`
    );

    if (!dryRun) {
      const dir = path.join(ENTRIES_DIR, slug);
      await fs.mkdir(dir, { recursive: true });
      await fs.copyFile(source, path.join(dir, 'index.html'));
      await writeJson(path.join(dir, 'meta.json'), meta);
      hashes.set(hash, slug);
    }

    imported.push(slug);
  }

  if (!dryRun && imported.length) {
    const { count } = await buildManifest();
    console.log(`\nManifest rebuilt — ${count} ${count === 1 ? 'entry' : 'entries'}.`);
  }

  if (skipped.length) {
    console.log('\nSkipped:');
    for (const item of skipped) console.log(`  - ${item}`);
  }

  console.log(`\n${dryRun ? 'Planned' : 'Imported'} ${imported.length} of ${sources.length}.`);
  if (imported.length) {
    console.log('Review the generated meta.json files, then: npm run build && npm run serve');
  }
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
