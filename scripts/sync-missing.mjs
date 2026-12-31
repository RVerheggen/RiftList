// Fills cards that Riot's gallery does not show (yet) from the RiftHunt API into src/filled-cards.json.
// Run it after fetch_cards.py and sync-card-data.mjs. The gallery always wins: once it has a card, the filled one is removed.
// Any problem at RiftHunt leaves the current cards in place, so it can never block the gallery update.
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SPECIAL_CARDS } from '../src/special-cards.ts';
import { checkDrop, fetchSetCards, fetchSets, imageOf, readCards, root, saveImages, warn, writeCards } from './rifthunt.mjs';

const outputPath = resolve(root, 'src/filled-cards.json');
const TYPES = new Set(['Unit', 'Spell', 'Legend', 'Gear', 'Battlefield', 'Rune']);
const RARITIES = new Set(['Common', 'Uncommon', 'Rare', 'Epic', 'Showcase']);
const DOMAINS = new Set(['Fury', 'Calm', 'Mind', 'Body', 'Chaos', 'Order', 'Colorless']);
const maximumOvernumbered = 100;

const title = (value) => String(value ?? '').replace(/^./, (letter) => letter.toUpperCase());

export const galleryId = (source) => String(source.riftbound_id).toLowerCase().replace('*', '-star');

// Kinds that RiftHunt is known to file under another set than the one printed on the card.
export function isUnreliable(source) {
  const number = String(source.riftbound_id).toLowerCase().split('-')[1] ?? '';
  if (/^r\d+$/.test(number) || /^r?\d+[b-z]$/.test(number)) return true; // plain and special runes
  return /^t/.test(number) && (!/^t\d+$/.test(number) || source.name.includes('//')); // double-sided tokens
}

// Returns the card in the gallery's format, or throws with the reason to skip it.
export function toCard(source, set, gallery) {
  const [prefix, number, total] = String(source.riftbound_id).toLowerCase().split('-');
  if (prefix !== set.id.toLowerCase()) throw new Error('has a code from another set');
  const parts = number?.match(/^(?:(\d{3})([a-z]?)(\*?)|([rt])(\d{2})([a-z]?))$/);
  if (!parts) throw new Error('has an unusual card number');
  const isShort = Boolean(parts[4]);
  if (isShort ? total !== undefined : Number(total) !== set.total) throw new Error(`does not fit a set of ${set.total} cards`);
  const collectorNumber = Number(parts[1] ?? parts[5]);
  if (!isShort && (collectorNumber < 1 || collectorNumber > set.total + maximumOvernumbered)) throw new Error('has a number outside the set');

  const isAltArt = Boolean(parts[2] || parts[6]);
  const isSigned = Boolean(parts[3]);
  const type = title(source.type);
  const rarity = title(source.rarity);
  const domains = (source.domains ?? []).map(title);
  if (!TYPES.has(type)) throw new Error(`has an unknown type: ${source.type}`);
  if (!RARITIES.has(rarity)) throw new Error(`has an unknown rarity: ${source.rarity}`);
  if (domains.some((domain) => !DOMAINS.has(domain))) throw new Error(`has an unknown domain: ${source.domains}`);
  if (!source.oracle_name?.trim()) throw new Error('has no name');

  // The gallery names a legend by its title and keeps the champion apart.
  const [champion, ...rest] = source.oracle_name.trim().split(', ');
  const isLegend = type === 'Legend' && rest.length > 0;
  const name = isLegend ? rest.join(', ') : source.oracle_name.trim();
  // A reprint takes its details from the gallery, which is more reliable.
  const known = gallery.find((card) => card.name === name && (!isLegend || card.champion === champion));
  const head = `${set.id}-${number.replace('*', '').toUpperCase().replace(/[A-Z]$/, (letter) => letter.toLowerCase())}`;
  const id = galleryId(source);
  const image = imageOf(source, `fill-${id}`);

  return {
    id,
    code: head,
    publicCode: `${head}${isSigned ? '*' : ''}${isShort ? '' : `/${total}`}`,
    set: set.id,
    setName: set.name,
    collectorNumber,
    name,
    ...(isLegend ? { champion } : {}),
    type: known?.type ?? type,
    rarity,
    domains: known?.domains ?? domains,
    energy: known?.energy ?? source.energy ?? 0,
    might: known?.might ?? source.might ?? 0,
    power: known?.power ?? source.power ?? 0,
    orientation: known?.orientation ?? (type === 'Battlefield' ? 'landscape' : 'portrait'),
    isAltArt,
    isSigned,
    isVariant: isAltArt || isSigned,
    ...image,
  };
}

async function main() {
  const existing = await readCards(outputPath);
  const gallery = JSON.parse(await readFile(resolve(root, 'public/data/cards.json'), 'utf8')).cards;
  const covered = new Set([...gallery, ...SPECIAL_CARDS].flatMap((card) => [card.id, card.publicCode.toLowerCase()]));

  // Riot lists a set and its size before the gallery has its cards. Only those sets are filled.
  const sets = JSON.parse(await readFile(resolve(root, 'scripts/gallery-sets.json'), 'utf8').catch(() => '[]'));
  if (!sets.length) throw new Error("Riot's list of sets is missing, run scripts/fetch_cards.py first");
  const riftHuntCodes = new Set((await fetchSets()).map((set) => set.code));

  const accepted = new Map();
  const skipped = [];
  let unreliable = 0;
  for (const set of sets) {
    const code = set.id.toLowerCase();
    if (!riftHuntCodes.has(code)) continue;
    for (const source of await fetchSetCards(code)) {
      if (covered.has(galleryId(source))) continue;
      if (isUnreliable(source)) {
        unreliable += 1;
        continue;
      }
      try {
        const card = toCard(source, set, gallery);
        if (covered.has(card.publicCode.toLowerCase())) continue;
        if (accepted.has(card.id)) throw new Error('is listed twice');
        accepted.set(card.id, card);
      } catch (error) {
        skipped.push(`${source.riftbound_id} ${source.name} ${error.message}`);
      }
    }
  }

  const downloaded = await saveImages(accepted, existing, skipped);
  for (const reason of skipped) warn(`Missing card skipped: ${reason}.`);
  const takenOver = existing.filter((card) => covered.has(card.id) || covered.has(card.publicCode.toLowerCase()));
  checkDrop(existing.length - takenOver.length, accepted.size, 'filled cards');

  const cards = [...accepted.values()].sort((left, right) => left.publicCode.localeCompare(right.publicCode, 'en'));
  await writeCards(outputPath, cards);
  const used = new Set(cards.map((card) => card.imagePath));
  for (const card of existing) {
    if (!used.has(card.imagePath) && /^images\/fill-[a-z0-9-]+\.webp$/.test(card.imagePath)) await rm(resolve(root, 'public', card.imagePath), { force: true });
  }

  const known = new Set(existing.map((card) => card.id));
  console.log(`${cards.length} cards filled from RiftHunt (${cards.filter((card) => !known.has(card.id)).length} new), ${takenOver.length} taken over by the gallery, ${downloaded} images downloaded, ${skipped.length} skipped, ${unreliable} runes and tokens left out.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (error) {
    warn(`Missing cards were not updated: ${error.message}.`);
  }
}
