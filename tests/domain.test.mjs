import assert from 'node:assert/strict';
import test from 'node:test';
import { access, readFile } from 'node:fs/promises';
import { applyCatalogSupplements } from '../src/catalog.ts';
import filledCards from '../src/filled-cards.json' with { type: 'json' };
import { toCard, isUnreliable } from '../scripts/sync-missing.mjs';
import promoCards from '../src/promo-cards.json' with { type: 'json' };
import { SPECIAL_CARDS } from '../src/special-cards.ts';
import { cardVariantLabel, formatExportedWantedText, formatWantedText, matchCard, printingLine } from '../src/matcher.ts';
import { parseCardLine, variantLabel } from '../src/parser.ts';
import { prepareExportPages, wantedImageFilename } from '../src/export-preparation.ts';

const rawCatalog = JSON.parse(await readFile(new URL('../public/data/cards.json', import.meta.url), 'utf8'));
const cards = applyCatalogSupplements(rawCatalog.cards, rawCatalog.sets);
// Some answers depend on the newest set or on which cards Riot shows. These tests use a fixed part of the gallery,
// so that a new set never blocks the weekly update.
const fixedSets = ['OGN', 'OGS', 'SFD', 'UNL', 'VEN', 'RAD'];
const fixedCards = applyCatalogSupplements(rawCatalog.cards.filter((card) => fixedSets.includes(card.set) && card.name !== 'Mech'), fixedSets);

test('Sig requests the Signed Showcase printing by a shortened card name', () => {
  const parsed = parseCardLine('1x Curator of the Sands (Sig)');
  assert.ok(parsed);
  assert.equal(parsed.variant, 'signed-showcase');

  const result = matchCard(parsed, cards);
  assert.equal(result.kind, 'exact');
  assert.equal(result.card?.id, 'ven-192-star-166');
  assert.equal(result.card?.publicCode, 'VEN-192*/166');
  assert.equal(cardVariantLabel(result.card), 'Signed Showcase');
});

test('the full marketplace name and verbose variant note are understood', () => {
  const parsed = parseCardLine('Nasus, Curator of the Sands (V.3 - Signed Showcase)');
  assert.ok(parsed);
  assert.equal(parsed.variant, 'signed-showcase');
  assert.equal(matchCard(parsed, cards).card?.id, 'ven-192-star-166');
});

test('variant labels use the intended display capitalization', () => {
  assert.equal(variantLabel('alternate-art'), 'Alternate art');
  assert.equal(variantLabel('signed-showcase'), 'Signed Showcase');
  assert.equal(variantLabel('overnumbered'), 'Overnumbered');
});

test('quantities work before or after a card name without an x', () => {
  const leading = parseCardLine('2 Decree of Rage');
  const trailing = parseCardLine('Decree of Rage 2');

  assert.equal(leading?.quantity, 2);
  assert.equal(leading?.name, 'Decree of Rage');
  assert.equal(trailing?.quantity, 2);
  assert.equal(trailing?.name, 'Decree of Rage');
  assert.equal(matchCard(leading, cards).kind, 'exact');
  assert.equal(matchCard(trailing, cards).kind, 'exact');
});

test('card subtitles distinguish cards that share the same champion name', () => {
  const parsed = parseCardLine('1x Rengar, Trophy Hunter');
  assert.ok(parsed);

  const result = matchCard(parsed, cards);
  assert.equal(result.kind, 'exact');
  assert.equal(result.card?.name, 'Rengar, Trophy Hunter');
  assert.notEqual(result.card?.publicCode, 'SFD-025/221');
});

test('bare quantities preserve variant notes and x quantities remain supported', () => {
  const bare = parseCardLine('2 Nasus, Ascended (AA)');
  const withX = parseCardLine('Nasus, Ascended (AA) 2x');

  assert.equal(bare?.quantity, 2);
  assert.equal(bare?.variant, 'alternate-art');
  assert.equal(withX?.quantity, 2);
  assert.equal(withX?.variant, 'alternate-art');
});

test('plain-text wanted lists use the shared output title', () => {
  const card = cards.find((candidate) => candidate.name === 'Ferrous Forerunner');
  assert.ok(card);

  const output = formatWantedText([{ card, quantity: 2, fuzzySources: [] }], []);
  assert.equal(output.split('\n')[0], 'Riftbound wanted list');
  assert.match(output, /2x Ferrous Forerunner/);
});

test('shared text follows the exported page order and uses group headings', () => {
  const card = wantedCard('Ferrous Forerunner').card;
  const secondCard = wantedCard('Calm test card', { domains: ['Calm'] }).card;
  const output = formatExportedWantedText([
    { groupLabel: 'Calm', items: [{ card: secondCard, quantity: 1, fuzzySources: [] }] },
    { groupLabel: 'Fury', items: [{ card, quantity: 2, fuzzySources: [] }] },
  ], []);
  assert.match(output, /CALM\n1x Calm test card[\s\S]*FURY\n2x Ferrous Forerunner/);
  assert.doesNotMatch(output, /Sorted by|Grouped by/);
});

test('export image filenames preserve lexical page order', () => {
  assert.equal(wantedImageFilename(1, 12, '2026-09-05'), 'riftlist-wanted-02-of-12-2026-09-05.png');
  assert.equal(wantedImageFilename(9, 12, '2026-09-05'), 'riftlist-wanted-10-of-12-2026-09-05.png');
});

test('ON selects the normal overnumbered printing while Sig selects Signed Showcase', () => {
  const cases = [
    ['Scorn of the Moon', 'unl-234-219', 'unl-234-star-219'],
    ['Voidreaver', 'unl-236-219', 'unl-236-star-219'],
  ];

  for (const [name, overnumberedId, signedId] of cases) {
    const overnumbered = parseCardLine(`1x ${name} (ON)`);
    const signed = parseCardLine(`1x ${name} (Sig)`);
    assert.ok(overnumbered);
    assert.ok(signed);

    const overnumberedCard = matchCard(overnumbered, cards).card;
    const signedCard = matchCard(signed, cards).card;
    assert.equal(overnumberedCard?.id, overnumberedId);
    assert.equal(overnumberedCard?.isSigned, false);
    assert.equal(cardVariantLabel(overnumberedCard), 'Overnumbered');
    assert.equal(signedCard?.id, signedId);
    assert.equal(signedCard?.isSigned, true);
    assert.equal(cardVariantLabel(signedCard), 'Signed Showcase');
  }
});

function wantedCard(name, overrides = {}) {
  return {
    quantity: 1,
    fuzzySources: [],
    card: {
      id: name.toLowerCase(), code: 'TST-001', publicCode: 'TST-001/001', set: 'TST', setName: 'Origins', collectorNumber: 1,
      name, type: 'Unit', rarity: 'Common', domains: ['Fury'], energy: 3, might: 2, power: null,
      orientation: 'portrait', isAltArt: false, isSigned: false, isVariant: false, imageUrl: '', imagePath: '', ...overrides,
    },
  };
}

test('export preparation preserves input order and chunks by the selected layout limit', () => {
  const cards = [wantedCard('Third'), wantedCard('First'), wantedCard('Second')];
  const pages = prepareExportPages(cards, { style: 'grid', cardsPerImage: { grid: 2, list: 8, compact: 16 }, sortBy: 'input', groupBy: 'none' });
  assert.deepEqual(pages.map((page) => page.items.map((item) => item.card.name)), [['Third', 'First'], ['Second']]);
});

test('export preparation sorts numeric values with missing values last', () => {
  const cards = [wantedCard('Missing', { energy: null }), wantedCard('High', { energy: 7 }), wantedCard('Low', { energy: 1 })];
  const pages = prepareExportPages(cards, { style: 'grid', cardsPerImage: { grid: 12, list: 8, compact: 16 }, sortBy: 'energy', groupBy: 'none' });
  assert.deepEqual(pages[0].items.map((item) => item.card.name), ['Low', 'High', 'Missing']);
});

test('export preparation keeps groups on separate pages and uses the first domain', () => {
  const cards = [
    wantedCard('Fury one'), wantedCard('Fury two'), wantedCard('Fury three'), wantedCard('Dual', { domains: ['Calm', 'Chaos'] }),
  ];
  const pages = prepareExportPages(cards, { style: 'grid', cardsPerImage: { grid: 2, list: 8, compact: 16 }, sortBy: 'input', groupBy: 'domain' });
  assert.deepEqual(pages.map((page) => [page.groupLabel, page.items.map((item) => item.card.name)]), [
    ['Fury', ['Fury one', 'Fury two']], ['Fury', ['Fury three']], ['Calm', ['Dual']],
  ]);
});

test('set grouping follows Riftbound release order', () => {
  const cards = [['K/DA'], ['Legacy', 6], ['Radiance', 5], ['Vendetta', 4], ['Origins', 0]].map(([setName, setOrder]) => wantedCard(setName, { setName, setOrder }));
  const pages = prepareExportPages(cards, { style: 'grid', cardsPerImage: { grid: 12, list: 8, compact: 16 }, sortBy: 'input', groupBy: 'set' });
  assert.deepEqual(pages.map((page) => page.groupLabel), ['Origins', 'Vendetta', 'Radiance', 'Legacy', 'K/DA']);
});

function matchedCode(line) {
  return matchCard(parseCardLine(line), cards).card?.publicCode;
}

test('K/DA, T1, signed Radiance, and special rune printings can be requested', () => {
  const cases = {
    "Agony's Embrace (KDA)": 'KDA-002*/005',
    "Evelynn, Agony's Embrace (K/DA)": 'KDA-002*/005',
    'KDA • 002*/005 • EN': 'KDA-002*/005',
    'Packed Amphitheater (KDA)': 'KDA-005/005',
    'Galio, Indefatigable (T1A)': 'T1A-003/005',
    'Galio, Indefatigable (T1S)': 'T1S-003/005',
    'Galio, Indefatigable (T1S) (Sig)': 'T1S-003*/005',
    'T1S • 003*/005 • EN': 'T1S-003*/005',
    "Agony's Embrace (Sig)": 'RAD-175*/167',
    'RAD • R02a • EN': 'RAD-R02a',
    '#R02a': 'RAD-R02a',
    'Calm Rune R02a': 'RAD-R02a',
    'Calm Rune (RAD) (AA)': 'RAD-R02a',
    'R02a (VEN)': 'VEN-R02a',
  };
  for (const [line, code] of Object.entries(cases)) assert.equal(matchCard(parseCardLine(line), fixedCards).card?.publicCode, code, line);
});

test('a rune number without a set is shown as an uncertain match', () => {
  assert.equal(matchCard(parseCardLine('R02a'), cards).kind, 'fuzzy');
});

test('a spaced card code is not read as a quantity', () => {
  assert.equal(matchCard(parseCardLine('KDA 002'), cards).parsed.quantity, 1);
  assert.equal(matchedCode('KDA 002'), 'KDA-002*/005');
  assert.equal(parseCardLine('2x KDA 002')?.quantity, 2);
});

test('special printings never replace the printing a line matched without them', () => {
  const special = new Set([...SPECIAL_CARDS, ...filledCards, ...promoCards].map((card) => card.id));
  const regular = cards.filter((card) => !special.has(card.id));
  for (const name of new Set([...SPECIAL_CARDS, ...promoCards].map((card) => card.name))) {
    for (const variant of ['', ' (AA)', ' (Sig)', ' (ON)']) {
      const parsed = parseCardLine(`${name}${variant}`);
      const before = matchCard(parsed, regular).card;
      if (before) assert.equal(matchCard(parsed, cards).card?.id, before.id, parsed.original);
    }
  }
});

test('special printings are unique, reachable by code, and have a bundled image', async () => {
  assert.equal(new Set(cards.map((card) => card.id)).size, cards.length);
  for (const card of SPECIAL_CARDS) {
    assert.equal(matchedCode(card.publicCode), card.publicCode);
    await access(new URL(`../public/${card.imagePath}`, import.meta.url));
  }
});

test('a special printing is skipped once the gallery supplies it', () => {
  const supplied = { ...SPECIAL_CARDS[0], id: 'gallery-id' };
  const merged = applyCatalogSupplements([...rawCatalog.cards, supplied]);
  assert.deepEqual(merged.filter((card) => card.publicCode === supplied.publicCode).map((card) => card.id), ['gallery-id']);
});

test('champion and set names without brackets match when one card fits', () => {
  const cases = {
    'Galio T1': 'T1A-003/005',
    't1 galio': 'T1A-003/005',
    'Galio T1S sig': 'T1S-003*/005',
    'kda evelynn': 'KDA-002*/005',
    'Evelyn KDA': 'KDA-002*/005',
    'Kaisa K/DA': 'KDA-003*/005',
    'Evelynn (Sig)': 'RAD-175*/167',
  };
  for (const [line, code] of Object.entries(cases)) {
    const result = matchCard(parseCardLine(line), cards);
    assert.equal(result.card?.publicCode, code, line);
    assert.equal(result.kind, 'fuzzy', line);
  }
  assert.equal(matchedCode('Galio'), 'UNL-171/219');
});

test('a set name works the same with and without brackets', () => {
  const cases = {
    'Calm Rune VEN': 'VEN-R02',
    'VEN Calm Rune': 'VEN-R02',
    'Calm Rune Vendetta 2x': 'VEN-R02',
    'Calm Rune VEN AA': 'VEN-R02a',
    'Calm Rune (VEN) AA': 'VEN-R02a',
    'Galio, Indefatigable T1': 'T1A-003/005',
    "Agony's Embrace KDA": 'KDA-002*/005',
  };
  for (const [line, code] of Object.entries(cases)) assert.equal(matchedCode(line), code, line);
  assert.equal(matchCard(parseCardLine('Kaynn, Unleashed'), cards).card?.name, 'Kayn, Unleashed');
});

test('a champion with several fitting cards is offered as a choice', () => {
  const result = matchCard(parseCardLine('3 Ahri (Sig)'), cards);
  assert.equal(result.kind, 'unmatched');
  assert.equal(result.severalFit, true);
  assert.deepEqual(result.suggestions.map((card) => card.publicCode).sort(), ['OGN-303*/298', 'SFD-227*/221']);
});

test('picking a suggested printing selects exactly that printing', () => {
  for (const card of cards) {
    const parsed = parseCardLine(printingLine(card, 3));
    const result = matchCard(parsed, cards);
    assert.equal(result.card?.id, card.id, parsed.original);
    assert.equal(parsed.quantity, 3);
  }
});

test('every legend has one champion, including special printings', () => {
  const champions = new Map();
  for (const card of cards.filter((candidate) => candidate.type === 'Legend')) {
    assert.ok(card.champion, card.publicCode);
    assert.equal(champions.get(card.name) ?? card.champion, card.champion, card.publicCode);
    champions.set(card.name, card.champion);
  }
});

test('promos are only picked when the line asks for one', () => {
  const cases = {
    'Ahri, Alluring': ['OGN-066/298', undefined],
    'Ahri, Alluring (Promo)': ['OGN-066/298', 'Launch Exclusive promo'],
    'Daughter of the Void (Metal)': ['OGN-247/298', 'Metal promo'],
    'Daughter of the Void metal': ['OGN-247/298', 'Metal promo'],
    'Svellsongur (Judge)': ['SFD-059/221', 'Judge promo'],
    'Akali, Brash (Top 8)': ['RAD-015/167', 'Top 8 promo'],
    'Akali Gift of the Rift': ['VEN-139a/166', 'Gift of the Rift promo'],
    'Rogue Assassin (Gift of the Rift)': ['VEN-139a/166', 'Gift of the Rift promo'],
    'Calm Rune Gift of the Rift': ['RAD-R02c', 'Gift of the Rift promo'],
    'Rogue Assassin (Metal)': ['VEN-139/166', 'Metal promo'],
    'OGN-247': ['OGN-247/298', undefined],
    'Ultrasoft Poro (SGN)': ['SGN-003/003', 'Promo'],
  };
  for (const [line, [code, promo]] of Object.entries(cases)) {
    const card = matchCard(parseCardLine(line), cards).card;
    assert.deepEqual([card?.publicCode, card?.promo], [code, promo], line);
  }
});

test('several promos of one card are offered as a choice', () => {
  const choices = (line) => matchCard(parseCardLine(line), cards);
  const labels = (line) => choices(line).suggestions.map((card) => `${card.publicCode} ${card.promo}`).sort();
  for (const line of ['Rogue Assassin (Promo)', 'Rogue Assassin promo', 'Akali, Rogue Assassin (Promo)']) {
    assert.equal(choices(line).severalFit, true, line);
    assert.deepEqual(labels(line), ['VEN-139/166 Metal promo', 'VEN-139a/166 Gift of the Rift promo'], line);
  }
  assert.ok(labels('Akali promo').includes('VEN-139a/166 Gift of the Rift promo'));
  assert.ok(labels('Akali promo').includes('RAD-015/167 Champion promo'));
  assert.equal(choices('Rogue Assassin').card?.promo, undefined);
});

test('promo text names the kind of promo', () => {
  const card = matchCard(parseCardLine('Daughter of the Void (Metal)'), cards).card;
  assert.match(formatWantedText([{ card, quantity: 1, fuzzySources: [] }], []), /1x Daughter of the Void · OGN-247\/298 · Metal promo/);
});

test('every promo has a bundled image', async () => {
  assert.ok(promoCards.length > 0);
  for (const card of promoCards) await access(new URL(`../public/${card.imagePath}`, import.meta.url));
});

test('a new set works without code changes', () => {
  const rune = rawCatalog.cards.find((card) => card.id === 'ven-r02');
  const legacy = (number, suffix = '') => ({
    ...rune, id: `lgc-${number}${suffix}`, code: `LGC-${number}${suffix}`, publicCode: `LGC-${number}${suffix}`, set: 'LGC', setName: 'Legacy',
    isAltArt: Boolean(suffix), isVariant: Boolean(suffix),
  });
  const withLegacy = applyCatalogSupplements(
    [...rawCatalog.cards, legacy('R02'), legacy('R02', 'a'), { ...legacy('056'), publicCode: 'LGC-056/239' }],
    [...rawCatalog.sets, 'LGC'],
  );
  const cases = {
    'Calm Rune LGC': 'LGC-R02',
    'Legacy Calm Rune': 'LGC-R02',
    'LGC 056': 'LGC-056/239',
    '#R02a': 'LGC-R02a',
    'Calm Rune': 'OGN-042/298',
    'Calm Rune (AA)': 'OGN-042a/298',
  };
  for (const [line, code] of Object.entries(cases)) assert.equal(matchCard(parseCardLine(line), withLegacy).card?.publicCode, code, line);
});

test('filled cards are reachable and have a bundled image', async () => {
  for (const card of filledCards) {
    await access(new URL(`../public/${card.imagePath}`, import.meta.url));
    assert.ok(matchCard(parseCardLine(card.publicCode), cards).card, card.publicCode);
  }
});

test('filled cards do not take over loose searches for regular cards', () => {
  const cases = {
    'Might of Demacia': 'OGS-023/024',
    'Mechanical Marvel': 'RAD-068/167',
    Tryndamere: 'OGN-034/298',
    'Calm Rune (AA)': 'OGN-042a/298',
  };
  for (const [line, code] of Object.entries(cases)) assert.equal(matchCard(parseCardLine(line), fixedCards).card?.publicCode, code, line);
});

test('the gallery replaces a filled card', () => {
  const [filled] = filledCards;
  if (!filled) return;
  const official = { ...filled, name: 'Official name' };
  const matching = applyCatalogSupplements([...rawCatalog.cards, official], rawCatalog.sets).filter((card) => card.publicCode === filled.publicCode);
  assert.deepEqual(matching.map((card) => card.name), ['Official name']);
});

test('cards from RiftHunt are checked before they fill a gap', () => {
  const set = { id: 'LGC', name: 'Legacy', total: 239 };
  const source = {
    riftbound_id: 'lgc-252*-239', name: 'Singed, Mad Chemist (Signature)', oracle_name: 'Singed, Mad Chemist', type: 'Legend',
    rarity: 'showcase', domains: ['fury', 'mind'], images: { normal: 'https://images.rifthunt.com/cards/normal/front/lgc/252/singed.webp?v=1' },
  };
  const card = toCard(source, set, []);
  assert.deepEqual([card.id, card.publicCode, card.name, card.champion, card.isSigned], ['lgc-252-star-239', 'LGC-252*/239', 'Mad Chemist', 'Singed', true]);
  assert.throws(() => toCard({ ...source, riftbound_id: 'lgc-252-221' }, set, []), /does not fit/);
  assert.throws(() => toCard({ ...source, riftbound_id: 'lgc-900-239' }, set, []), /outside the set/);
  assert.throws(() => toCard({ ...source, riftbound_id: 'rad-001-239' }, set, []), /another set/);
  assert.throws(() => toCard({ ...source, type: 'planet' }, set, []), /unknown type/);
  assert.throws(() => toCard({ ...source, images: { normal: 'https://example.com/a.webp' } }, set, []), /unexpected site/);
  assert.ok(isUnreliable({ riftbound_id: 'lgc-r04', name: 'Body Rune' }));
  assert.ok(isUnreliable({ riftbound_id: 'rad-t01', name: 'Bird // Bomb' }));
  assert.ok(!isUnreliable({ riftbound_id: 'lgc-r04a', name: 'Body Rune' }));
});
