import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ENTRIES_DIR = path.join(ROOT, 'entries');
export const MANIFEST_PATH = path.join(ROOT, 'manifest.json');

export const KINDS = ['site', 'experience', 'film', 'artwork', 'tool', 'demo', 'other'];

export const KIND_LABELS = {
  site: 'Site',
  experience: 'Experience',
  film: 'Film',
  artwork: 'Artwork',
  tool: 'Tool',
  demo: 'Demo',
  other: 'Other'
};

export async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function readJson(file) {
  const raw = await fs.readFile(file, 'utf8');
  return JSON.parse(raw);
}

export async function readJsonIfExists(file) {
  try {
    return await readJson(file);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

export function slugify(input, fallback = 'entry') {
  const slug = String(input ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return slug || fallback;
}

export function titleFromFilename(file) {
  const base = path.basename(file, path.extname(file));
  const cleaned = base
    .replace(/\(\d+\)/g, ' ')
    .replace(/[_]+/g, ' ')
    .replace(/-+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Untitled';
  return cleaned.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export function decodeEntities(text) {
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '\u2014',
    ndash: '\u2013',
    hellip: '\u2026',
    rsquo: '\u2019',
    lsquo: '\u2018',
    ldquo: '\u201c',
    rdquo: '\u201d'
  };
  return String(text)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name) => named[name.toLowerCase()] ?? m);
}

const MOJIBAKE = [
  ['\u00e2\u20ac\u201d', '\u2014'],
  ['\u00e2\u20ac\u201c', '\u2013'],
  ['\u00e2\u20ac\u2122', '\u2019'],
  ['\u00e2\u20ac\u02dc', '\u2018'],
  ['\u00e2\u20ac\u0153', '\u201c'],
  ['\u00e2\u20ac\u009d', '\u201d'],
  ['\u00e2\u20ac\u00a6', '\u2026'],
  ['\u00c2\u00a0', ' '],
  ['\u00c2', '']
];

export function cleanText(text) {
  let value = decodeEntities(String(text));
  for (const [from, to] of MOJIBAKE) {
    value = value.split(from).join(to);
  }
  return value
    .replace(/\uFFFD\??["\u201d]?/g, '\u2014')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function readHead(file, bytes = 262144) {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

export function extractTitle(head) {
  const match = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? cleanText(match[1]) : null;
}

export function extractDescription(head) {
  const patterns = [
    /<meta[^>]+(?:name|property)=["'](?:description|og:description|twitter:description)["'][^>]*content=["']([^"']*)["'][^>]*>/i,
    /<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["'](?:description|og:description|twitter:description)["'][^>]*>/i
  ];
  for (const pattern of patterns) {
    const match = head.match(pattern);
    if (match) return cleanText(match[1]);
  }
  return null;
}

const TECH_PATTERNS = [
  ['three.js', /three\.module|\bTHREE\b|WebGLRenderer|isShaderMaterial|PerspectiveCamera|BufferGeometry|OrbitControls/i],
  ['webgl', /getContext\(\s*['"]webgl|webgl2|WebGLRenderingContext/i],
  ['webgpu', /navigator\.gpu|requestAdapter\(/i],
  ['shaders', /ShaderMaterial|fragmentShader|vertexShader|#version 300 es|precision (?:highp|mediump) float/i],
  ['canvas', /<canvas|getContext\(/i],
  ['gsap', /\bgsap\b|ScrollTrigger/i],
  ['anime.js', /anime(?:js)?\.min|anime\(/i],
  ['p5.js', /\bp5\.js\b|new\s+p5\s*\(/i],
  ['pixi.js', /\bpixi\b/i],
  ['audio', /<audio[\s>]|new Audio\(/i],
  ['embedded-video', /<video[\s>]/i],
  ['base64', /atob\(/i],
  ['svg', /<svg/i],
  ['css-3d', /transform-style:\s*preserve-3d/i],
  ['web-audio', /createOscillator|createGain/i],
  ['wasm', /WebAssembly|\.wasm\b/i],
  ['tailwind', /tailwind(?:css)?/i],
  ['react', /react(?:dom)?(?:\.production|\.development)?(?:\.min)?\.js|createRoot\(/i]
];

export async function scanTech(file) {
  const found = new Set();
  const stream = createReadStream(file, { encoding: 'utf8', highWaterMark: 1024 * 1024 });
  let tail = '';
  for await (const chunk of stream) {
    const text = tail + chunk;
    for (const [name, pattern] of TECH_PATTERNS) {
      if (!found.has(name) && pattern.test(text)) found.add(name);
    }
    if (found.size === TECH_PATTERNS.length) {
      stream.destroy();
      break;
    }
    tail = text.slice(-4096);
  }
  return [...found];
}

const MODEL_PATTERNS = [
  [/minimax/i, 'MiniMax'],
  [/gemini|bard/i, 'Google Gemini'],
  [/claude|opus|sonnet|haiku/i, 'Anthropic Claude'],
  [/chatgpt|\bgpt[-_ ]?[0-9o]|openai/i, 'OpenAI GPT'],
  [/deepseek/i, 'DeepSeek'],
  [/grok/i, 'xAI Grok'],
  [/qwen|tongyi/i, 'Alibaba Qwen'],
  [/kimi|moonshot/i, 'Moonshot Kimi'],
  [/llama|meta ai/i, 'Meta Llama'],
  [/mistral|codestral/i, 'Mistral'],
  [/\bglm\b|chatglm|zhipu/i, 'Zhipu GLM'],
  [/copilot/i, 'GitHub Copilot'],
  [/\bv0\b/i, 'Vercel v0']
];

export function inferModel(text) {
  const haystack = String(text ?? '');
  for (const [pattern, name] of MODEL_PATTERNS) {
    if (pattern.test(haystack)) {
      const vendor = {
        MiniMax: 'MiniMax',
        'Google Gemini': 'Google',
        'Anthropic Claude': 'Anthropic',
        'OpenAI GPT': 'OpenAI',
        DeepSeek: 'DeepSeek',
        'xAI Grok': 'xAI',
        'Alibaba Qwen': 'Alibaba',
        'Moonshot Kimi': 'Moonshot AI',
        'Meta Llama': 'Meta',
        Mistral: 'Mistral AI',
        'Zhipu GLM': 'Zhipu AI',
        'GitHub Copilot': 'GitHub',
        'Vercel v0': 'Vercel'
      }[name];
      return { name, vendor };
    }
  }
  return null;
}

export function inferKind({ title = '', tech = [], summary = '' }) {
  const text = `${title} ${summary}`.toLowerCase();
  if (tech.includes('embedded-video') && !tech.includes('three.js')) return 'film';
  if (text.includes('film') || text.includes('cinematic')) return 'film';
  if (tech.includes('three.js') || tech.includes('webgl') || tech.includes('webgpu')) {
    return 'experience';
  }
  if (/calculator|converter|generator|editor|playground|tool\b/.test(text)) return 'tool';
  if (/experiment|demo|prototype|study/.test(text)) return 'demo';
  if (/art|garden|bloom|flower|painting|generative/.test(text)) return 'artwork';
  return 'site';
}

export function humanSize(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

export function fileDateISO(stat) {
  return new Date(stat.mtimeMs).toISOString().slice(0, 10);
}

export async function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export async function walkHtml(dir) {
  const results = [];
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'entries') continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && /\.html?$/i.test(entry.name)) results.push(full);
    }
  }
  return results.sort();
}

export async function listEntryDirs() {
  if (!(await exists(ENTRIES_DIR))) return [];
  const items = await fs.readdir(ENTRIES_DIR, { withFileTypes: true });
  return items
    .filter((item) => item.isDirectory() && !item.name.startsWith('.') && !item.name.startsWith('_'))
    .map((item) => item.name)
    .sort();
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const [key, inline] = token.slice(2).split('=');
    if (inline !== undefined) {
      args[key] = inline;
    } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
      args[key] = argv[i + 1];
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

export function csv(value) {
  if (!value) return [];
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function uniqueSlug(base, taken) {
  let slug = base;
  let n = 2;
  while (taken.has(slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  taken.add(slug);
  return slug;
}

export function isMain(metaUrl) {
  return process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
}

const META_KEYS = new Set([
  'title',
  'slug',
  'summary',
  'createdAt',
  'model',
  'prompt',
  'kind',
  'tags',
  'tech',
  'featured',
  'order',
  'draft',
  'entry',
  'cover',
  'live',
  'series',
  'variant',
  'sourceFile',
  'notes'
]);

export async function validateEntry(slug, dir = path.join(ENTRIES_DIR, slug)) {
  const errors = [];
  const warnings = [];
  const metaPath = path.join(dir, 'meta.json');
  let meta = null;

  try {
    meta = await readJson(metaPath);
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { slug, dir, meta, errors: ['missing meta.json'], warnings, sizeBytes: 0, entryFile: null };
    }
    return {
      slug,
      dir,
      meta,
      errors: [`meta.json is not valid JSON: ${err.message}`],
      warnings,
      sizeBytes: 0,
      entryFile: null
    };
  }

  for (const key of Object.keys(meta)) {
    if (!META_KEYS.has(key)) warnings.push(`unknown meta field "${key}"`);
  }

  if (typeof meta.title !== 'string' || !meta.title.trim()) {
    errors.push('title must be a non-empty string');
  } else if (meta.title.length > 140) {
    errors.push('title must be 140 characters or fewer');
  } else if (/^(untitled|index|document|home)$/i.test(meta.title.trim())) {
    warnings.push('title looks generic — rename it for the archive');
  } else if (/^gemini code \d+$/i.test(meta.title.trim())) {
    warnings.push('title is a raw generator filename — rename it');
  }

  if (meta.slug !== undefined) {
    if (meta.slug !== slug) errors.push(`meta.slug "${meta.slug}" must match folder "${slug}"`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(meta.slug)) {
      errors.push('meta.slug must be kebab-case');
    }
  }

  if (typeof meta.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(meta.createdAt)) {
    errors.push('createdAt must be YYYY-MM-DD');
  } else if (Number.isNaN(new Date(`${meta.createdAt}T00:00:00Z`).getTime())) {
    errors.push('createdAt is not a real date');
  }

  if (!meta.model || typeof meta.model !== 'object' || Array.isArray(meta.model)) {
    errors.push('model must be an object like { "name": "MiniMax M4 Max", "vendor": "MiniMax" }');
  } else if (typeof meta.model.name !== 'string' || !meta.model.name.trim()) {
    errors.push('model.name must be a non-empty string');
  }

  if (!KINDS.includes(meta.kind)) {
    errors.push(`kind must be one of: ${KINDS.join(', ')}`);
  }

  if (meta.tags !== undefined) {
    if (!Array.isArray(meta.tags) || meta.tags.some((tag) => typeof tag !== 'string')) {
      errors.push('tags must be an array of strings');
    } else if (meta.tags.length > 12) {
      errors.push('tags must contain 12 items or fewer');
    }
  }

  if (meta.tech !== undefined) {
    if (!Array.isArray(meta.tech) || meta.tech.some((item) => typeof item !== 'string')) {
      errors.push('tech must be an array of strings');
    }
  }

  for (const key of ['featured', 'draft']) {
    if (meta[key] !== undefined && typeof meta[key] !== 'boolean') {
      errors.push(`${key} must be a boolean`);
    }
  }

  if (meta.order !== undefined && typeof meta.order !== 'number') {
    errors.push('order must be a number');
  }

  if (meta.summary !== undefined) {
    if (typeof meta.summary !== 'string') errors.push('summary must be a string');
    else if (meta.summary.length > 320) errors.push('summary must be 320 characters or fewer');
  } else {
    warnings.push('no summary — cards will look empty');
  }

  if (meta.live !== undefined) {
    try {
      const url = new URL(meta.live);
      if (!/^https?:$/.test(url.protocol)) throw new Error('protocol');
    } catch {
      errors.push('live must be an absolute http(s) URL');
    }
  }

  const entryFile = typeof meta.entry === 'string' && meta.entry ? meta.entry : 'index.html';
  let sizeBytes = 0;

  if (entryFile.includes('..') || path.isAbsolute(entryFile)) {
    errors.push('entry must be a relative path inside the entry folder');
  } else {
    const entryPath = path.join(dir, entryFile);
    try {
      const stat = await fs.stat(entryPath);
      if (!stat.isFile()) errors.push(`${entryFile} is not a file`);
      else {
        sizeBytes = stat.size;
        if (!/\.html?$/i.test(entryFile)) warnings.push('entry file does not end in .html');
        if (sizeBytes === 0) errors.push(`${entryFile} is empty`);
        if (sizeBytes > 100 * 1024 * 1024) {
          errors.push(
            `${entryFile} is ${humanSize(sizeBytes)} — GitHub rejects files over 100 MB. Host it elsewhere and set "live".`
          );
        } else if (sizeBytes > 50 * 1024 * 1024) {
          warnings.push(
            `${entryFile} is ${humanSize(sizeBytes)} — above GitHub's 50 MB warning threshold (still under the 100 MB block).`
          );
        }
      }
    } catch {
      errors.push(`entry file "${entryFile}" does not exist`);
    }
  }

  if (meta.cover !== undefined) {
    if (typeof meta.cover !== 'string') errors.push('cover must be a string path');
    else if (!(await exists(path.join(dir, meta.cover)))) errors.push(`cover "${meta.cover}" does not exist`);
  }

  return { slug, dir, meta, errors, warnings, sizeBytes, entryFile };
}

