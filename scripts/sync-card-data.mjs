import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const SOURCE_URL = 'https://playriftbound.com/en-us/card-gallery/';
const sourcePath = resolve(scriptDirectory, 'cards.json');
const outputPath = resolve(scriptDirectory, '../public/data/cards.json');
const imageDirectory = resolve(scriptDirectory, '../public/images');
const maximumCardDropRatio = 0.05;
const maximumNewCards = 500;

async function readExistingCatalog() {
  try {
    const value = JSON.parse(await readFile(outputPath, 'utf8'));
    return Array.isArray(value.cards) ? value : null;
  } catch {
    return null;
  }
}

function thumbnailDetails(card) {
  const source = new URL(String(card.imageUrl ?? ''));
  source.hostname = 'cdn.sanity.io';
  source.pathname = source.pathname.replace(/^\/sanity/, '');
  source.search = 'w=320&auto=format&q=68';
  const hash = source.pathname.match(/\/([a-f0-9]{40})-/i)?.[1]?.slice(0, 12) ?? 'image';
  const safeId = String(card.id ?? '').toLocaleLowerCase().replace(/[^a-z0-9-]/g, '_');
  const filename = `${safeId}-${hash}.webp`;
  return { filename, url: source.toString() };
}

let sourceCards;
try {
  sourceCards = JSON.parse(await readFile(sourcePath, 'utf8'));
} catch (error) {
  throw new Error(`Could not read generated gallery data at ${sourcePath}. Run "python scripts/fetch_cards.py" before syncing.`, { cause: error });
}

if (!Array.isArray(sourceCards) || sourceCards.length < 100) {
  throw new Error('The generated card catalog did not have the expected shape.');
}

const existingCatalog = await readExistingCatalog();

const normalizedCards = sourceCards.map((card) => {
  const thumbnail = thumbnailDetails(card);
  return {
    id: String(card.id ?? ''),
    code: String(card.code ?? ''),
    publicCode: String(card.publicCode ?? ''),
    set: String(card.set ?? ''),
    setName: String(card.setName ?? ''),
    collectorNumber: Number(card.collectorNumber ?? 0),
    name: String(card.name ?? ''),
    ...(card.champion ? { champion: String(card.champion) } : {}),
    type: String(card.type ?? ''),
    rarity: String(card.rarity ?? ''),
    domains: Array.isArray(card.domains) ? card.domains.map((domain) => String(domain)).filter(Boolean) : [],
    energy: Number.isFinite(Number(card.energy)) ? Number(card.energy) : null,
    might: Number.isFinite(Number(card.might)) ? Number(card.might) : null,
    power: Number.isFinite(Number(card.power)) ? Number(card.power) : null,
    orientation: card.orientation === 'landscape' ? 'landscape' : 'portrait',
    isAltArt: card.isAltArt === true,
    isSigned: card.isSigned === true,
    isVariant: card.isVariant === true,
    imageUrl: String(card.imageUrl ?? ''),
    imagePath: `images/${thumbnail.filename}`,
    thumbnailUrl: thumbnail.url,
  };
}).filter((card) => card.id && card.name && card.imageUrl);

const cardsById = new Map();
for (const card of normalizedCards) {
  const existingCard = cardsById.get(card.id);
  if (!existingCard) {
    cardsById.set(card.id, card);
    continue;
  }

  if (JSON.stringify(existingCard) !== JSON.stringify(card)) {
    throw new Error(`The generated card catalog contains conflicting records for card ID ${card.id}.`);
  }
}

const cards = [...cardsById.values()];

if (cards.length < 100) throw new Error('Too few valid cards remained after normalization.');

if (existingCatalog) {
  const existingCards = existingCatalog.cards;
  const maximumCardDrop = Math.max(10, Math.floor(existingCards.length * maximumCardDropRatio));
  const cardDrop = existingCards.length - cards.length;
  if (cardDrop > maximumCardDrop) {
    throw new Error(`Catalog update rejected: card count dropped by ${cardDrop}, above the ${maximumCardDrop}-card safety limit.`);
  }

  const existingIds = new Set(existingCards.map((card) => card.id));
  const newCardCount = cards.filter((card) => !existingIds.has(card.id)).length;
  if (newCardCount > maximumNewCards) {
    throw new Error(`Catalog update rejected: ${newCardCount} new card IDs exceeded the ${maximumNewCards}-card safety limit.`);
  }
}

await mkdir(imageDirectory, { recursive: true });
let downloaded = 0;
let cursor = 0;
const workers = Array.from({ length: 12 }, async () => {
  while (cursor < cards.length) {
    const index = cursor++;
    const card = cards[index];
    const imageFile = resolve(imageDirectory, card.imagePath.slice('images/'.length));
    try {
      await access(imageFile);
    } catch {
      const imageResponse = await fetch(card.thumbnailUrl, { headers: { accept: 'image/webp' } });
      if (!imageResponse.ok) throw new Error(`Thumbnail download failed for ${card.id}: HTTP ${imageResponse.status}`);
      await writeFile(imageFile, Buffer.from(await imageResponse.arrayBuffer()));
      downloaded += 1;
      if (downloaded % 100 === 0) console.log(`Downloaded ${downloaded} thumbnails…`);
    }
  }
});
await Promise.all(workers);

const catalogCards = cards.map(({ thumbnailUrl: _thumbnailUrl, ...card }) => card);
// The gallery has no release dates. New sets are appended when they first appear, which keeps release order.
const sets = [...new Set([...(existingCatalog?.sets ?? []), ...cards.map((card) => card.set)])];
const catalogChanged = !existingCatalog
  || existingCatalog.source !== SOURCE_URL
  || JSON.stringify(existingCatalog.sets) !== JSON.stringify(sets)
  || JSON.stringify(existingCatalog.cards) !== JSON.stringify(catalogCards);

await mkdir(dirname(outputPath), { recursive: true });
if (catalogChanged) {
  await writeFile(outputPath, `${JSON.stringify({
    source: SOURCE_URL,
    generatedAt: new Date().toISOString(),
    sets,
    cards: catalogCards,
  })}\n`, 'utf8');
}

if (catalogChanged) {
  console.log(`Wrote ${catalogCards.length} cards and ${downloaded} new thumbnails to ${outputPath}`);
} else {
  console.log(`Catalog unchanged at ${catalogCards.length} cards; downloaded ${downloaded} missing thumbnails.`);
}
