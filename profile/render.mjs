// Draws every card (light + dark) into profile/cards/ and writes README.md.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as icons from 'simple-icons';
import subsetFont from 'subset-font';

const here = (p) => new URL(p, import.meta.url);
const config = JSON.parse(await readFile(here('./config.json'), 'utf8'));
const fonts = {
  400: await readFile(here('../node_modules/jetbrains-mono/fonts/webfonts/JetBrainsMono-Regular.woff2')),
  700: await readFile(here('../node_modules/jetbrains-mono/fonts/webfonts/JetBrainsMono-Bold.woff2')),
};

const THEMES = {
  light: {
    card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', muted: '#7A5E5A',
    squares: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'],
    accent: '#E1141A', glow: '#FFFFFF',
    photo: ['#F9DAD4', '#F7C6BF', '#F08A80', '#E8474A', '#E1141A', '#9A0B10', '#4E0508'],
    langs: ['#E1141A', '#9A0B10', '#F08A80', '#F7C6BF', '#7A5E5A', '#C9ACA7'],
  },
  dark: {
    card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', muted: '#A98F8B',
    squares: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'],
    accent: '#FF5A5E', glow: '#FFD9D6',
    photo: ['#3A0A0E', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E', '#FF9C9E', '#FFE0DF'],
    langs: ['#FF5A5E', '#E1141A', '#9A1218', '#5A0D12', '#A98F8B', '#5C4745'],
  },
};

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const num = (n) => Math.round(n * 100) / 100;
const sum = (a) => a.reduce((s, v) => s + v, 0);
function random(seed) {
  let a = createHash('sha1').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rect = (x, y, w, h, fill, extra = '') =>
  `<rect x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}" rx="${num(Math.min(w, h) * 0.2)}" fill="${fill}"${extra}/>`;
function wrap(text, max) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + word.length + 1 > max) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

// ---------- animation ----------
// Every element in a card shares one loop: hidden -> appears at `start` -> holds -> clears -> repeats.
// The element's own attributes are the finished state, so no animation means a finished card.
const KINDS = {
  pop: { off: 'opacity:0;transform:scale(.2)', mid: 'opacity:1;transform:scale(1.18)', on: 'opacity:1;transform:scale(1)', dur: 0.4 },
  fade: { off: 'opacity:0', on: 'opacity:1', dur: 0.5 },
  drop: { off: 'opacity:0;transform:translateY(-70px)', mid: 'opacity:1;transform:translateY(4px)', on: 'opacity:1;transform:translateY(0)', dur: 0.55 },
  flip: { off: 'opacity:0;transform:scaleX(0)', mid: 'opacity:1;transform:scaleX(1.08)', on: 'opacity:1;transform:scaleX(1)', dur: 0.5 },
  draw: { off: 'opacity:0;transform:scaleY(0)', on: 'opacity:1;transform:scaleY(1)', dur: 0.5 },
  flash: { off: 'opacity:0;transform:scale(.4)', mid: 'opacity:1;transform:scale(1.5)', on: 'opacity:1;transform:scale(1)', dur: 0.45 },
};

function animator(period) {
  const rules = new Map();
  const pct = (s) => `${num((s / period) * 100)}%`;
  const origin = { draw: 'transform-box:fill-box;transform-origin:top' };
  return {
    period,
    cls(kind, start, duration) {
      const k = KINDS[kind];
      const at = Math.round(start * 20) / 20;
      const dur = duration ?? k.dur;
      const name = `${kind}${Math.round(at * 100)}d${Math.round(dur * 100)}`;
      if (!rules.has(name)) {
        const out = period - 1.3 + Math.min(at, 5) * 0.12; // the clear ripples too
        const mid = k.mid ? `${pct(at + dur * 0.65)}{${k.mid}}` : '';
        rules.set(
          name,
          `@keyframes ${name}{0%,${pct(at)}{${k.off}}${mid}${pct(at + dur)},${pct(out)}{${k.on}}${pct(out + 0.45)},100%{${k.off}}}` +
            `.${name}{animation:${name} ${period}s linear infinite;${origin[kind] ?? 'transform-box:fill-box;transform-origin:center'}}`,
        );
      }
      return name;
    },
    add(name, css) {
      rules.set(name, css);
    },
    css: () => [...rules.values()].join(''),
  };
}

// ---------- text ----------
function writer() {
  const used = { 400: new Set(), 700: new Set() };
  const text = (x, y, value, { size = 18, fill, weight = 400, anchor = 'start', extra = '' } = {}) => {
    for (const c of String(value)) used[weight].add(c);
    return `<text x="${num(x)}" y="${num(y)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${extra}>${esc(value)}</text>`;
  };
  const faces = async () => {
    let css = '';
    for (const weight of [400, 700]) {
      if (!used[weight].size) continue;
      const data = await subsetFont(fonts[weight], [...used[weight]].join(''), { targetFormat: 'woff2' });
      css += `@font-face{font-family:'JBM';font-weight:${weight};src:url(data:font/woff2;base64,${data.toString('base64')}) format('woff2')}`;
    }
    return css;
  };
  return { text, faces };
}

// ---------- card shell ----------
async function card({ width, height, theme, title, period = 12, sample = false }, draw) {
  const t = THEMES[theme];
  const a = animator(period);
  const w = writer();
  let body = await draw({ t, a, text: w.text });
  if (sample) {
    body += rect(width - 150, 12, 136, 24, t.card, ` stroke="${t.accent}"`);
    body += w.text(width - 82, 29, 'Sample data', { size: 14, fill: t.accent, anchor: 'middle', weight: 700 });
  }
  const style =
    (await w.faces()) +
    `text{font-family:'JBM',ui-monospace,monospace;font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0;white-space:pre}` +
    a.css() +
    `@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">` +
    `<title>${esc(title)}</title><style>${style}</style>` +
    `<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="16" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>` +
    `${body}</svg>\n`
  );
}

// ---------- icons ----------
const LINE_ICONS = {
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 7 9-7"/>',
  pin: '<path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12Z"/><rect x="9.5" y="7.5" width="5" height="5" rx="1"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
};
const SIMPLE = {
  javascript: 'siJavascript', typescript: 'siTypescript', 'asp.net core': 'siDotnet', '.net': 'siDotnet', 'node.js': 'siNodedotjs',
  'next.js': 'siNextdotjs', git: 'siGit', mysql: 'siMysql', github: 'siGithub', react: 'siReact', reactjs: 'siReact',
  'sql server': 'siMicrosoftsqlserver',
};
function icon(name, x, y, size, color) {
  const key = name.toLowerCase();
  const brand = !LINE_ICONS[key] && icons[SIMPLE[key] ?? `si${key.charAt(0).toUpperCase()}${key.slice(1).replace(/[^a-z0-9]/g, '')}`];
  const scale = num(size / 24);
  if (brand) return `<path transform="translate(${num(x)} ${num(y)}) scale(${scale})" fill="${color}" d="${brand.path}"/>`;
  const line = LINE_ICONS[key] ?? (/sql|db|database|mongo|redis/.test(key) ? LINE_ICONS.database : LINE_ICONS.code);
  return `<g transform="translate(${num(x)} ${num(y)}) scale(${scale})" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${line}</g>`;
}

// ---------- 5x7 pixel font (each row is 5 bits) ----------
const GLYPHS = Object.fromEntries(
  Object.entries({
    A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'uhhhhhu', E: 'vgguggv', F: 'vgguggg', G: 'ehgnhhf', H: 'hhhvhhh',
    I: 'e44444e', J: '72222ic', K: 'hikokih', L: 'ggggggv', M: 'hrllhhh', N: 'hhpljhh', O: 'ehhhhhe', P: 'uhhuggg',
    Q: 'ehhhlid', R: 'uhhukih', S: 'fgge11u', T: 'v444444', U: 'hhhhhhe', V: 'hhhhha4', W: 'hhhllla', X: 'hha4ahh',
    Y: 'hha4444', Z: 'v1248gv', 0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'v2421he', 4: '26aiv22', 5: 'vgu11he',
    6: '68guhhe', 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf12c', '-': '000v000', '.': '00000cc', "'": '4480000', ' ': '0000000',
  }).map(([c, rows]) => [c, [...rows].map((r) => parseInt(r, 32))]),
);
function pixelName(name) {
  const chars = [...name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'D').toUpperCase()].filter((c) => GLYPHS[c]);
  const cells = [];
  let col = 0;
  for (const c of chars) {
    const width = c === ' ' ? 2 : 5;
    GLYPHS[c].forEach((bits, row) => {
      for (let i = 0; i < 5; i++) if (bits & (16 >> i)) cells.push([col + i, row]);
    });
    col += width + 1;
  }
  return { cells, cols: Math.max(col - 1, 1) };
}

// ---------- photo ----------
async function readPhoto() {
  if (!config.photo?.file) return null;
  let source;
  try {
    source = await readFile(here(`./${config.photo.file}`));
  } catch {
    console.log(`Photo profile/${config.photo.file} not found: drawing a placeholder.`);
    return null;
  }
  const flat = await sharp(source).rotate().flatten({ background: '#ffffff' }).toBuffer();
  const meta = await sharp(flat).metadata();
  const { x = 0, y = 0, size = 1 } = config.photo.crop ?? {};
  const side = Math.min(Math.round(size * Math.min(meta.width, meta.height)), meta.width, meta.height);
  const left = Math.min(Math.round(x * meta.width), meta.width - side);
  const top = Math.min(Math.round(y * meta.height), meta.height - side);
  const N = 160;
  const { data } = await sharp(flat).extract({ left, top, width: side, height: side }).resize(N, N)
    .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });

  // Background = pixels close to the corner colour and connected to the border.
  const at = (i) => [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
  // the plain colour comes from the whole photo's top corners, so a tight crop can't mistake hair for background
  const whole = await sharp(flat).toColourspace('srgb').removeAlpha().raw().toBuffer();
  const corners = [0, meta.width - 1].map((i) => [...whole.subarray(i * 3, i * 3 + 3)]);
  const isPlain = (i) => corners.some((c) => Math.hypot(...at(i).map((v, k) => v - c[k])) < 40);
  const background = new Uint8Array(N * N);
  const queue = [];
  const visit = (i) => {
    if (!background[i] && isPlain(i)) {
      background[i] = 1;
      queue.push(i);
    }
  };
  for (let i = 0; i < N; i++) [i, i * N, i * N + N - 1].forEach(visit);
  for (let j = 0; j < queue.length; j++) {
    const i = queue[j];
    if (i % N) visit(i - 1);
    if (i % N < N - 1) visit(i + 1);
    if (i >= N) visit(i - N);
    if (i < N * (N - 1)) visit(i + N);
  }

  const cells = [];
  for (let row = 0; row < 40; row++) {
    for (let col = 0; col < 40; col++) {
      const lums = [];
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const i = (row * 4 + dy) * N + col * 4 + dx;
          if (!background[i]) {
            const [r, g, b] = at(i);
            lums.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
          }
        }
      }
      if (lums.length >= 7) cells.push({ col, row, lum: (sum(lums) / lums.length + Math.min(...lums)) / 2 });
    }
  }
  // Stretch contrast over the subject only, so the face uses all 7 shades.
  const sorted = cells.map((c) => c.lum).sort((p, q) => p - q);
  const low = sorted[Math.floor(sorted.length * 0.03)];
  const high = sorted[Math.floor(sorted.length * 0.97)];
  for (const c of cells) c.light = Math.max(0, Math.min(1, (c.lum - low) / (high - low || 1))) ** 0.7;
  return cells;
}

// ---------- data ----------
function sampleData() {
  const rand = random('sample');
  const days = [];
  const end = Date.UTC(2026, 11, 20);
  for (let i = 370; i >= 0; i--) {
    const count = rand() < 0.45 || (i > 120 && i < 134) ? 1 + Math.floor(rand() * 9) : 0;
    days.push({ date: new Date(end - i * 864e5).toISOString().slice(0, 10), count, level: count ? Math.min(4, Math.ceil(count / 2.5)) : 0 });
  }
  return {
    sample: true,
    commits: 420, pullRequests: 24, issues: 7, stars: 3, repos: 18, followers: 5,
    languages: { TypeScript: 46, JavaScript: 27, 'C#': 18, CSS: 6, HTML: 3 },
    calendar: { total: sum(days.map((d) => d.count)), days },
  };
}
let data;
try {
  data = JSON.parse(await readFile(here('./data/github.json'), 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  data = sampleData();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (iso) => `${MONTHS[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;
const fullDay = (iso) => `${day(iso)}, ${iso.slice(0, 4)}`;
const range = (days) => (days.length ? (days.length === 1 ? fullDay(days[0].date) : `${day(days[0].date)} – ${fullDay(days.at(-1).date)}`) : '—');
function streaks(days) {
  let run = [];
  let longest = [];
  for (const d of days) {
    run = d.count ? [...run, d] : [];
    if (run.length > longest.length) longest = run;
  }
  // A day that is not over yet does not break the current streak.
  let end = days.length - 1;
  if (end >= 0 && !days[end].count) end--;
  let start = end;
  while (start >= 0 && days[start].count) start--;
  return { longest, current: days.slice(start + 1, end + 1) };
}

// ---------- cards ----------
const photo = await readPhoto();

const header = (theme) =>
  card({ width: 1280, height: 420, theme, title: `${config.name} — ${config.role} ${config.location}`, period: 13 }, ({ t, a, text }) => {
    let out = '';
    const cells = photo ?? [];
    const filled = new Map(cells.map((c) => [c.row * 40 + c.col, c]));
    const rand = random(config.name);
    for (let row = 0; row < 40; row++) {
      for (let col = 0; col < 40; col++) {
        const x = 30 + col * 9;
        const y = 30 + row * 9;
        out += rect(x, y, 7.6, 7.6, t.squares[0], ' opacity=".55"');
        const c = filled.get(row * 40 + col);
        if (!c) continue;
        // Light theme: darker pixel = stronger shade. Dark theme: brighter pixel = stronger shade.
        const shade = Math.round((theme === 'light' ? 1 - c.light : c.light) * 6);
        out += rect(x, y, 7.6, 7.6, t.photo[shade], ` class="${a.cls('pop', 0.1 + (col + row) * 0.022 + rand() * 0.2)}"`);
      }
    }
    if (!photo) out += text(210, 216, 'add your photo', { size: 20, fill: t.muted, anchor: 'middle' });

    const name = pixelName(config.name);
    const cols = name.cols + 4;
    const rows = 11;
    const cell = Math.min(20, Math.floor(820 / cols));
    const left = 425 + (825 - cols * cell) / 2;
    const top = 48;
    const size = cell - 3;
    const noise = random(`graph ${config.name}`);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = left + c * cell;
        const y = top + r * cell;
        const v = noise();
        const level = v < 0.55 ? 0 : v < 0.75 ? 1 : v < 0.9 ? 2 : 3;
        out += rect(x, y, size, size, t.squares[0]);
        // fill-opacity (not opacity) so the keyframes don't override the dimming
        if (level) out += rect(x, y, size, size, t.squares[level], ` fill-opacity=".3" class="${a.cls('pop', 0.2 + (c + r) * 0.02)}"`);
      }
    }
    let squares = '';
    for (const [c, r] of name.cells) {
      const x = left + (c + 2) * cell;
      const y = top + (r + 2) * cell;
      out += rect(x, y, size, size, t.squares[4], ` class="${a.cls('pop', 1.4 + (c / name.cols) * 1.8 + r * 0.02)}"`);
      squares += rect(x, y, size, size, '#000');
    }
    // soft light sweeping across the name
    const span = cols * cell;
    a.add(
      'sweep',
      `@keyframes sweep{0%,30%{transform:translateX(0);opacity:1}55%{transform:translateX(${span + 240}px);opacity:1}56%,100%{transform:translateX(${span + 240}px);opacity:0}}` +
        `.sweep{animation:sweep 13s ease-in-out infinite}`,
    );
    out += `<defs><clipPath id="name">${squares}</clipPath><linearGradient id="soft"><stop offset="0" stop-color="${t.glow}" stop-opacity="0"/><stop offset=".5" stop-color="${t.glow}" stop-opacity=".75"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/></linearGradient></defs>`;
    out += `<g clip-path="url(#name)"><rect class="sweep" x="${num(left - 200)}" y="${top}" width="180" height="${rows * cell}" fill="url(#soft)" opacity="0"/></g>`;

    let y = top + rows * cell + 44;
    for (const line of wrap(config.role, 56)) {
      out += text(837, y, line, { size: 19, fill: t.text, anchor: 'middle', weight: 700, extra: ` class="${a.cls('fade', 3.2)}"` });
      y += 30;
    }
    const half = (config.location.length * 17 * 0.6) / 2;
    out += `<g class="${a.cls('fade', 3.6)}">${icon('pin', 837 - half - 18, y - 8, 20, t.accent)}${text(849, y + 8, config.location, { size: 17, fill: t.muted, anchor: 'middle' })}</g>`;
    return out;
  });

const about = (theme) => {
  const rows = config.about;
  return card({ width: 1280, height: 112 + rows.length * 52, theme, title: `About: ${rows.map((r) => `${r.message} (${r.date})`).join('; ')}` }, ({ t, a, text }) => {
    let out = text(36, 48, '$ git log --graph --oneline', { size: 20, fill: t.muted });
    const y = (i) => 96 + i * 52;
    const step = 0.7;
    rows.forEach((row, i) => {
      const start = 0.4 + i * step;
      if (i < rows.length - 1) out += rect(48, y(i), 4, 52, t.squares[2], ` class="${a.cls('draw', start + 0.2, step)}"`);
      const hash = createHash('sha1').update(row.message).digest('hex').slice(0, 7);
      out += rect(41, y(i) - 9, 18, 18, t.squares[i ? 3 : 4], ` class="${a.cls('pop', start)}"`);
      let line = text(84, y(i) + 6, hash, { size: 18, fill: t.accent, weight: 700 });
      let x = 180;
      if (i === 0) {
        line += rect(x, y(i) - 14, 176, 28, t.squares[1]);
        line += text(x + 88, y(i) + 5, '(HEAD -> main)', { size: 16, fill: t.text, weight: 700, anchor: 'middle' });
        x += 192;
      }
      line += text(x, y(i) + 6, row.message, { size: 18, fill: t.text });
      line += text(1244, y(i) + 6, row.date, { size: 17, fill: t.muted, anchor: 'end' });
      out += `<g class="${a.cls('fade', start + 0.1)}">${line}</g>`;
    });
    return out;
  });
};

const stack = (theme) => {
  const rows = Math.ceil(config.stack.length / 8);
  const side = 140;
  const gap = 14;
  return card({ width: 1280, height: 60 + rows * (side + gap) - gap, theme, title: `Stack: ${config.stack.join(', ')}` }, ({ t, a, text }) =>
    config.stack
      .map((name, i) => {
        const x = 31 + (i % 8) * (side + gap);
        const y = 30 + Math.floor(i / 8) * (side + gap);
        return (
          `<g class="${a.cls('flip', 0.3 + i * 0.22)}">${rect(x, y, side, side, t.squares[0], ` stroke="${t.border}"`)}` +
          icon(name, x + side / 2 - 28, y + 28, 56, t.accent) +
          text(x + side / 2, y + 118, name, { size: name.length > 13 ? 12 : 15, fill: t.text, anchor: 'middle', weight: 700 }) +
          `</g>`
        );
      })
      .join(''),
  );
};

const stats = (theme) => {
  const items = [
    ['commits', data.commits, 'past year'],
    ['PRs', data.pullRequests, 'all time'],
    ['issues', data.issues, 'all time'],
    ['stars', data.stars, 'earned'],
    ['repos', data.repos, 'public'],
  ];
  const max = Math.max(...items.map((i) => i[1]), 1);
  const title = `GitHub stats: ${items.map(([label, value, note]) => `${value} ${label} (${note})`).join(', ')}${data.sample ? ' (sample data)' : ''}`;
  return card({ width: 630, height: 360, theme, title, sample: data.sample }, ({ t, a, text }) => {
    let out = text(28, 40, 'stats', { size: 20, fill: t.text, weight: 700 });
    items.forEach(([label, value, note], i) => {
      const cx = 75 + i * 120;
      const blocks = value > 0 ? 1 + Math.round((Math.log(value) / Math.log(Math.max(max, 2))) * 9) : 0;
      for (let k = 0; k < 3; k++) out += rect(cx - 30 + k * 21, 290, 18, 4, t.squares[1]);
      for (let level = 0; level < blocks; level++) {
        let row = '';
        for (let k = 0; k < 3; k++) row += rect(cx - 30 + k * 21, 268 - level * 20, 18, 18, t.squares[Math.min(4, 1 + Math.floor((level + k * 0.5) / 2.5))]);
        out += `<g class="${a.cls('drop', 0.3 + i * 0.25 + level * 0.16)}">${row}</g>`;
      }
      out += text(cx, 278 - blocks * 20, value.toLocaleString('en-US'), { size: 22, fill: t.text, weight: 700, anchor: 'middle', extra: ` class="${a.cls('fade', 0.8 + i * 0.25 + blocks * 0.16)}"` });
      out += text(cx, 318, label, { size: 16, fill: t.text, anchor: 'middle' });
      out += text(cx, 339, note, { size: 13, fill: t.muted, anchor: 'middle' });
    });
    return out;
  });
};

function languageShares() {
  const entries = Object.entries(data.languages).sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0]));
  const top = entries.slice(0, entries.length > 6 ? 5 : 6);
  if (entries.length > top.length) top.push(['Other', sum(entries.slice(top.length).map((e) => e[1]))]);
  const total = sum(top.map((e) => e[1]));
  if (!total) return [];
  // Largest remainder, so the squares always add up to exactly 100.
  const shares = top.map(([name, size]) => ({ name, exact: (size / total) * 100, cells: Math.floor((size / total) * 100) }));
  const left = 100 - sum(shares.map((s) => s.cells));
  [...shares].sort((p, q) => (q.exact % 1) - (p.exact % 1)).slice(0, left).forEach((s) => s.cells++);
  return shares;
}
const languages = (theme) => {
  const shares = languageShares();
  const label = (s) => (s.cells ? `${s.cells}%` : '<1%');
  const title = `Languages: ${shares.map((s) => `${s.name} ${label(s)}`).join(', ') || 'none yet'}${data.sample ? ' (sample data)' : ''}`;
  return card({ width: 630, height: 360, theme, title, sample: data.sample }, ({ t, a, text }) => {
    let out = text(28, 40, 'languages', { size: 20, fill: t.text, weight: 700 });
    const colors = shares.flatMap((s, i) => Array(s.cells).fill(t.langs[i]));
    for (let n = 0; n < 100; n++) {
      const x = 28 + (n % 10) * 28;
      const y = 60 + Math.floor(n / 10) * 28;
      out += rect(x, y, 24, 24, t.squares[0]);
      if (colors[n]) out += rect(x, y, 24, 24, colors[n], ` class="${a.cls('pop', 0.3 + n * 0.035)}"`);
    }
    shares.forEach((s, i) => {
      const y = 84 + i * 44;
      out += `<g class="${a.cls('fade', 0.5 + i * 0.45)}">${rect(340, y - 15, 18, 18, t.langs[i])}${text(372, y, s.name, { size: 18, fill: t.text })}${text(598, y, label(s), { size: 18, fill: t.muted, anchor: 'end' })}</g>`;
    });
    if (!shares.length) out += text(340, 84, 'no code yet', { size: 18, fill: t.muted });
    return out;
  });
};

const streak = (theme) => {
  const { days, total } = data.calendar;
  const { longest, current } = streaks(days);
  const panel = [
    ['total contributions', total.toLocaleString('en-US'), days.length ? `${fullDay(days[0].date)} – ${fullDay(days.at(-1).date)}` : '—'],
    ['current streak', `${current.length} ${current.length === 1 ? 'day' : 'days'}`, range(current)],
    ['longest streak', `${longest.length} ${longest.length === 1 ? 'day' : 'days'}`, range(longest)],
  ];
  const title = `Contributions: ${panel.map(([k, v, d]) => `${k} ${v} (${d})`).join(', ')}${data.sample ? ' (sample data)' : ''}`;
  return card({ width: 1280, height: 300, theme, title, period: 14, sample: data.sample }, ({ t, a, text }) => {
    let out = text(30, 44, 'contributions in the last year', { size: 20, fill: t.text, weight: 700 });
    const cell = 16;
    const first = days.length ? new Date(`${days[0].date}T00:00:00Z`).getUTCDay() : 0;
    const spot = (i) => [30 + Math.floor((i + first) / 7) * cell, 100 + ((i + first) % 7) * cell];
    let lastLabel = -3;
    days.forEach((d, i) => {
      const [x, y] = spot(i);
      const week = Math.floor((i + first) / 7);
      if (d.date.endsWith('-01') && week - lastLabel > 2 && week < 51) {
        out += text(x, 88, MONTHS[+d.date.slice(5, 7) - 1], { size: 12, fill: t.muted });
        lastLabel = week;
      }
      out += rect(x, y, 13, 13, t.squares[0]);
      if (d.level) out += rect(x, y, 13, 13, t.squares[d.level], ` class="${a.cls('pop', 0.2 + week * 0.04 + ((i + first) % 7) * 0.03)}"`);
    });
    const step = Math.min(0.25, 3.5 / Math.max(longest.length, 1));
    const offset = days.indexOf(longest[0]);
    longest.forEach((d, k) => {
      const [x, y] = spot(offset + k);
      out += rect(x, y, 13, 13, t.squares[4], ` stroke="${t.text}" stroke-width="1.6" class="${a.cls('flash', 3 + k * step)}"`);
    });
    out += rect(30, 244, 13, 13, t.squares[4], ` stroke="${t.text}" stroke-width="1.6"`) + text(52, 255, 'longest streak', { size: 13, fill: t.muted });
    out += text(690, 255, 'less', { size: 13, fill: t.muted, anchor: 'end' });
    t.squares.forEach((c, i) => (out += rect(700 + i * 18, 244, 13, 13, c)));
    out += text(796, 255, 'more', { size: 13, fill: t.muted });
    out += rect(912, 30, 2, 240, t.border);
    panel.forEach(([label, value, dates], i) => {
      const y = 62 + i * 82;
      out += `<g class="${a.cls('fade', 0.6 + i * 0.6)}">${text(940, y, label, { size: 14, fill: t.muted })}${text(940, y + 32, value, { size: 28, fill: i ? t.accent : t.text, weight: 700 })}${text(940, y + 52, dates, { size: 13, fill: t.muted })}</g>`;
    });
    return out;
  });
};

const projectsHeading = (theme) =>
  card({ width: 1280, height: 80, theme, title: 'Projects' }, ({ t, a, text }) => {
    let out = text(36, 48, '$ ls ~/projects', { size: 22, fill: t.text, weight: 700 });
    const rand = random('heading');
    for (let c = 0; c < 46; c++) {
      for (let r = 0; r < 3; r++) out += rect(520 + c * 16, 17 + r * 16, 13, 13, t.squares[Math.floor(rand() * Math.min(5, 1 + c / 10))], ` class="${a.cls('pop', 0.3 + (c + r) * 0.05)}"`);
    }
    return out;
  });

const LANGUAGE_DOTS = { TypeScript: '#3178C6', JavaScript: '#F1E05A', 'C#': '#178600', Python: '#3572A5', HTML: '#E34C26', CSS: '#663399' };
const project = (p) => (theme) =>
  card({ width: 630, height: 230, theme, title: `${p.name}: ${p.description} ${p.language}. ${p.tags.join(', ')}` }, ({ t, a, text }) => {
    const rand = random(p.name);
    let out = '';
    for (let c = 0; c < 6; c++) {
      for (let r = 0; r < 3; r++) out += rect(520 + c * 14, 22 + r * 14, 11, 11, t.squares[Math.floor(rand() * 5)], ` class="${a.cls('pop', 0.2 + (c + r) * 0.12)}"`);
    }
    out += `<g class="${a.cls('fade', 0.5)}">${text(28, 50, p.name, { size: p.name.length > 26 ? 19 : 23, fill: t.accent, weight: 700 })}</g>`;
    wrap(p.description, 60).slice(0, 3).forEach((line, i) => {
      out += text(28, 90 + i * 25, line, { size: 16, fill: t.text, extra: ` class="${a.cls('fade', 0.9 + i * 0.25)}"` });
    });
    let x = 28;
    p.tags.forEach((tag, i) => {
      const width = tag.length * 7.8 + 20;
      out += `<g class="${a.cls('pop', 1.8 + i * 0.25)}">${rect(x, 160, width, 26, t.squares[0], ` stroke="${t.border}"`)}${text(x + width / 2, 178, tag, { size: 13, fill: t.muted, anchor: 'middle' })}</g>`;
      x += width + 10;
    });
    out += `<g class="${a.cls('fade', 1.5)}">${rect(28, 201, 13, 13, LANGUAGE_DOTS[p.language] ?? t.accent)}${text(50, 213, p.language, { size: 15, fill: t.text })}</g>`;
    return out;
  });

const link = (l) => (theme) =>
  card({ width: 630, height: 96, theme, title: `${l.icon === 'email' ? 'Email' : l.label}: ${l.label}`, period: 10 }, ({ t, a, text }) => {
    let out = '';
    for (const [start, dir] of [[20, 1], [598, -1]]) {
      for (let c = 0; c < 2; c++) {
        for (let r = 0; r < 4; r++) out += rect(start + c * 14 * dir, 21 + r * 14, 11, 11, t.squares[1 + ((c + r) % 4)], ` class="${a.cls('pop', 0.2 + (c + r) * 0.12)}"`);
      }
    }
    const width = 32 + 16 + l.label.length * 12;
    out += `<g class="${a.cls('fade', 0.6)}">${icon(l.icon, 315 - width / 2, 32, 32, t.accent)}${text(315 - width / 2 + 48, 55, l.label, { size: 20, fill: t.text, weight: 700 })}</g>`;
    return out;
  });

const footer = (theme) =>
  card({ width: 1280, height: 160, theme, title: 'git push origin main — Everything up-to-date' }, ({ t, a, text }) => {
    let out = text(36, 46, '$ git push origin main', { size: 20, fill: t.text, weight: 700, extra: ` class="${a.cls('fade', 0.2)}"` });
    const count = 60;
    for (let i = 0; i < count; i++) {
      const x = 36 + i * 20.2;
      out += rect(x, 68, 16, 30, t.squares[0]);
      out += rect(x, 68, 16, 30, t.squares[1 + Math.min(3, Math.floor((i / count) * 4))], ` class="${a.cls('pop', 0.8 + i * 0.06)}"`);
    }
    out += text(36, 134, 'Everything up-to-date', { size: 18, fill: t.muted, extra: ` class="${a.cls('fade', 0.8 + count * 0.06 + 0.4)}"` });
    return out;
  });

// ---------- write ----------
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const cards = [
  ['header', header], ['about', about], ['stack', stack], ['stats', stats], ['languages', languages], ['streak', streak],
  ['projects', projectsHeading],
  ...config.projects.map((p) => [`project-${slug(p.name)}`, project(p)]),
  ...config.links.map((l) => [`link-${slug(l.icon)}`, link(l)]),
  ['footer', footer],
];

await rm(here('./cards/'), { recursive: true, force: true });
await mkdir(here('./cards/'), { recursive: true });
const alts = {};
for (const [name, draw] of cards) {
  for (const theme of Object.keys(THEMES)) {
    const svg = await draw(theme);
    await writeFile(here(`./cards/${name}-${theme}.svg`), svg);
    alts[name] = svg.match(/<title>(.*?)<\/title>/)[1];
  }
}

const picture = (name, width) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${alts[name]}"></picture>`;
const linked = (name, url) => `<a href="${esc(url)}">${picture(name, '49%')}</a>`;
const block = (...items) => `<p align="center">\n${items.join('\n')}\n</p>`;
const pairs = (list) => Array.from({ length: Math.ceil(list.length / 2) }, (_, i) => block(...list.slice(i * 2, i * 2 + 2)));

const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json instead. -->',
  block(picture('header', '100%')),
  block(picture('about', '100%')),
  block(picture('stack', '100%')),
  block(picture('stats', '49%'), picture('languages', '49%')),
  block(picture('streak', '100%')),
  block(picture('projects', '100%')),
  ...pairs(config.projects.map((p) => linked(`project-${slug(p.name)}`, p.url))),
  ...pairs(config.links.map((l) => linked(`link-${slug(l.icon)}`, l.url))),
  block(picture('footer', '100%')),
].join('\n\n');
await writeFile(here('../README.md'), readme + '\n');
console.log(`Rendered ${cards.length * 2} cards (${data.sample ? 'sample data' : 'GitHub data'}).`);
