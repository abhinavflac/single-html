import {
  formatDate,
  humanSize,
  isMain,
  listEntryDirs,
  validateEntry
} from './lib.mjs';

async function main() {
  const slugs = await listEntryDirs();
  if (!slugs.length) {
    console.log('No entries yet. Add one with: npm run new -- --title "My piece" --model "Model Name"');
    return;
  }

  let errors = 0;
  let warnings = 0;
  const titles = new Map();

  for (const slug of slugs) {
    const result = await validateEntry(slug);
    const { meta, errors: issues, warnings: notes, sizeBytes, entryFile } = result;

    if (meta?.title) {
      const key = meta.title.toLowerCase();
      if (titles.has(key)) {
        notes.push(`duplicate title with "${titles.get(key)}"`);
      } else {
        titles.set(key, slug);
      }
    }

    const label = meta?.title ?? slug;
    const detail = meta
      ? `${meta.kind} · ${meta.model?.name ?? 'unknown model'} · ${humanSize(sizeBytes)} · ${formatDate(meta.createdAt)}`
      : entryFile ?? 'no entry';

    if (issues.length) {
      errors += issues.length;
      console.log(`FAIL  ${slug}`);
      console.log(`      ${label}`);
      for (const issue of issues) console.log(`      error: ${issue}`);
    } else {
      console.log(`OK    ${slug}`);
      console.log(`      ${label}`);
      console.log(`      ${detail}`);
    }

    for (const note of notes) {
      warnings += 1;
      console.log(`      warning: ${note}`);
    }
  }

  console.log('');
  console.log(`${slugs.length} ${slugs.length === 1 ? 'entry' : 'entries'} checked — ${errors} errors, ${warnings} warnings.`);

  if (errors) process.exit(1);
}

if (isMain(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
