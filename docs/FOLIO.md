# Consuming the archive from folio-v2

This document is for the portfolio side. The archive repo does not require any changes to `folio-v2`; when you are ready, these are the integration points.

## 1. The endpoint

After the archive is deployed to GitHub Pages:

```
https://abhinavflac.github.io/single-html/manifest.json
```

The manifest is static JSON, regenerated and committed whenever an entry changes. It is safe to cache for minutes to hours.

If you set `baseUrl` in the archive's `site.config.json`, every `url` / `viewerUrl` field is absolute. If you leave it empty, those fields are relative — resolve them against the manifest URL:

```ts
export function resolveFromManifest(manifestUrl: string, relativeOrAbsolute: string) {
  return new URL(relativeOrAbsolute, manifestUrl).toString();
}
```

## 2. Shape

```ts
export type EntryKind =
  | 'site'
  | 'experience'
  | 'film'
  | 'artwork'
  | 'tool'
  | 'demo'
  | 'other';

export type SingleHtmlEntry = {
  slug: string;
  title: string;
  summary: string;
  model: {
    name: string;
    vendor?: string;
    version?: string;
    url?: string;
  };
  kind: EntryKind;
  tags: string[];
  tech: string[];
  createdAt: string;          // YYYY-MM-DD
  featured: boolean;
  order?: number;
  entry: string;              // usually "index.html"
  cover: string | null;
  live: string | null;        // external host, if the file is too big for GitHub
  series: string | null;
  variant: string | null;
  prompt?: string;
  notes?: string;
  sourceFile?: string;
  path: string;               // "entries/<slug>/index.html"
  viewerPath: string;         // "viewer.html?slug=<slug>"
  url: string;                // absolute if baseUrl is set
  viewerUrl: string;
  sizeBytes: number;
};

export type SingleHtmlManifest = {
  schemaVersion: 1;
  generatedAt: string;
  site: {
    title: string;
    tagline?: string;
    description?: string;
    author?: string;
    repoUrl?: string;
    baseUrl?: string;
  };
  count: number;
  entries: SingleHtmlEntry[];
};
```

Order in the manifest is already curated: manual `order`, then `featured`, then newest. The gallery preserves that as its default sort.

## 3. Fetching

In a Next.js server component or route handler:

```ts
const ARCHIVE_MANIFEST =
  process.env.SINGLE_HTML_MANIFEST ??
  'https://abhinavflac.github.io/single-html/manifest.json';

export async function getArchive(): Promise<SingleHtmlManifest> {
  const response = await fetch(ARCHIVE_MANIFEST, {
    next: { revalidate: 3600 },
    headers: { accept: 'application/json' }
  });
  if (!response.ok) {
    throw new Error(`single-html manifest failed: ${response.status}`);
  }
  return response.json();
}
```

Notes:

- GitHub Pages serves static files and generally allows cross-origin reads. If your environment blocks it, proxy the request through the archive's own GitHub route in `folio-v2` (`src/app/api/github/[...path]/route.ts`) or copy the manifest at build time.
- Do not fetch this in a client component on every render. Read it once on the server and pass entries down.
- `generatedAt` is useful as a cache tag or as an "archive updated" timestamp.
- `draft: true` entries are excluded by the archive build, so everything in the manifest is publishable.

## 4. Embedding a piece

Recommended: embed the archive **viewer**, not the raw file. The viewer handles the full-bleed layout, loading state, file-size warning, and `?embed=1` chrome-less mode.

```tsx
type ArchiveEmbedProps = {
  entry: SingleHtmlEntry;
  base: string; // e.g. "https://abhinavflac.github.io/single-html/"
};

export function ArchiveEmbed({ entry, base }: ArchiveEmbedProps) {
  const src = `${base.replace(/\/$/, '')}/viewer.html?slug=${encodeURIComponent(entry.slug)}&embed=1`;

  return (
    <div className="archive-embed" style={{ position: 'relative', aspectRatio: '16 / 9' }}>
      <iframe
        src={src}
        title={entry.title}
        loading="lazy"
        allow="autoplay; fullscreen; gamepad; accelerometer; gyroscope; xr-spatial-tracking"
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
      />
    </div>
  );
}
```

Why the viewer:

- adds the `sandbox` boundary around untrusted-ish model output;
- keeps portfolio CSS/JS isolated from the piece;
- gives a consistent loading treatment for giant files;
- gives you a stable embed URL independent of whether the file is local or externally hosted (`live`).

If you embed `entry.live` directly, your iframe needs its own `sandbox` and `allow` policy, because externally hosted pages may differ.

## 5. Lazy mounting (important for large files)

Several works are tens of megabytes. Do **not** mount every iframe on the projects page. Render a poster/card, then mount on click or when it scrolls into view.

```tsx
'use client';

import { useEffect, useRef, useState } from 'react';
import type { SingleHtmlEntry } from '@/types/single-html';

export function LazyArchiveEmbed({
  entry,
  base
}: {
  entry: SingleHtmlEntry;
  base: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    if (mounted || !hostRef.current) return;
    const observer = new IntersectionObserver(
      ([item]) => {
        if (item.isIntersecting) {
          setMounted(true);
          observer.disconnect();
        }
      },
      { rootMargin: '600px' }
    );
    observer.observe(hostRef.current);
    return () => observer.disconnect();
  }, [mounted]);

  const size = entry.sizeBytes / (1024 * 1024);
  const src = `${base.replace(/\/$/, '')}/viewer.html?slug=${encodeURIComponent(entry.slug)}&embed=1`;

  return (
    <div ref={hostRef} className="archive-embed" style={{ position: 'relative', aspectRatio: '16 / 9' }}>
      {mounted ? (
        <iframe
          src={src}
          title={entry.title}
          allow="autoplay; fullscreen; gamepad"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', border: 0 }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setMounted(true)}
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
        >
          Open {entry.title}
          {size >= 10 ? ` — ${size.toFixed(0)} MB` : ''}
        </button>
      )}
    </div>
  );
}
```

For files above ~25 MB, consider an explicit "Play" gate even when in view. The archive itself does this by showing the file size in the viewer loader.

## 6. Mapping into the portfolio's project cards

A natural mapping for `src/content/work` or `WorkMagazine`:

| Archive field | Portfolio use |
| --- | --- |
| `title` | card title |
| `summary` | card description |
| `model.name` + `model.vendor` | "made with" line |
| `kind` | badge / filter |
| `tags` | stack chips |
| `createdAt` | date label |
| `cover` or procedural gradient | card art |
| `viewerUrl` | live demo link / iframe |
| `url` | "open raw file" link |
| `prompt` | case-study "prompt" block |
| `sizeBytes` | warning for heavy embeds |

Suggested filter UI: model, kind, and "featured only" — the manifest already carries all three.

## 7. Cache busting

`manifest.json` is fetched fresh (or per your revalidate window). Entry files are immutable in practice: a changed work should get a **new slug** or a **new `variant`**. If you need to force-refresh a single iframe, append `&v=<generatedAt>` to the viewer URL — the viewer ignores unknown params.

## 8. Security posture

- Archive entries are your own generated files, but treat them as third-party code: sandbox them.
- The viewer applies `sandbox="allow-scripts allow-same-origin …"` so localStorage and canvas work. That combination means a same-origin entry could escape the sandbox; if you ever accept outside submissions, host entries on a separate origin (e.g. `single-html.example.com`) so `allow-same-origin` does not share your main site's origin.
- Never inject entry HTML into `folio-v2` with `dangerouslySetInnerHTML`. Use an iframe.
- The manifest is data only. Render it through React escaping, not `innerHTML`.

## 9. Optional: project metadata sync

If you want the archive to appear as individual "work" items, a small server-side mapping is enough — no database:

```ts
const archive = await getArchive();

const liveWorks = archive.entries
  .filter((entry) => entry.featured)
  .map((entry) => ({
    slug: `single-html-${entry.slug}`,
    title: entry.title,
    description: entry.summary,
    date: entry.createdAt,
    stack: entry.tech,
    href: entry.viewerUrl,
    embed: entry.viewerUrl + '&embed=1'
  }));
```

That keeps `folio-v2` as the curated layer and the archive as the raw, ever-growing layer.
