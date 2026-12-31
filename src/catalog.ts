import filledCards from './filled-cards.json' with { type: 'json' };
import promoCards from './promo-cards.json' with { type: 'json' };
import { SPECIAL_CARDS } from './special-cards.ts';
import type { Card } from './types';

const NASUS_FULL_NAME = 'Nasus, Curator of the Sands';
const NASUS_SHORT_NAME = 'Curator of the Sands';

function withAlias(card: Card, alias: string) {
  return { ...card, aliases: [...new Set([...(card.aliases ?? []), alias])] };
}

function addSpecialCards(cards: Card[]) {
  const known = new Set(cards.flatMap((card) => [card.id, card.publicCode].map((value) => value.toLocaleLowerCase())));
  // Filled cards bridge the time until the gallery has them, so the gallery's version always wins.
  const filled = (filledCards as Card[]).map((card) => ({ ...card, isFilled: true }));
  const special = [...SPECIAL_CARDS, ...filled]
    .filter((card) => !known.has(card.id) && !known.has(card.publicCode.toLocaleLowerCase()));
  // Promos share their code with the regular printing, so only their ID can be compared.
  const promos = (promoCards as Card[]).filter((card) => !known.has(card.id));
  return [...cards, ...[...special, ...promos].map((card) => ({
    ...card,
    isSupplement: true,
    ...(card.rarity === 'Promo' && !card.promo ? { promo: 'Promo' } : {}),
  }))];
}

// Supplements take the champion from the gallery's printing of the same legend.
function addChampions(cards: Card[]) {
  const champions = new Map(cards.flatMap((card) => card.champion ? [[card.name, card.champion] as const] : []));
  return cards.map((card) => {
    const champion = card.type === 'Legend' && !card.champion && champions.get(card.name);
    return champion ? { ...card, champion } : card;
  });
}

export function applyCatalogSupplements(cards: Card[], sets: string[] = []) {
  return addChampions(addSpecialCards(applyGallerySupplements(cards))).map((card) => (
    sets.includes(card.set) ? { ...card, setOrder: sets.indexOf(card.set) } : card
  ));
}

function applyGallerySupplements(cards: Card[]) {
  const cardsWithAliases = cards.map((card) => {
    // Proving Grounds legends have a suffix that is not on the card.
    if (card.name.endsWith(', Starter')) return withAlias(card, card.name.replace(/, Starter$/, ''));
    const isNasusCurator = card.set === 'VEN'
      && [145, 192].includes(card.collectorNumber)
      && [NASUS_FULL_NAME, NASUS_SHORT_NAME].includes(card.name);
    if (!isNasusCurator) return card;
    return withAlias(card, card.name === NASUS_FULL_NAME ? NASUS_SHORT_NAME : NASUS_FULL_NAME);
  });

  const signedPrintingExists = cardsWithAliases.some((card) => (
    card.set === 'VEN' && card.collectorNumber === 192 && card.isSigned
  ));
  if (signedPrintingExists) return cardsWithAliases;

  const showcase = cardsWithAliases.find((card) => card.id === 'ven-192-166');
  if (!showcase) return cardsWithAliases;

  const signedShowcase: Card = {
    ...showcase,
    id: 'ven-192-star-166',
    code: 'VEN-192*',
    publicCode: 'VEN-192*/166',
    name: NASUS_FULL_NAME,
    aliases: [NASUS_SHORT_NAME],
    rarity: 'Showcase',
    isAltArt: false,
    isSigned: true,
    isVariant: true,
    imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/709304_in_1000x1000.jpg',
    imagePath: 'images/ven-192-star-166-tcgplayer-709304.jpg',
  };

  return [...cardsWithAliases, signedShowcase];
}
