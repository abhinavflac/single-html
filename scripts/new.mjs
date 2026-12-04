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
  inferKind,
  inferModel,
  parseArgs,
  readHead,
  listEntryDirs,
  scanTech,
  slugify,
  todayISO,
  uniqueSlug,
  writeJson
} from './lib.mjs';
import { buildManifest } from './build-manifest.mjs';

const STARTER = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{TITLE}}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    background:
      radial-gradient(circle at 30% 20%, #1d2a24, transparent 55%),
      radial-gradient(circle at 75% 80%, #33241c, transparent 50%),
      #0a0a0b;
    color: #efe9dc;
    font-family: ui-serif, Georgia, "Times New Roman", serif;
    overflow: hidden;
  }
  main { max-width: 46rem; padding: 2rem; }
  p.kicker {
    margin: 0 0 1.25rem;
    font: 0.7rem/1.4 ui-monospace, "SF Mono", Consolas, monospace;
    letter-spacing: 0.24em;
    text-transform: uppercase;
    color: #c7a86b;
  }
  h1 {
    margin: 0;
    font-size: clamp(2.4rem, 7vw, 5.5rem);
    font-weight: 400;
    line-height: 0.98;
    letter-spacing: -0.03em;
  }
  p.note {
    margin: 1.75rem 0 0;
    max-width: 32rem;
    color: #a9a49a;
    line-height: 1.6;
  }
  .grain {
    position: fixed;
    inset: -50%;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.05'/%3E%3C/svg%3E");
    pointer-events: none;
  }
</style>
</head>
<body>
<div class="grain"></div>
<main>
  <p class="kicker">{{MODEL}}</p>
  <h1>{{TITLE}}</h1>
  <p class="note">A single HTML file. Replace this canvas with the piece.</p>
</main>
</body>
</html>
`;

function usage() {
  console.log(`
Create a new entry
------------------
npm run new -- --title "My piece" --model "Claude Opus 4.5" [options]

Options:
  --title <text>        Display title
  --slug <kebab-case>   Folder name (defaults to a slug of the title)
  --model <name>        Model that made it
  --vendor <name>       Model vendor
  --kind <kind>         site | experience | film | artwork | tool | demo | other
  --summary <text>      One-line description
  --tags <a,b,c>        Subject tags
  --tech <a,b,c>        Implementation tags
  --date <YYYY-MM-DD>   Defaults to today (or the source file's date)
  --prompt <text>       Prompt used
  --from <file.html>    Copy an existing HTML file into the entry
  --featured            Pin it near the top
  --draft               Keep it out of the public manifest
  --order <number>      Manual sort weight, lower first
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const from = typeof args.from === 'string' ? path.resolve(args.from) : null;
  let title = typeof args.title === 'string' ? cleanText(args.title) : '';
  let summary = typeof args.summary === 'string' ? cleanText(args.summary) : '';
  let tech = csv(args.tech);
  let sourceHead = '';

  if (from) {
    if (!(await exists(from))) throw new Error(`Source file not found: ${from}`);
    const stat = await fs.stat(from);
    sourceHead = await readHead(from);
    if (!title) title = extractTitle(sourceHead) ?? '';
    if (!summary) summary = extractDescription(sourceHead) ?? '';
    if (!tech.length) tech = await scanTech(from);
    if (!title) title = path.basename(from, path.extname(from)).replace(/[-_]+/g, ' ');
  }

  if (!title) {
    usage();
    throw new Error('A title is required (--title) unless the source file has a <title>.');
  }

  const taken = new Set(await listEntryDirs());
  const baseSlug = slugify(typeof args.slug === 'string' ? args.slug : title);
  const slug = uniqueSlug(baseSlug, taken);
  const dir = path.join(ENTRIES_DIR, slug);

  const inferredModel = inferModel(`${path.basename(from ?? '')} ${title}`);
  const modelName = typeof args.model === 'string' ? args.model : inferredModel?.name ?? 'Unknown model';
  const vendor = typeof args.vendor === 'string' ? args.vendor : inferModel(modelName)?.vendor;
  const kind =
    typeof args.kind === 'string' ? args.kind : inferKind({ title, tech, summary });
  const createdAt =
    typeof args.date === 'string'
      ? args.date
      : from
        ? fileDateISO(await fs.stat(from))
        : todayISO();

  if (modelName === 'Unknown model') {
    console.log('warning: no --model given, entry will say "Unknown model".');
  }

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
    ...(args.order !== undefined ? { order: Number(args.order) } : {}),
    ...(args.draft ? { draft: true } : {}),
    entry: 'index.html',
    ...(from ? { sourceFile: path.basename(from) } : {}),
    ...(typeof args.notes === 'string' ? { notes: args.notes } : {})
  };

  await fs.mkdir(dir, { recursive: true });

  if (from) {
    await fs.copyFile(from, path.join(dir, 'index.html'));
  } else {
    const html = STARTER.replaceAll('{{TITLE}}', () => title).replaceAll('{{MODEL}}', () => modelName);
    await fs.writeFile(path.join(dir, 'index.html'), html, 'utf8');
  }

  await writeJson(path.join(dir, 'meta.json'), meta);
  await buildManifest();

  console.log(`Created entries/${slug}/ (${kind}, ${modelName}, ${createdAt}).`);
  console.log(`Preview: npm run serve  →  http://localhost:4173/viewer.html?slug=${slug}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
