// Shared by the scripts that import cards from the RiftHunt API.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const API = 'https://api.rifthunt.com';
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HEADERS = { 'user-agent': 'RiftList card sync' };
const minimumImageBytes = 5_000;
const maximumDropRatio = 0.05;

export const pause = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
export const normalize = (value) => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const slug = (value) => normalize(value).replaceAll(' ', '-');

export function warn(message) {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `Warning: ${message}`);
}

// Waits and tries again when RiftHunt asks to slow down.
export async function request(url, attempt = 1) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (response.status === 429 && attempt < 5) {
    const seconds = Number(response.headers.get('retry-after')) || attempt * 10;
    await pause(Math.min(seconds, 60) * 1_000);
    return request(url, attempt + 1);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response;
}

export async function fetchSets() {
  const { data } = await (await request(`${API}/sets`)).json();
  if (!Array.isArray(data)) throw new Error('Unexpected answer for the list of sets');
  return data;
}

export async function fetchSetCards(code) {
  const cards = [];
  let path = `/cards/search?q=s:${code}&unique=prints`;
  while (path) {
    const page = await (await request(new URL(path, API))).json();
    if (!Array.isArray(page.data)) throw new Error(`Unexpected answer for set ${code}`);
    cards.push(...page.data);
    path = page.has_more ? page.next_page : null;
    await pause(750);
  }
  return cards;
}

export async function readCards(path) {
  return JSON.parse(await readFile(path, 'utf8').catch(() => '[]'));
}

export function imageOf(source, id) {
  const image = new URL(source.images?.normal ?? '');
  if (image.hostname !== 'images.rifthunt.com') throw new Error('has an image on an unexpected site');
  const version = slug(image.searchParams.get('v') ?? '') || 'image';
  return { imageUrl: image.toString(), imagePath: `images/${id}-${version}.webp` };
}

async function saveImage(card) {
  const file = resolve(root, 'public', card.imagePath);
  if ((await stat(file).catch(() => null))?.size >= minimumImageBytes) return false;
  const bytes = Buffer.from(await (await request(card.imageUrl)).arrayBuffer());
  const isWebp = bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
  if (!isWebp || bytes.length < minimumImageBytes) throw new Error('has a broken image');
  await writeFile(file, bytes);
  return true;
}

// Downloads the images. A card without a good image keeps its previous version, or is left out when it is new.
export async function saveImages(accepted, existing, skipped) {
  const existingById = new Map(existing.map((card) => [card.id, card]));
  await mkdir(resolve(root, 'public/images'), { recursive: true });
  let downloaded = 0;
  const queue = [...accepted.values()];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let card = queue.shift(); card; card = queue.shift()) {
      try {
        if (await saveImage(card)) {
          downloaded += 1;
          await pause(400);
        }
      } catch (error) {
        const previous = existingById.get(card.id);
        if (previous) accepted.set(card.id, previous);
        else accepted.delete(card.id);
        skipped.push(`${card.publicCode} ${card.name} ${error.message}`);
      }
    }
  }));
  return downloaded;
}

export function checkDrop(before, after, kind) {
  if (before - after > Math.max(10, before * maximumDropRatio)) {
    throw new Error(`the number of ${kind} would drop from ${before} to ${after}`);
  }
}

export async function writeCards(path, cards) {
  const output = cards.length ? `[\n${cards.map((card) => JSON.stringify(card)).join(',\n')}\n]\n` : '[]\n';
  if (output !== await readFile(path, 'utf8').catch(() => '')) await writeFile(path, output, 'utf8');
}
