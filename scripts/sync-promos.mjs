// Imports promo printings from the RiftHunt API into src/promo-cards.json.
// Run it after sync-card-data.mjs: a promo is only accepted when it matches a card in the gallery catalog.
// Any problem at RiftHunt leaves the current promos in place, so it can never block the gallery update.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { checkDrop, fetchSetCards, fetchSets, imageOf, normalize, readCards, root, saveImages, slug, warn, writeCards } from './rifthunt.mjs';

// RiftHunt's promo sets, with the word that sets their cards apart from other promos.
const PROMO_SETS = { opp: '', pr: '', jdg: 'Judge', rftb: 'Bundle', sgn: '' };
// RiftHunt files these under general promos, but players know them by their product.
const PRODUCT_NAMES = { 'pr-139a-166': 'Gift of the Rift' };
const HANDLED_ELSEWHERE = new Set(['kda', 'grft']); // src/special-cards.ts

const outputPath = resolve(root, 'src/promo-cards.json');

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
  const id = `promo-${prefix}-${number}-${total}${note ? `-${slug(note)}` : ''}`;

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
    ...imageOf(source, id),
  };
}

async function main() {
  const existing = await readCards(outputPath);
  const existingById = new Map(existing.map((card) => [card.id, card]));
  const gallery = JSON.parse(await readFile(resolve(root, 'public/data/cards.json'), 'utf8'));
  const catalog = readCatalog(gallery);

  const sources = [];
  for (const code of Object.keys(PROMO_SETS)) sources.push(...await fetchSetCards(code));

  const known = new Set([...Object.keys(PROMO_SETS), ...HANDLED_ELSEWHERE, ...gallery.cards.map((card) => card.set.toLowerCase())]);
  for (const set of await fetchSets()) {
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

  const downloaded = await saveImages(accepted, existing, skipped);
  const promos = [...accepted.values()].sort((left, right) => (
    left.publicCode.localeCompare(right.publicCode, 'en') || left.promo.length - right.promo.length || left.id.localeCompare(right.id, 'en')
  ));
  for (const reason of skipped) warn(`Promo skipped: ${reason}.`);
  checkDrop(existing.length, promos.length, 'promos');

  await writeCards(outputPath, promos);
  console.log(`${promos.length} promos (${promos.filter((card) => !existingById.has(card.id)).length} new), ${downloaded} images downloaded, ${skipped.length} skipped.`);
}

try {
  await main();
} catch (error) {
  warn(`Promos were not updated: ${error.message}.`);
}
