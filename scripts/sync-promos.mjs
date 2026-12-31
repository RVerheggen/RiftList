// Imports promo printings from the RiftHunt API into src/promo-cards.json.
// Run it after sync-card-data.mjs: a promo is only accepted when it matches a card in the gallery catalog.
// Any problem at RiftHunt leaves the current promos in place, so it can never block the gallery update.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API = 'https://api.rifthunt.com';
const HEADERS = { 'user-agent': 'RiftList promo sync' };
// RiftHunt's promo sets, with the word that sets their cards apart from other promos.
const PROMO_SETS = { opp: '', pr: '', jdg: 'Judge', rftb: 'Bundle', sgn: '' };
// RiftHunt files these under general promos, but players know them by their product.
const PRODUCT_NAMES = { 'pr-139a-166': 'Gift of the Rift' };
const HANDLED_ELSEWHERE = new Set(['kda', 'grft']); // src/special-cards.ts
const maximumDropRatio = 0.05;
const minimumImageBytes = 5_000;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = resolve(root, 'src/promo-cards.json');
const imageDirectory = resolve(root, 'public/images');

const pause = (milliseconds) => new Promise((done) => setTimeout(done, milliseconds));
const normalize = (value) => value.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slug = (value) => normalize(value).replaceAll(' ', '-');

function warn(message) {
  console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `Warning: ${message}`);
}

async function request(url) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response;
}

async function fetchPromoSet(code) {
  const cards = [];
  let path = `/cards/search?q=s:${code}&unique=prints`;
  while (path) {
    const page = await (await request(new URL(path, API))).json();
    if (!Array.isArray(page.data)) throw new Error(`Unexpected answer for set ${code}.`);
    cards.push(...page.data);
    path = page.has_more ? page.next_page : null;
    await pause(150);
  }
  return cards;
}

function readCatalog(catalog) {
  const byTotal = new Map();
  for (const card of catalog.cards) {
    const total = card.publicCode.match(/^[^-]+-\d+[a-z]?\/(\d+)$/)?.[1];
    if (total && !byTotal.has(Number(total))) byTotal.set(Number(total), card.set);
  }
  const names = (card) => {
    // The gallery adds a suffix to some Proving Grounds names: "Dark Child, Starter" and "Tibbers, Annie".
    const titles = [normalize(card.name), normalize(card.name.split(', ')[0])];
    return card.champion ? [...titles, ...titles.map((title) => `${normalize(card.champion)} ${title}`)] : titles;
  };
  return { cards: catalog.cards, byTotal, hasName: (card, name) => names(card).includes(normalize(name)) };
}

// Returns the card, or throws with the reason to skip it.
function toPromoCard(source, catalog) {
  const [prefix, number, total] = String(source.riftbound_id).toLowerCase().split('-');
  if (!/^\d+[a-z]?$/.test(number ?? '') || !/^\d+$/.test(total ?? '')) throw new Error('has no card number');
  const set = prefix === 'sgn' ? 'SGN' : catalog.byTotal.get(Number(total));
  if (!set) throw new Error(`belongs to an unknown set of ${total} cards`);

  const sameName = catalog.cards.filter((card) => catalog.hasName(card, source.oracle_name));
  if (!sameName.length) throw new Error('has a name that is not in the gallery');
  const base = set === 'SGN' ? sameName[0]
    : sameName.find((card) => card.set === set && card.collectorNumber === Number.parseInt(number, 10));
  if (!base) throw new Error(`has a number that belongs to another card in ${set}`);

  const note = source.name.startsWith(source.oracle_name)
    ? source.name.slice(source.oracle_name.length).replace(/[()]/g, ' ').trim() : '';
  const kind = note || PRODUCT_NAMES[`${prefix}-${number}-${total}`] || PROMO_SETS[prefix];
  const promo = kind ? `${kind} promo` : 'Promo';
  const image = new URL(source.images?.normal ?? '');
  if (image.hostname !== 'images.rifthunt.com') throw new Error('has an image on an unexpected site');
  const id = `promo-${prefix}-${number}-${total}${note ? `-${slug(note)}` : ''}`;
  const version = slug(image.searchParams.get('v') ?? '') || 'image';

  return {
    id,
    code: `${set}-${number}`,
    publicCode: `${set}-${number}/${total}`,
    set,
    setName: set === 'SGN' ? 'Secret Garden' : base.setName,
    collectorNumber: Number.parseInt(number, 10),
    name: base.name,
    type: base.type,
    rarity: 'Promo',
    domains: base.domains,
    energy: base.energy,
    might: base.might,
    power: base.power,
    orientation: base.orientation,
    isAltArt: false,
    isSigned: false,
    isVariant: true,
    promo,
    imageUrl: image.toString(),
    imagePath: `images/${id}-${version}.webp`,
  };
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

async function main() {
  const existing = JSON.parse(await readFile(outputPath, 'utf8').catch(() => '[]'));
  const existingById = new Map(existing.map((card) => [card.id, card]));
  const gallery = JSON.parse(await readFile(resolve(root, 'public/data/cards.json'), 'utf8'));
  const catalog = readCatalog(gallery);

  const sources = [];
  for (const code of Object.keys(PROMO_SETS)) sources.push(...await fetchPromoSet(code));

  const known = new Set([...Object.keys(PROMO_SETS), ...HANDLED_ELSEWHERE, ...gallery.cards.map((card) => card.set.toLowerCase())]);
  const { data: riftHuntSets } = await (await request(`${API}/sets`)).json();
  for (const set of riftHuntSets ?? []) {
    if (set.card_count > 0 && !known.has(set.code) && Date.parse(set.release_date) <= Date.now()) warn(`RiftHunt has a set that RiftList does not import: ${set.name} (${set.code}).`);
  }

  const accepted = new Map();
  const labels = new Set();
  const skipped = [];
  for (const source of sources) {
    try {
      const card = toPromoCard(source, catalog);
      const label = `${card.publicCode} ${card.promo}`;
      if (accepted.has(card.id) || labels.has(label)) throw new Error('is listed twice');
      accepted.set(card.id, card);
      labels.add(label);
    } catch (error) {
      skipped.push(`${source.riftbound_id} ${source.name} ${error.message}`);
    }
  }

  await mkdir(imageDirectory, { recursive: true });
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
        skipped.push(`${card.publicCode} ${card.name} (${card.promo}) ${error.message}`);
      }
    }
  }));

  const promos = [...accepted.values()].sort((left, right) => (
    left.publicCode.localeCompare(right.publicCode, 'en') || left.promo.length - right.promo.length || left.id.localeCompare(right.id, 'en')
  ));
  for (const reason of skipped) warn(`Promo skipped: ${reason}.`);
  if (existing.length - promos.length > Math.max(10, existing.length * maximumDropRatio)) {
    throw new Error(`the number of promos would drop from ${existing.length} to ${promos.length}`);
  }

  const output = `[\n${promos.map((card) => JSON.stringify(card)).join(',\n')}\n]\n`;
  if (output !== await readFile(outputPath, 'utf8').catch(() => '')) await writeFile(outputPath, output, 'utf8');
  console.log(`${promos.length} promos (${promos.filter((card) => !existingById.has(card.id)).length} new), ${downloaded} images downloaded, ${skipped.length} skipped.`);
}

try {
  await main();
} catch (error) {
  warn(`Promos were not updated: ${error.message}.`);
}
