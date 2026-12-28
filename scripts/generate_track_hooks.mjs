#!/usr/bin/env node
/**
 * Pink Tune — Automatic Hook & Most-Replayed Marker Generator
 *
 * Combines:
 *  1) Online YouTube Most Replayed heatmap (MARKER_TYPE_HEATMAP) + chapters
 *  2) Real acoustic DSP analysis of the actual Supabase audio file (ffmpeg -> 8 kHz PCM ->
 *     512-pt FFT 12-band spectrum, vocal/bass energy, self-similarity chorus recurrence,
 *     and phrase-boundary onset snapping)
 *
 * Usage:
 *   node scripts/generate_track_hooks.mjs                 # analyze all published tracks & write track-hooks.json
 *   node scripts/generate_track_hooks.mjs --only-missing  # only analyze tracks missing from track-hooks.json
 *   node scripts/generate_track_hooks.mjs --track-id <id> # analyze a single track ID
 *   node scripts/generate_track_hooks.mjs --cache-dir <p> # optional cache folder for audio/yt raw data
 */

import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SUPABASE_URL = process.env.PINK_TUNE_SUPABASE_URL || 'https://bwngunlfuocytgmqnvxa.supabase.co';
const SUPABASE_KEY = process.env.PINK_TUNE_SUPABASE_KEY || 'sb_publishable_ME4uw-ONInKAh0XfJBzI_A_vKBRk2OF';
const BUCKET = 'pink-tune-music';
const OUTPUT_PATH = path.join(ROOT, 'track-hooks.json');

const YT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9,vi;q=0.8'
};

// Parse CLI flags
const args = process.argv.slice(2);
const onlyMissing = args.includes('--only-missing');
const recomputeOnly = args.includes('--recompute-only');
const stageFlagIdx = args.indexOf('--stage');
const stageMode = stageFlagIdx >= 0 ? args[stageFlagIdx + 1] : 'all'; // 'all' | 'audio' | 'yt' | 'fuse'
const trackIdFlagIdx = args.indexOf('--track-id');
const singleTrackId = trackIdFlagIdx >= 0 ? args[trackIdFlagIdx + 1] : null;
const cacheDirIdx = args.indexOf('--cache-dir');
const CACHE_DIR = cacheDirIdx >= 0
  ? path.resolve(args[cacheDirIdx + 1])
  : path.join(os.tmpdir(), 'pink-tune-hooks-cache');

const AUDIO_CACHE_PATH = path.join(CACHE_DIR, 'audio_features_cache.json');
const YT_CACHE_PATH = path.join(CACHE_DIR, 'youtube_heatmap_cache.json');

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function normalizeKey(title, artist) {
  const clean = s => String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\uac00-\ud7af]+/g, ' ')
    .trim();
  return `${clean(title)}::${clean(artist)}`;
}

async function readJsonSafe(filePath, fallback) {
  try {
    const text = (await fs.readFile(filePath, 'utf8')).replace(/^\uFEFF/, '');
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

async function writeJsonAtomic(filePath, data, pretty = false) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(tmp, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data), 'utf8');
  await fs.rename(tmp, filePath);
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const results = new Array(items.length);
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

// ---------------------------------------------------------------------------
// Fast Radix-2 FFT (512-point) + Real Audio Feature Extraction
// ---------------------------------------------------------------------------

const FFT_N = 512;
const SAMPLE_RATE = 8000;
const HANN = new Float32Array(FFT_N);
for (let i = 0; i < FFT_N; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_N - 1)));
}

// Precompute bit-reversal and twiddle factors for 512-pt FFT
const BITREV = new Uint16Array(FFT_N);
for (let i = 0; i < FFT_N; i++) {
  let x = i, r = 0;
  for (let b = 0; b < 9; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  BITREV[i] = r;
}
const COS_TAB = new Float32Array(FFT_N / 2);
const SIN_TAB = new Float32Array(FFT_N / 2);
for (let i = 0; i < FFT_N / 2; i++) {
  const angle = (-2 * Math.PI * i) / FFT_N;
  COS_TAB[i] = Math.cos(angle);
  SIN_TAB[i] = Math.sin(angle);
}

function fftMagnitude(frame, re, im, mag) {
  for (let i = 0; i < FFT_N; i++) {
    const j = BITREV[i];
    re[j] = frame[i] * HANN[i];
    im[j] = 0;
  }
  for (let size = 2; size <= FFT_N; size <<= 1) {
    const half = size >> 1;
    const step = FFT_N / size;
    for (let i = 0; i < FFT_N; i += size) {
      for (let k = 0; k < half; k++) {
        const idx = k * step;
        const wr = COS_TAB[idx];
        const wi = SIN_TAB[idx];
        const uRe = re[i + k];
        const uIm = im[i + k];
        const tRe = wr * re[i + k + half] - wi * im[i + k + half];
        const tIm = wr * im[i + k + half] + wi * re[i + k + half];
        re[i + k] = uRe + tRe;
        im[i + k] = uIm + tIm;
        re[i + k + half] = uRe - tRe;
        im[i + k + half] = uIm - tIm;
      }
    }
  }
  const bins = FFT_N >> 1;
  for (let i = 0; i < bins; i++) {
    mag[i] = Math.hypot(re[i], im[i]);
  }
}

// 12 log-spaced frequency bands from 55 Hz to 3850 Hz (bin = freq * 512 / 8000)
const BAND_EDGES_HZ = [55, 95, 145, 220, 320, 460, 660, 950, 1350, 1900, 2700, 3850];
const BAND_BINS = BAND_EDGES_HZ.map(f => clamp(Math.round((f * FFT_N) / SAMPLE_RATE), 1, (FFT_N >> 1) - 1));

function decodeWithFfmpeg(filePath) {
  return new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', [
      '-v', 'error',
      '-i', filePath,
      '-ac', '1',
      '-ar', String(SAMPLE_RATE),
      '-f', 'f32le',
      'pipe:1'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    const errChunks = [];
    ff.stdout.on('data', c => chunks.push(c));
    ff.stderr.on('data', c => errChunks.push(c));
    ff.on('error', reject);
    ff.on('close', code => {
      if (code !== 0 && chunks.length === 0) {
        reject(new Error(`ffmpeg exited ${code}: ${Buffer.concat(errChunks).toString('utf8').slice(0, 200)}`));
        return;
      }
      const buf = Buffer.concat(chunks);
      const count = Math.floor(buf.length / 4);
      const pcm = new Float32Array(buf.buffer, buf.byteOffset, count);
      resolve(pcm);
    });
  });
}

function analyzePcm(pcm) {
  const duration = pcm.length / SAMPLE_RATE;
  const nSec = Math.max(1, Math.floor(duration));
  // Extract 1-second summaries by averaging 4 sub-frames (0.25s spacing) per second
  const rmsSec = new Float32Array(nSec);
  const bassSec = new Float32Array(nSec);
  const vocalSec = new Float32Array(nSec);
  const fluxSec = new Float32Array(nSec);
  const bandsSec = Array.from({ length: nSec }, () => new Float32Array(11));

  const re = new Float32Array(FFT_N);
  const im = new Float32Array(FFT_N);
  const mag = new Float32Array(FFT_N >> 1);
  const prevMag = new Float32Array(FFT_N >> 1);
  const frame = new Float32Array(FFT_N);

  const subStep = Math.floor(SAMPLE_RATE / 4); // 0.25s = 2000 samples
  const totalSubs = Math.max(1, Math.floor((pcm.length - FFT_N) / subStep));

  for (let s = 0; s < totalSubs; s++) {
    const start = s * subStep;
    const secIdx = Math.min(nSec - 1, Math.floor(start / SAMPLE_RATE));

    // RMS over the 0.25s chunk
    let sumSq = 0;
    const end = Math.min(pcm.length, start + subStep);
    for (let i = start; i < end; i++) {
      const v = pcm[i];
      sumSq += v * v;
    }
    const subRms = Math.sqrt(sumSq / Math.max(1, end - start));
    rmsSec[secIdx] += subRms * 0.25;

    // 512-pt FFT centered in sub-chunk
    for (let i = 0; i < FFT_N; i++) {
      frame[i] = pcm[start + i] || 0;
    }
    fftMagnitude(frame, re, im, mag);

    // Positive spectral flux
    let flux = 0;
    for (let k = 2; k < (FFT_N >> 1); k++) {
      const diff = mag[k] - prevMag[k];
      if (diff > 0) flux += diff;
      prevMag[k] = mag[k];
    }
    fluxSec[secIdx] += flux * 0.25;

    // Bass (55-220 Hz => bins 4..14) and Vocal (300-2800 Hz => bins 19..179)
    let bass = 0, vocal = 0;
    for (let k = 3; k <= 14; k++) bass += mag[k];
    for (let k = 19; k <= 179; k++) vocal += mag[k];
    bassSec[secIdx] += (bass / 12) * 0.25;
    vocalSec[secIdx] += (vocal / 161) * 0.25;

    // 11 log-band descriptors (log-compressed)
    const bArr = bandsSec[secIdx];
    for (let b = 0; b < 11; b++) {
      let sum = 0;
      const b0 = BAND_BINS[b];
      const b1 = Math.max(b0 + 1, BAND_BINS[b + 1]);
      for (let k = b0; k < b1; k++) sum += mag[k];
      bArr[b] += Math.log1p(sum / (b1 - b0)) * 0.25;
    }
  }

  // L2-normalize each second's 11-band vector
  for (let i = 0; i < nSec; i++) {
    const v = bandsSec[i];
    let norm = 0;
    for (let b = 0; b < 11; b++) norm += v[b] * v[b];
    norm = Math.sqrt(norm) || 1;
    for (let b = 0; b < 11; b++) v[b] /= norm;
  }

  // Normalize scalar curves robustly using 95th percentile
  const normCurve = arr => {
    const sorted = Array.from(arr).sort((a, b) => a - b);
    const p10 = sorted[Math.floor(sorted.length * 0.1)] || 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || sorted[sorted.length - 1] || 1;
    const span = Math.max(1e-6, p95 - p10);
    return Float32Array.from(arr, v => clamp((v - p10) / span, 0, 1.15));
  };

  const rmsN = normCurve(rmsSec);
  const bassN = normCurve(bassSec);
  const vocalN = normCurve(vocalSec);
  const fluxN = normCurve(fluxSec);

  // Self-similarity chorus recurrence (8-second shingles, min lag >= 22s)
  const recurrence = new Float32Array(nSec);
  const W = nSec >= 60 ? 8 : Math.max(3, Math.floor(nSec / 6));
  const minGap = nSec >= 60 ? 22 : Math.max(8, Math.floor(nSec / 3));

  // Precompute frame-to-frame dot products
  if (nSec >= 30) {
    const simRow = new Float32Array(nSec * nSec);
    for (let i = 0; i < nSec; i++) {
      const vi = bandsSec[i];
      for (let j = i; j < nSec; j++) {
        const vj = bandsSec[j];
        let dot = 0;
        for (let b = 0; b < 11; b++) dot += vi[b] * vj[b];
        simRow[i * nSec + j] = dot;
        simRow[j * nSec + i] = dot;
      }
    }

    const maxStart = nSec - W;
    for (let i = 0; i <= maxStart; i++) {
      if (rmsN[i] < 0.15) continue;
      let best1 = 0, best2 = 0;
      for (let j = 0; j <= maxStart; j++) {
        if (Math.abs(i - j) < minGap) continue;
        let diag = 0;
        for (let k = 0; k < W; k++) {
          diag += simRow[(i + k) * nSec + (j + k)];
        }
        diag /= W;
        if (diag > best1) {
          best2 = best1;
          best1 = diag;
        } else if (diag > best2) {
          best2 = diag;
        }
      }
      // Reward segments that repeat strongly (either once very closely or 2+ times)
      const score = best2 > 0.7 ? (0.6 * best1 + 0.4 * best2) : best1;
      for (let k = 0; k < W; k++) {
        if (score > recurrence[i + k]) recurrence[i + k] = score;
      }
    }
  }
  const recN = normCurve(recurrence);

  // Structural phrase entry / drop lift score (compares [t-6..t-1] vs [t..t+5])
  const entryScore = new Float32Array(nSec);
  for (let t = 4; t < nSec - 4; t++) {
    let preRms = 0, postRms = 0, preBass = 0, postBass = 0;
    const preLen = Math.min(6, t);
    const postLen = Math.min(6, nSec - t);
    for (let k = 1; k <= preLen; k++) {
      preRms += rmsN[t - k];
      preBass += bassN[t - k];
    }
    for (let k = 0; k < postLen; k++) {
      postRms += rmsN[t + k];
      postBass += bassN[t + k];
    }
    preRms /= preLen;
    postRms /= postLen;
    preBass /= preLen;
    postBass /= postLen;

    // Spectral contrast before vs after
    let specDiff = 0;
    const before = bandsSec[Math.max(0, t - 2)];
    const after = bandsSec[Math.min(nSec - 1, t + 1)];
    for (let b = 0; b < 11; b++) specDiff += Math.abs(after[b] - before[b]);

    const rmsLift = Math.max(0, postRms - preRms);
    const bassLift = Math.max(0, postBass - preBass);
    const dipBefore = Math.max(0, (rmsN[t] - rmsN[Math.max(0, t - 1)]) * 0.7 + (rmsN[Math.min(nSec - 1, t + 1)] - rmsN[Math.max(0, t - 2)]) * 0.3);
    entryScore[t] = (rmsLift * 1.4 + bassLift * 0.8 + dipBefore * 0.9 + fluxN[t] * 0.5 + specDiff * 0.35) * (0.4 + 0.6 * postRms);
  }
  const entryN = normCurve(entryScore);

  const quant = arr => Array.from(arr, v => Math.round(clamp(v, 0, 1) * 1000));
  return {
    duration: Math.round(duration * 100) / 100,
    rms: quant(rmsN),
    bass: quant(bassN),
    vocal: quant(vocalN),
    rec: quant(recN),
    entry: quant(entryN)
  };
}

async function downloadToFile(url, destPath) {
  const curlBin = process.platform === 'win32' ? 'curl.exe' : 'curl';
  try {
    await execFileAsync(curlBin, [
      '-4', '-sS', '-L', '-f',
      '--connect-timeout', '20',
      '--max-time', '210',
      '--retry', '2',
      '--retry-delay', '1',
      '-o', destPath,
      url
    ], { timeout: 220000 });
    return;
  } catch (curlErr) {
    // Fallback to Node fetch if curl is unavailable
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} (curl: ${curlErr.message})`);
    const buf = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(destPath, buf);
  }
}

async function analyzeTrackAudio(track) {
  const url = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${encodeURI(track.storage_path)}`;
  const ext = path.extname(track.storage_path) || '.mp3';
  const tmpFile = path.join(os.tmpdir(), `pt_hook_${track.id}_${process.pid}${ext}`);

  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await downloadToFile(url, tmpFile);
      const pcm = await decodeWithFfmpeg(tmpFile);
      await fs.unlink(tmpFile).catch(() => {});
      return analyzePcm(pcm);
    } catch (err) {
      lastErr = err;
      await fs.unlink(tmpFile).catch(() => {});
      if (attempt < 3) await sleep(800 * attempt);
    }
  }
  throw lastErr;
}

// ---------------------------------------------------------------------------
// YouTube Most Replayed Heatmap + Chapters Extraction (Direct HTML JSON)
// ---------------------------------------------------------------------------

function extractBalancedJson(html, marker) {
  const idx = html.indexOf(marker);
  if (idx < 0) return null;
  const start = html.indexOf('{', idx + marker.length);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < html.length; j++) {
    const c = html[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(html.slice(start, j + 1));
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

function parseDurText(str) {
  if (!str) return 0;
  const parts = String(str).trim().split(':').map(Number);
  if (parts.some(Number.isNaN)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function parseViewsText(str) {
  const digits = String(str || '').replace(/[^0-9]/g, '');
  return digits ? Number(digits) : 0;
}

function buildSearchQueries(track) {
  const rawTitle = String(track.title || '').trim();
  const rawArtist = String(track.artist || '').trim();

  // Extract main artist (first 1-2 artists, avoid 10-artist feature dumps)
  const artists = rawArtist
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bx\b|\//i)
    .map(s => s.replace(/["“”]/g, '').trim())
    .filter(Boolean);
  let mainArtist = artists[0] || rawArtist;
  if (/^(TINH HÀ|ANH TRAI|EM XINH)/i.test(mainArtist) && artists[1]) {
    mainArtist = `${mainArtist} ${artists[1]}`;
  } else if (artists[1] && mainArtist.length < 10) {
    mainArtist = `${mainArtist} ${artists[1]}`;
  }

  // Strip overly long "(feat. A, B, C, D & E)" from title for search clarity
  const compactTitle = rawTitle
    .replace(/\((?:feat\.?|ft\.?)[^)]*\)/gi, '')
    .replace(/\[(?:feat\.?|ft\.?)[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  const queries = [];
  const q1 = `${compactTitle} ${mainArtist}`.trim();
  queries.push(q1);

  // If title has parenthetical version info like (Remix) or (Live), also keep a clean base query as fallback
  const baseTitle = compactTitle.replace(/\([^)]*\)/g, '').trim();
  if (baseTitle.length >= 3 && baseTitle.toLowerCase() !== compactTitle.toLowerCase()) {
    const q2 = `${baseTitle} ${mainArtist}`.trim();
    if (!queries.includes(q2)) queries.push(q2);
  }
  return queries;
}

const YT_CLIENT_CONTEXT = {
  client: {
    clientName: 'WEB',
    clientVersion: '2.20261222.00.00',
    hl: 'en',
    gl: 'VN'
  }
};

async function searchYouTube(query) {
  const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: YT_CLIENT_CONTEXT, query }),
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) return [];
  const yd = await res.json();
  const results = [];
  const seen = new Set();
  function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.videoRenderer && o.videoRenderer.videoId) {
      const vr = o.videoRenderer;
      if (!seen.has(vr.videoId)) {
        seen.add(vr.videoId);
        const durSec = parseDurText(vr.lengthText?.simpleText);
        if (durSec >= 10 && durSec <= 900) {
          results.push({
            id: vr.videoId,
            title: vr.title?.runs?.map(r => r.text).join('') || '',
            channel: vr.ownerText?.runs?.map(r => r.text).join('') || '',
            durSec,
            views: parseViewsText(vr.viewCountText?.simpleText)
          });
        }
      }
      return;
    }
    for (const k of Object.keys(o)) walk(o[k]);
  }
  walk(yd);
  return results.slice(0, 12);
}

async function fetchYouTubeWatch(videoId, fallbackMeta = null) {
  const res = await fetch('https://www.youtube.com/youtubei/v1/next?prettyPrint=false', {
    method: 'POST',
    headers: { ...YT_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ context: YT_CLIENT_CONTEXT, videoId }),
    signal: AbortSignal.timeout(20000)
  });
  if (!res.ok) return null;
  const yd = await res.json();

  let title = fallbackMeta?.title || '';
  let channel = fallbackMeta?.channel || '';
  let views = fallbackMeta?.views || 0;
  let durSec = fallbackMeta?.durSec || 0;

  const heatmap = [];
  const chapters = [];

  function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.videoPrimaryInfoRenderer) {
      const t = o.videoPrimaryInfoRenderer.title?.runs?.map(r => r.text).join('');
      if (t) title = t;
      const vTxt = o.videoPrimaryInfoRenderer.viewCount?.videoViewCountRenderer?.viewCount?.simpleText;
      if (vTxt) views = parseViewsText(vTxt) || views;
    }
    if (o.markersList && o.markersList.markerType === 'MARKER_TYPE_HEATMAP' && Array.isArray(o.markersList.markers)) {
      for (const m of o.markersList.markers) {
        if (m.startMillis !== undefined && m.intensityScoreNormalized !== undefined) {
          heatmap.push({
            t: Number(m.startMillis) / 1000,
            d: Number(m.durationMillis || 0) / 1000,
            v: Number(m.intensityScoreNormalized)
          });
        }
      }
    }
    if (o.heatMarkerRenderer) {
      heatmap.push({
        t: Number(o.heatMarkerRenderer.timeRangeStartMillis || 0) / 1000,
        d: Number(o.heatMarkerRenderer.markerDurationMillis || 0) / 1000,
        v: Number(o.heatMarkerRenderer.heatMarkerIntensityScoreNormalized || 0)
      });
    }
    if (o.chapterRenderer) {
      const chTitle = o.chapterRenderer.title?.simpleText || o.chapterRenderer.title?.runs?.map(r => r.text).join('') || '';
      const chTime = Number(o.chapterRenderer.timeRangeStartMillis || 0) / 1000;
      if (chTitle) chapters.push({ t: chTime, title: chTitle });
    }
    for (const k of Object.keys(o)) walk(o[k]);
  }
  walk(yd);

  // Deduplicate heatmap by timestamp
  const dedupHeat = [];
  const seenT = new Set();
  for (const h of heatmap) {
    const key = Math.round(h.t * 10);
    if (!seenT.has(key)) {
      seenT.add(key);
      dedupHeat.push(h);
    }
  }
  dedupHeat.sort((a, b) => a.t - b.t);
  if (!durSec && dedupHeat.length) {
    const last = dedupHeat[dedupHeat.length - 1];
    durSec = Math.round(last.t + last.d);
  }

  return {
    id: videoId,
    title,
    channel,
    durSec,
    views,
    heatmap: dedupHeat,
    chapters: chapters.slice(0, 20)
  };
}

function versionTokens(text) {
  const low = String(text || '').toLowerCase();
  const tags = [];
  if (/\b(remix|vinahouse|dj|mix|house|edm)\b/i.test(low)) tags.push('remix');
  if (/\b(lofi|lo-fi)\b/i.test(low)) tags.push('lofi');
  if (/\b(live|acoustic|session|show|mây sài gòn|chốn tìm)\b/i.test(low)) tags.push('live');
  if (/\b(piano|violin|instrumental)\b/i.test(low)) tags.push('inst');
  if (/\b(cover)\b/i.test(low)) tags.push('cover');
  return tags;
}

async function fetchBestYouTubeData(track, realDur) {
  // Short excerpt clips (< 42s) already are isolated hook snippets; skip YT search unless needed
  if (realDur > 0 && realDur < 42) {
    return { skippedShort: true, candidatesChecked: 0, best: null };
  }

  const trackTags = versionTokens(`${track.title} ${track.artist}`);
  const queries = buildSearchQueries(track);
  const pool = [];
  const seenIds = new Set();

  for (let qi = 0; qi < queries.length; qi++) {
    const hits = await searchYouTube(queries[qi]);
    for (const h of hits) {
      if (!seenIds.has(h.id)) {
        seenIds.add(h.id);
        pool.push({ ...h, queryRank: qi });
      }
    }
    if (pool.length >= 8 && qi === 0) break;
    await sleep(120);
  }

  if (!pool.length) return { candidatesChecked: 0, best: null };

  // Rank candidates to decide which top 4 watch pages to inspect
  const scored = pool.map(c => {
    const durDiff = realDur > 0 ? Math.abs(c.durSec - realDur) : 0;
    const candTags = versionTokens(c.title);
    const sameVersion = trackTags.length === 0
      ? (candTags.length === 0 ? 1 : -0.8)
      : (trackTags.some(t => candTags.includes(t)) ? 1.2 : -0.4);
    const durScore = durDiff <= 6 ? 3.0 : durDiff <= 15 ? 2.0 : durDiff <= 55 ? 0.9 : durDiff <= 90 ? 0.1 : -2.5;
    const viewScore = Math.min(2.2, Math.log10(Math.max(100, c.views || 100)) / 3.8);
    const officialBoost = /official|topic|audio|mv|music video|lyric/i.test(`${c.title} ${c.channel}`) ? 0.5 : 0;
    const medleyPenalty = /mashup|medley|1 hour|1 giờ|full album|playlist|nonstop|tuyển tập|reaction|karaoke|beat/i.test(c.title) && !/mashup|x /i.test(track.title) ? -4.0 : 0;
    return { ...c, durDiff, preScore: durScore + viewScore + sameVersion + officialBoost + medleyPenalty - c.queryRank * 0.4 };
  }).sort((a, b) => b.preScore - a.preScore);

  const toInspect = scored.slice(0, 4);
  const inspected = [];
  let best = null;
  let bestRank = -Infinity;

  for (const cand of toInspect) {
    try {
      const watch = await fetchYouTubeWatch(cand.id, cand);
      if (!watch) continue;
      const durDiff = realDur > 0 ? Math.abs(watch.durSec - realDur) : 0;
      const hasHeat = watch.heatmap.length >= 25;
      const hasChap = watch.chapters.length >= 2;
      const candTags = versionTokens(watch.title);
      const versionMismatch = trackTags.length > 0 && !trackTags.some(t => candTags.includes(t));

      const item = {
        ...watch,
        durDiff,
        versionMismatch,
        hasHeat
      };
      inspected.push(item);

      let rank = 0;
      if (hasHeat) rank += 100;
      if (hasChap) rank += 10;
      if (realDur > 0) {
        if (durDiff <= 6) rank += 45;
        else if (durDiff <= 15) rank += 30;
        else if (durDiff <= 65) rank += 12;
        else rank -= 60;
      }
      if (versionMismatch) rank -= 28;
      rank += Math.min(18, Math.log10(Math.max(100, watch.views || 100)) * 2.2);

      if (rank > bestRank) {
        bestRank = rank;
        best = item;
      }
      // Early exit if we found an exact-duration high-view video with Most Replayed heatmap!
      if (hasHeat && realDur > 0 && durDiff <= 8 && !versionMismatch && watch.views >= 100000) {
        break;
      }
      await sleep(280);
    } catch {
      // ignore individual watch fetch failures
    }
  }

  return { candidatesChecked: toInspect.length, best, inspected };
}

function pickBestYtCandidate(track, ytRecord, realDur) {
  if (!ytRecord) return null;
  const list = Array.isArray(ytRecord.inspected) && ytRecord.inspected.length
    ? ytRecord.inspected
    : (ytRecord.best ? [ytRecord.best] : []);
  if (!list.length) return null;
  const trackTags = versionTokens(`${track.title} ${track.artist}`);
  let best = null;
  let bestRank = -Infinity;
  for (const w of list) {
    const durDiff = realDur > 0 ? Math.abs((w.durSec || 0) - realDur) : 0;
    const hasHeat = Array.isArray(w.heatmap) && w.heatmap.length >= 25;
    const hasChap = Array.isArray(w.chapters) && w.chapters.length >= 2;
    const candTags = versionTokens(w.title);
    const versionMismatch = trackTags.length > 0 && !trackTags.some(t => candTags.includes(t));
    let rank = 0;
    if (hasHeat) rank += 100;
    if (hasChap) rank += 10;
    if (durDiff <= 6) rank += 45;
    else if (durDiff <= 15) rank += 30;
    else if (durDiff <= 65) rank += 12;
    else rank -= 60;
    if (versionMismatch) rank -= 28;
    rank += Math.min(18, Math.log10(Math.max(100, w.views || 100)) * 2.2);
    if (rank > bestRank) {
      bestRank = rank;
      best = { ...w, durDiff, versionMismatch, hasHeat };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Precision Fusion: Align YouTube Most Replayed + Acoustic Chorus/Drop DSP
// ---------------------------------------------------------------------------

function resampleArray(arr, outLen) {
  if (!arr || !arr.length) return new Float32Array(outLen);
  const out = new Float32Array(outLen);
  if (arr.length === 1) {
    out.fill(arr[0]);
    return out;
  }
  for (let i = 0; i < outLen; i++) {
    const pos = (i / (outLen - 1)) * (arr.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(arr.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = arr[lo] * (1 - frac) + arr[hi] * frac;
  }
  return out;
}

function smoothCurve(arr, radius = 2) {
  const n = arr.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0, wSum = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= n) continue;
      const w = Math.exp(-(k * k) / (2 * Math.max(0.8, radius * 0.65) ** 2));
      sum += arr[j] * w;
      wSum += w;
    }
    out[i] = wSum ? sum / wSum : arr[i];
  }
  return out;
}

function pearson(a, b, start, end) {
  let ma = 0, mb = 0, cnt = 0;
  for (let i = start; i < end; i++) {
    ma += a[i];
    mb += b[i];
    cnt++;
  }
  if (cnt < 10) return 0;
  ma /= cnt;
  mb /= cnt;
  let num = 0, da = 0, db = 0;
  for (let i = start; i < end; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  return denom > 1e-9 ? num / denom : 0;
}

function sampleYtHeatAtSec(heatmap, ytDur, tSec) {
  if (!heatmap || !heatmap.length || tSec < 0 || tSec > ytDur) return 0;
  // Ignore artificial YouTube 0:00 start spike in first 6 seconds
  if (tSec < Math.min(8, ytDur * 0.05)) return 0.15;
  // Find bracketed bin
  const n = heatmap.length;
  const idx = clamp(Math.floor((tSec / Math.max(1, ytDur)) * n), 0, n - 1);
  return clamp(heatmap[idx].v, 0, 1);
}

function alignYouTubeHeatmap(ytBest, audio) {
  if (!ytBest || !ytBest.heatmap || ytBest.heatmap.length < 25) return null;
  const realDur = audio.duration;
  const nSec = audio.rms.length;
  const ytDur = ytBest.durSec || (ytBest.heatmap[ytBest.heatmap.length - 1].t + ytBest.heatmap[ytBest.heatmap.length - 1].d);
  if (!ytDur || ytDur < 30 || nSec < 35) return null;

  const durDiff = Math.abs(ytDur - realDur);
  if (durDiff > 80) return null;

  // Acoustic target curve (chorus + energy) for cross-correlation alignment
  const acousticRef = new Float32Array(nSec);
  for (let i = 0; i < nSec; i++) {
    acousticRef[i] = 0.55 * (audio.rec[i] / 1000) + 0.30 * (audio.rms[i] / 1000) + 0.15 * (audio.vocal[i] / 1000);
  }
  const acSmooth = smoothCurve(acousticRef, 3);

  // Case 1: Close duration (<= 8s diff) -> check small lags [-5..+5]
  // Case 2: MV/intro offset (8..80s diff) -> scan lags covering intro/outro differences
  const diffSigned = ytDur - realDur; // positive if YT is longer (MV intro/outro)
  let lagMin = -6, lagMax = 6;
  if (durDiff > 8) {
    if (diffSigned > 0) {
      lagMin = -6;
      lagMax = Math.min(75, Math.ceil(diffSigned) + 8);
    } else {
      lagMin = Math.max(-75, Math.floor(diffSigned) - 8);
      lagMax = 6;
    }
  }

  let bestLag = 0;
  let bestCorr = -Infinity;
  let bestCurve = null;

  const evalStart = Math.floor(nSec * 0.08);
  const evalEnd = Math.floor(nSec * 0.92);

  for (let lag = lagMin; lag <= lagMax; lag++) {
    // ytTime = realTime + lag
    const curve = new Float32Array(nSec);
    for (let t = 0; t < nSec; t++) {
      curve[t] = sampleYtHeatAtSec(ytBest.heatmap, ytDur, t + lag);
    }
    const corr = pearson(curve, acSmooth, evalStart, evalEnd);
    // Slight preference for lag near 0 when durations nearly match
    const prior = durDiff <= 8 ? -Math.abs(lag) * 0.015 : 0;
    if (corr + prior > bestCorr) {
      bestCorr = corr + prior;
      bestLag = lag;
      bestCurve = curve;
    }
  }

  const rawCorr = pearson(bestCurve, acSmooth, evalStart, evalEnd);

  // Acceptance criteria:
  // - If duration matches closely (<= 10s) and NOT versionMismatch, accept directly (crowd replay beats pure acoustics!)
  // - If duration differs > 10s or versionMismatch, require positive correlation so we never misalign a remix/MV!
  const directMatch = durDiff <= 10 && !ytBest.versionMismatch;
  const offsetMatch = durDiff > 10 && !ytBest.versionMismatch && rawCorr >= 0.22;
  const looseMatch = ytBest.versionMismatch && durDiff <= 15 && rawCorr >= 0.35;

  if (!directMatch && !offsetMatch && !looseMatch) {
    return null;
  }

  // Re-normalize aligned YouTube curve cleanly on [8%..92%]
  let maxV = 0;
  for (let t = evalStart; t < evalEnd; t++) {
    if (bestCurve[t] > maxV) maxV = bestCurve[t];
  }
  if (maxV < 0.15) return null;
  for (let t = 0; t < nSec; t++) {
    bestCurve[t] = clamp(bestCurve[t] / maxV, 0, 1);
  }

  return {
    curve: smoothCurve(bestCurve, 2),
    lag: bestLag,
    corr: Math.round(rawCorr * 100) / 100,
    mode: directMatch ? 'yt-exact' : 'yt-aligned',
    videoId: ytBest.id,
    videoTitle: ytBest.title,
    views: ytBest.views,
    chapters: (ytBest.chapters || [])
      .map(ch => ({ t: Math.round(ch.t - bestLag), title: ch.title }))
      .filter(ch => ch.t >= 5 && ch.t <= realDur - 10)
  };
}

function snapToPhraseStart(peakSec, audio, isRemix) {
  const nSec = audio.rms.length;
  const searchBack = isRemix ? 7 : 8;
  const minT = Math.max(4, peakSec - searchBack);
  const maxT = Math.min(nSec - 2, peakSec + 1);

  let bestT = peakSec;
  let bestScore = -Infinity;

  for (let t = minT; t <= maxT; t++) {
    const entry = audio.entry[t] / 1000;
    const rms = audio.rms[t] / 1000;
    const rmsNext = audio.rms[Math.min(nSec - 1, t + 2)] / 1000;
    const rmsPrev = audio.rms[Math.max(0, t - 2)] / 1000;
    const bassJump = Math.max(0, (audio.bass[t] - audio.bass[Math.max(0, t - 2)]) / 1000);
    const vocalJump = Math.max(0, (audio.vocal[t] - audio.vocal[Math.max(0, t - 2)]) / 1000);
    // Favor true musical entries right before or at the peak (not silent valleys!)
    const proximity = 1 - Math.abs(peakSec - t) / (searchBack + 3);
    const notSilent = rms >= 0.25 || rmsNext >= 0.45 ? 1 : 0.2;
    const lift = Math.max(0, rmsNext - rmsPrev);
    const score = (
      entry * 0.45 +
      lift * 0.28 +
      (isRemix ? bassJump * 0.30 : vocalJump * 0.22) +
      proximity * 0.20
    ) * notSilent;

    if (score > bestScore) {
      bestScore = score;
      bestT = t;
    }
  }
  return bestT;
}

function matchChapterLabel(t, chapters) {
  if (!chapters || !chapters.length) return '';
  let nearest = null;
  let bestD = 12;
  for (const ch of chapters) {
    const d = Math.abs(ch.t - t);
    if (d < bestD) {
      bestD = d;
      nearest = ch;
    }
  }
  if (!nearest) return '';
  const raw = nearest.title.trim();
  if (/chorus|điệp khúc/i.test(raw)) return 'Điệp khúc';
  if (/hook/i.test(raw)) return 'Đoạn Hook';
  if (/bridge/i.test(raw)) return 'Bridge';
  if (/drop/i.test(raw)) return 'Drop bùng nổ';
  if (/solo/i.test(raw)) return 'Solo nhạc cụ';
  if (/outro/i.test(raw)) return 'Cao trào kết';
  return '';
}

function fuseTrackMarkers(track, audio, ytBest) {
  const duration = Math.round(audio.duration);
  const nSec = audio.rms.length;
  const tags = versionTokens(`${track.title} ${track.artist}`);
  const isRemix = tags.includes('remix');
  const isLive = tags.includes('live');
  const isInst = tags.includes('inst');

  // --- Short tracks (< 45s): 1 crisp main climax/hook marker ---
  if (duration < 45) {
    const startT = Math.max(2, Math.floor(nSec * 0.14));
    const endT = Math.max(startT + 1, Math.floor(nSec * 0.72));
    let bestT = startT;
    let bestVal = -Infinity;
    for (let t = startT; t <= endT; t++) {
      const val = 0.50 * (audio.entry[t] / 1000) + 0.35 * (audio.rms[t] / 1000) + 0.15 * (audio.vocal[t] / 1000);
      if (val > bestVal) {
        bestVal = val;
        bestT = t;
      }
    }
    const rawCurve = Float32Array.from(audio.rms, (v, i) => 0.65 * (v / 1000) + 0.35 * (audio.entry[i] / 1000));
    const hm48 = Array.from(resampleArray(smoothCurve(rawCurve, 1), 48), v => Math.round(clamp(v, 0.08, 1) * 100));
    return {
      d: duration,
      src: 'audio',
      h: hm48,
      m: [{
        t: bestT,
        k: 'hook',
        l: 'Hook chính',
        s: isRemix ? 'Đoạn drop nổi bật' : 'Đoạn cao trào',
        p: 1
      }]
    };
  }

  // --- Full-length tracks (>= 45s) ---
  const ytAligned = alignYouTubeHeatmap(ytBest, audio);

  // Build combined interest score & visual heatmap curve
  const interest = new Float32Array(nSec);
  const visualCurve = new Float32Array(nSec);

  for (let t = 0; t < nSec; t++) {
    const rms = audio.rms[t] / 1000;
    const rec = audio.rec[t] / 1000;
    const vocal = audio.vocal[t] / 1000;
    const bass = audio.bass[t] / 1000;
    const entry = audio.entry[t] / 1000;
    const acChorus = isRemix
      ? (0.38 * rec + 0.30 * rms + 0.22 * bass + 0.10 * entry)
      : (0.48 * rec + 0.28 * rms + 0.14 * vocal + 0.10 * entry);

    if (ytAligned) {
      const yt = ytAligned.curve[t];
      interest[t] = 0.64 * yt + 0.24 * acChorus + 0.12 * rms;
      visualCurve[t] = 0.72 * yt + 0.28 * acChorus;
    } else {
      interest[t] = acChorus;
      visualCurve[t] = 0.60 * acChorus + 0.40 * rms;
    }
  }

  const smoothInterest = smoothCurve(interest, 3);
  const smoothVisual = smoothCurve(visualCurve, 2);

  // Normalize visual heatmap to 48 compact integers [8..100] with gentle edge taper
  let vMin = Infinity, vMax = -Infinity;
  for (let t = 0; t < nSec; t++) {
    if (smoothVisual[t] < vMin) vMin = smoothVisual[t];
    if (smoothVisual[t] > vMax) vMax = smoothVisual[t];
  }
  const vSpan = Math.max(1e-5, vMax - vMin);
  const normVisual = Float32Array.from(smoothVisual, (v, i) => {
    const edge = Math.min(1, i / Math.max(3, nSec * 0.04), (nSec - 1 - i) / Math.max(3, nSec * 0.04));
    return clamp(((v - vMin) / vSpan) * (0.35 + 0.65 * edge), 0.06, 1);
  });
  const hm48 = Array.from(resampleArray(normVisual, 48), v => Math.round(clamp(v, 0.06, 1) * 100));

  // Target 3-5 quality points depending on duration
  const targetCount = duration < 115 ? 3 : duration < 215 ? 4 : 5;
  const minGapSec = Math.max(20, Math.round(duration * 0.115));
  const loBound = Math.max(12, Math.round(duration * 0.09));
  const hiBound = Math.min(nSec - 14, Math.round(duration * 0.90));

  // Find candidate local maxima
  const candidates = [];
  for (let t = loBound; t <= hiBound; t++) {
    const val = smoothInterest[t];
    if (
      val >= smoothInterest[t - 1] &&
      val >= smoothInterest[t + 1] &&
      val >= smoothInterest[Math.max(loBound, t - 3)] &&
      val >= smoothInterest[Math.min(hiBound, t + 3)]
    ) {
      candidates.push({
        rawT: t,
        score: val,
        ytVal: ytAligned ? ytAligned.curve[t] : 0,
        recVal: audio.rec[t] / 1000,
        rmsVal: audio.rms[t] / 1000,
        bassVal: audio.bass[t] / 1000
      });
    }
  }

  // Sort by score descending and greedily pick well-spaced peaks
  candidates.sort((a, b) => b.score - a.score);
  const chosen = [];
  for (const c of candidates) {
    if (chosen.length >= targetCount) break;
    const snappedT = clamp(snapToPhraseStart(c.rawT, audio, isRemix), loBound - 4, hiBound);
    // Anti-crowding spacing guard (prevents overlapping dots on 320px mobile screens)
    if (chosen.every(p => Math.abs(p.t - snappedT) >= minGapSec)) {
      chosen.push({ ...c, t: snappedT });
    }
  }

  // Fallback fill if a flat/ambient song had too few strict local maxima
  if (chosen.length < 3) {
    const fallbackFracs = [0.28, 0.54, 0.76];
    for (const frac of fallbackFracs) {
      if (chosen.length >= 3) break;
      const baseT = Math.round(duration * frac);
      const snappedT = clamp(snapToPhraseStart(baseT, audio, isRemix), loBound, hiBound);
      if (chosen.every(p => Math.abs(p.t - snappedT) >= minGapSec * 0.85)) {
        chosen.push({
          rawT: baseT,
          t: snappedT,
          score: smoothInterest[snappedT] || 0.5,
          ytVal: ytAligned ? ytAligned.curve[snappedT] : 0,
          recVal: audio.rec[snappedT] / 1000,
          rmsVal: audio.rms[snappedT] / 1000,
          bassVal: audio.bass[snappedT] / 1000
        });
      }
    }
  }

  // Determine Primary Hook (#1) and Most Replayed (#2) before sorting chronologically
  chosen.sort((a, b) => b.score - a.score);

  // Pick Primary Hook: highest-scoring peak in [14%..76%] if available (otherwise overall #1)
  let primaryIdx = chosen.findIndex(c => c.t >= duration * 0.14 && c.t <= duration * 0.78);
  if (primaryIdx < 0) primaryIdx = 0;
  // If overall #1 is a massive YouTube viral spike (>1.18x stronger than primaryIdx), trust the crowd!
  if (ytAligned && primaryIdx !== 0 && chosen[0].ytVal > chosen[primaryIdx].ytVal * 1.18) {
    primaryIdx = 0;
  }
  chosen[primaryIdx].isPrimary = true;

  // Pick standout "Most Replayed" peak (distinct from primary if YouTube data exists and peak is strong)
  let hotIdx = -1;
  if (ytAligned) {
    let bestYt = 0;
    for (let i = 0; i < chosen.length; i++) {
      if (i === primaryIdx) continue;
      if (chosen[i].ytVal > bestYt) {
        bestYt = chosen[i].ytVal;
        hotIdx = i;
      }
    }
    if (bestYt < 0.45) hotIdx = -1;
  } else {
    // Acoustic-only: second-strongest peak gets 'hot'
    hotIdx = primaryIdx === 0 ? 1 : 0;
  }
  if (hotIdx >= 0 && chosen[hotIdx]) chosen[hotIdx].isHot = true;

  // Sort chronologically for natural musical labeling (Điệp khúc 1 -> Điệp khúc 2 -> Bridge/Cao trào)
  chosen.sort((a, b) => a.t - b.t);

  let chorusOrdinal = 0;
  let dropOrdinal = 0;
  let instOrdinal = 0;
  const markers = chosen.map((c) => {
    const pct = c.t / duration;
    const chHint = ytAligned ? matchChapterLabel(c.t, ytAligned.chapters) : '';
    const isDrop = isRemix && c.bassVal >= 0.65 && pct >= 0.16;

    // Determine concise, non-redundant section description (`s`)
    let section = chHint;
    if (!section) {
      if (isDrop) {
        dropOrdinal++;
        section = dropOrdinal === 1 ? 'Drop 1' : dropOrdinal === 2 ? 'Drop 2' : 'Drop cao trào';
      } else if (isInst) {
        instOrdinal++;
        section = pct < 0.42 ? (instOrdinal === 1 ? 'Giai điệu chính' : 'Chuyển đoạn êm')
          : pct < 0.74 ? 'Cao trào nhạc cụ'
          : 'Đoạn kết sâu lắng';
      } else if (pct < 0.21) {
        section = 'Đoạn mở cuốn';
      } else if (pct >= 0.74) {
        section = c.rmsVal >= 0.72 ? 'Điệp khúc cuối' : 'Bridge bùng nổ';
      } else if (c.recVal >= 0.48 || pct >= 0.21) {
        chorusOrdinal++;
        if (chorusOrdinal === 1) section = isLive ? 'Điệp khúc 1 (Live)' : 'Điệp khúc 1';
        else if (chorusOrdinal === 2) section = isLive ? 'Điệp khúc 2 (Live)' : 'Điệp khúc 2';
        else section = pct > 0.65 ? 'Điệp khúc bùng nổ' : `Điệp khúc ${chorusOrdinal}`;
      } else {
        section = 'Đoạn cao trào';
      }
    }

    // Determine marker kind (`k`), concise badge title (`l`), and non-redundant detail (`s`)
    let k = 'peak';
    let l = section;
    let s = '';

    if (c.isPrimary) {
      k = 'hook';
      l = 'Hook chính';
      s = section;
    } else if (c.isHot) {
      k = 'hot';
      l = ytAligned ? 'Nghe nhiều nhất' : 'Đoạn nghe nhiều';
      s = section;
    } else if (isDrop) {
      k = 'drop';
      l = section;
      s = dropOrdinal === 1 ? 'Nhịp vào mạnh' : 'Bùng nổ';
    } else if (pct >= 0.72) {
      k = 'peak';
      l = 'Cao trào';
      s = section === 'Đoạn cao trào' ? 'Đoạn cuối' : section;
    } else if (section.startsWith('Điệp khúc')) {
      k = 'chorus';
      l = section;
      s = '';
    } else {
      k = 'peak';
      l = section;
      s = '';
    }

    const out = s ? { t: c.t, k, l, s } : { t: c.t, k, l };
    if (c.isPrimary) out.p = 1;
    return out;
  });

  const entry = {
    d: duration,
    src: ytAligned ? ytAligned.mode : 'audio',
    h: hm48,
    m: markers
  };
  if (ytAligned?.videoId) entry.yt = ytAligned.videoId;
  return entry;
}

// ---------------------------------------------------------------------------
// Main Orchestrator
// ---------------------------------------------------------------------------

async function fetchCatalog() {
  let url = `${SUPABASE_URL}/rest/v1/pink_tune_tracks?select=id,title,artist,storage_path,duration_seconds,file_size,created_at&is_published=eq.true&order=created_at.asc`;
  if (singleTrackId) {
    url = `${SUPABASE_URL}/rest/v1/pink_tune_tracks?select=id,title,artist,storage_path,duration_seconds,file_size,created_at&id=eq.${encodeURIComponent(singleTrackId)}`;
  }
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`
    }
  });
  if (!res.ok) throw new Error(`Supabase catalog fetch failed: ${res.status}`);
  return await res.json();
}

async function main() {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const tracks = await fetchCatalog();
  console.log(`Catalog loaded: ${tracks.length} track(s). Cache dir: ${CACHE_DIR}`);

  const existingOut = await readJsonSafe(OUTPUT_PATH, { version: 1, tracks: {}, byKey: {} });
  const audioCache = await readJsonSafe(AUDIO_CACHE_PATH, {});
  const ytCache = await readJsonSafe(YT_CACHE_PATH, {});

  const targets = onlyMissing
    ? tracks.filter(t => !existingOut.tracks?.[t.id])
    : tracks;

  console.log(`Target tracks to process: ${targets.length}`);

  const runAudio = !recomputeOnly && (stageMode === 'all' || stageMode === 'audio');
  const runYt = !recomputeOnly && (stageMode === 'all' || stageMode === 'yt');
  const runFuse = recomputeOnly || stageMode === 'all' || stageMode === 'fuse';

  if (runAudio) {
    // Stage 1: Real Supabase audio analysis (concurrency 4 via IPv4 curl + ffmpeg)
    const needAudio = targets.filter(t => !audioCache[t.id]);
    if (needAudio.length) {
      console.log(`[Stage 1] Analyzing real Supabase audio for ${needAudio.length} tracks...`);
      let done = 0;
      const t0 = Date.now();
      await runPool(needAudio, 4, async track => {
        try {
          audioCache[track.id] = await analyzeTrackAudio(track);
        } catch (err) {
          console.error(`  [Audio ERR] ${track.title}: ${err.message}`);
        }
        done++;
        if (done % 5 === 0 || done === needAudio.length) {
          const sec = ((Date.now() - t0) / 1000).toFixed(1);
          console.log(`  Audio progress: ${done}/${needAudio.length} (${sec}s)`);
          await writeJsonAtomic(AUDIO_CACHE_PATH, audioCache);
        }
      });
      await writeJsonAtomic(AUDIO_CACHE_PATH, audioCache);
    } else {
      console.log('[Stage 1] Audio cache already complete.');
    }
  }

  if (runYt) {
    // Stage 2: Online YouTube Most Replayed + Chapters lookup (polite concurrency 3 via InnerTube JSON)
    const needYt = targets.filter(t => !ytCache[t.id]);
    if (needYt.length) {
      console.log(`[Stage 2] Fetching YouTube Most Replayed heatmaps for ${needYt.length} tracks...`);
      let done = 0;
      const t0 = Date.now();
      await runPool(needYt, 3, async track => {
        const realDur = audioCache[track.id]?.duration || track.duration_seconds || 0;
        try {
          ytCache[track.id] = await fetchBestYouTubeData(track, realDur);
        } catch (err) {
          console.error(`  [YT ERR] ${track.title}: ${err.message}`);
          ytCache[track.id] = { error: err.message, best: null };
        }
        done++;
        if (done % 10 === 0 || done === needYt.length) {
          const sec = ((Date.now() - t0) / 1000).toFixed(1);
          console.log(`  YouTube progress: ${done}/${needYt.length} (${sec}s)`);
          await writeJsonAtomic(YT_CACHE_PATH, ytCache);
        }
      });
      await writeJsonAtomic(YT_CACHE_PATH, ytCache);
    } else {
      console.log('[Stage 2] YouTube cache already complete.');
    }
  }

  if (!runFuse) {
    console.log(`Stage "${stageMode}" finished cleanly.`);
    return;
  }

  // Stage 3: Precision Fusion -> track-hooks.json
  console.log('[Stage 3] Fusing YouTube Most Replayed + Acoustic DSP into track-hooks.json...');
  const outTracks = onlyMissing || singleTrackId ? { ...(existingOut.tracks || {}) } : {};
  const byKey = onlyMissing || singleTrackId ? { ...(existingOut.byKey || {}) } : {};

  const stats = { total: 0, ytExact: 0, ytAligned: 0, audioOnly: 0, shortClips: 0, failed: 0 };

  for (const track of targets) {
    const audio = audioCache[track.id];
    if (!audio || !audio.rms?.length) {
      stats.failed++;
      console.warn(`  [SKIP] Missing audio features for ${track.id} (${track.title})`);
      continue;
    }
    const ytEntry = pickBestYtCandidate(track, ytCache[track.id], audio.duration);
    const fused = fuseTrackMarkers(track, audio, ytEntry);
    outTracks[track.id] = fused;
    byKey[normalizeKey(track.title, track.artist)] = track.id;

    stats.total++;
    if (fused.d < 45) stats.shortClips++;
    else if (fused.src === 'yt-exact') stats.ytExact++;
    else if (fused.src === 'yt-aligned') stats.ytAligned++;
    else stats.audioOnly++;
  }

  const finalPayload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    count: Object.keys(outTracks).length,
    tracks: outTracks,
    byKey
  };

  await writeJsonAtomic(OUTPUT_PATH, finalPayload, false);
  const stat = await fs.stat(OUTPUT_PATH);
  console.log(`\nDONE! Wrote ${OUTPUT_PATH} (${(stat.size / 1024).toFixed(1)} KB)`);
  console.log('Summary:', stats);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
