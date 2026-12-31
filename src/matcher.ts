import type { Card, MatchResult, ParsedLine, WantedCard } from './types';
import type { ExportPage } from './export-preparation';
import { parseCardLine, variantLabel } from './parser.ts';

export function normalize(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}*]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeId(value: string) {
  const normalized = value.trim().toLocaleLowerCase().replace('/', '-');
  const fullId = normalized.match(/^([a-z]{2,8})-(\d+[a-z*]?)-0*(\d+)$/);
  return fullId ? `${fullId[1]}-${fullId[2]}-${Number(fullId[3])}` : normalized;
}

function isOvernumbered(card: Card) {
  const total = Number(card.publicCode.match(/\/(\d+)$/)?.[1]);
  return !card.isSigned && Number.isFinite(total) && card.collectorNumber > total;
}

function hasRequestedVariant(card: Card, parsed: ParsedLine) {
  if (parsed.variant === 'alternate-art') return card.isAltArt;
  if (parsed.variant === 'signed-showcase') return card.isSigned;
  if (parsed.variant === 'overnumbered') return isOvernumbered(card);
  return true;
}

function cardNames(card: Card) {
  return [card.name, ...(card.aliases ?? [])];
}

function hasExactName(card: Card, normalizedName: string) {
  return cardNames(card).some((name) => normalize(name) === normalizedName);
}

function bestNameSimilarity(card: Card, normalizedName: string) {
  return Math.max(...cardNames(card).map((name) => similarity(normalizedName, normalize(name))));
}

function matchesSet(card: Card, setHint?: string) {
  if (!setHint) return true;
  const hint = normalize(setHint);
  const promo = card.promo ? [card.promo, `${card.code} ${card.promo}`] : [];
  return [card.set, card.setName, card.code, card.publicCode, ...promo].some((value) => normalize(value).includes(hint));
}

// Gallery printings come first, so special printings are only picked when the line asks for them.
const COLLECTOR_SETS = new Set(['KDA', 'T1A', 'T1S']);

function specialRank(card: Card) {
  if (card.promo) return 3;
  if (COLLECTOR_SETS.has(card.set)) return 2;
  return card.isSupplement ? 1 : 0;
}

function rankPrintings(cards: Card[], parsed: ParsedLine) {
  const eligible = cards.filter((card) => hasRequestedVariant(card, parsed) && matchesSet(card, parsed.setHint));
  const pool = eligible.length ? eligible : [];
  return [...pool].sort((left, right) => {
    const specialOrder = specialRank(left) - specialRank(right);
    if (specialOrder) return specialOrder;
    if (!parsed.variant && left.isVariant !== right.isVariant) return left.isVariant ? 1 : -1;
    // The first release wins, so a reprint in a new set does not take over a plain name.
    const releaseOrder = (left.setOrder ?? Number.MAX_SAFE_INTEGER) - (right.setOrder ?? Number.MAX_SAFE_INTEGER);
    return releaseOrder || left.set.localeCompare(right.set) || left.collectorNumber - right.collectorNumber;
  });
}

function preferPrinting(cards: Card[], parsed: ParsedLine): Card | undefined {
  return rankPrintings(cards, parsed)[0];
}

// "(Promo)" can fit several promos of one card. Picking one could list the wrong card, so all of them are offered.
function fittingPrintings(cards: Card[], parsed: ParsedLine) {
  const ranked = rankPrintings(cards, parsed);
  return parsed.setHint && ranked[0]?.promo ? ranked : ranked.slice(0, 1);
}

function askWhich(parsed: ParsedLine, options: Card[]): MatchResult {
  return { parsed, kind: 'unmatched', suggestions: options, severalFit: true, message: 'Several cards fit. Pick the one you want.' };
}

const RUNE_CODE = /^(.*?)[\s#-]*\b(r0\d[a-z]?)$/i;

function newestFirst(left: Card, right: Card) {
  return (right.setOrder ?? -1) - (left.setOrder ?? -1);
}

// Codes as printed on the card or typed loosely: "KDA • 002*/005 • EN", "#RAD R02a", "T1S 003*".
function matchLooseCode(value: string, cards: Card[]) {
  const typed = value.toLocaleLowerCase()
    .replace(/^#/, '')
    .replace(/(?:[\s•·]+(?:p|en))+$/, '')
    .trim()
    .replace(/[\s•·-]+/g, '-');
  const codes = (card: Card) => {
    const code = card.publicCode.toLocaleLowerCase();
    return [code, code.split('/')[0]];
  };
  const exact = cards.filter((card) => codes(card).includes(typed));
  return exact.length ? exact : cards.filter((card) => codes(card).some((code) => code.replace('*', '') === typed));
}

// A rune number without its set ("#R02a", "Calm Rune R02a") exists in several sets.
function matchRuneNumber(value: string, cards: Card[]) {
  const [, name, number] = value.trim().match(RUNE_CODE) ?? [];
  if (!number) return [];
  return cards
    .filter((card) => card.type === 'Rune' && card.code.toLocaleLowerCase().endsWith(`-${number.toLocaleLowerCase()}`))
    .filter((card) => !normalize(name) || hasExactName(card, normalize(name)))
    .sort(newestFirst);
}

function levenshtein(left: string, right: string) {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    let diagonal = row[0];
    row[0] = leftIndex;
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      const previous = row[rightIndex];
      row[rightIndex] = Math.min(
        row[rightIndex] + 1,
        row[rightIndex - 1] + 1,
        diagonal + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
      diagonal = previous;
    }
  }
  return row[right.length];
}

function editSimilarity(query: string, candidate: string) {
  return 1 - levenshtein(query, candidate) / Math.max(query.length, candidate.length, 1);
}

function similarity(query: string, candidate: string) {
  if (query === candidate) return 1;
  const editScore = editSimilarity(query, candidate);
  const queryWords = query.split(' ');
  const candidateWords = candidate.split(' ');
  const wordHits = queryWords.filter((word) => candidateWords.some((candidateWord) => candidateWord.includes(word) || word.includes(candidateWord))).length;
  const tokenScore = wordHits / Math.max(queryWords.length, candidateWords.length, 1);
  const containment = candidate.includes(query) || query.includes(candidate) ? 0.92 : 0;
  return Math.max(editScore, editScore * 0.72 + tokenScore * 0.28, containment);
}

interface SetPatterns {
  codes: Set<string>;
  leading: RegExp;
  trailing: RegExp;
}

const setPatterns = new WeakMap<Card[], SetPatterns>();

// Set and promo names come from the catalog, so a new set works as soon as its cards are in it.
function setPatternsOf(cards: Card[]) {
  const known = setPatterns.get(cards);
  if (known) return known;
  const codes = new Set(cards.map((card) => card.set.toLocaleLowerCase()));
  const names = cards.flatMap((card) => [card.setName, ...(card.promo ? [card.promo, card.promo.replace(/ promo$/, '')] : [])]);
  const words = [...new Set(['k/da', 't1', ...codes, ...names.map((name) => name.toLocaleLowerCase())])]
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const patterns = { codes, leading: new RegExp(`^(${words})\\s+(.+)$`, 'i'), trailing: new RegExp(`^(.+?)\\s+(${words})$`, 'i') };
  setPatterns.set(cards, patterns);
  return patterns;
}

// "KDA 002" is a card code, but it reads like two copies of a card called KDA.
function readSpacedCode(parsed: ParsedLine, cards: Card[]): ParsedLine | undefined {
  if (!setPatternsOf(cards).codes.has(parsed.name.replace(/^#/, '').toLocaleLowerCase())) return undefined;
  const number = parsed.original.match(/\s(\d{3})\s*$/)?.[1];
  return number ? { ...parsed, name: `${parsed.name} ${number}`, quantity: 1 } : undefined;
}

// Reads a set named without brackets: "Galio T1", "kda evelynn".
function readLooseSet(parsed: ParsedLine, cards: Card[]): ParsedLine | undefined {
  if (parsed.setHint) return undefined;
  const patterns = setPatternsOf(cards);
  const leading = parsed.name.match(patterns.leading);
  const trailing = parsed.name.match(patterns.trailing);
  const [set, rest] = leading ? [leading[1], leading[2]] : trailing ? [trailing[2], trailing[1]] : [];
  const line = rest && parseCardLine(rest);
  if (!set || !line) return undefined;
  return { ...parsed, name: line.name, variant: parsed.variant ?? line.variant, setHint: line.setHint ?? set.replace('/', '') };
}

function championOf(card: Card) {
  if (card.champion) return normalize(card.champion);
  return card.type === 'Unit' && card.name.includes(', ') ? normalize(card.name.split(', ')[0]) : '';
}

function championCards(name: string, cards: Card[]) {
  const query = normalize(name);
  const champions = [...new Set(cards.map(championOf).filter(Boolean))]
    .map((champion) => ({ champion, score: editSimilarity(query, champion) }))
    .sort((left, right) => right.score - left.score);
  const [best] = champions;
  return best && best.score >= 0.8 ? cards.filter((card) => championOf(card) === best.champion) : [];
}

// For lines that name a champion or a set loosely. It matches when one card fits and asks when several do.
function matchLoosely(parsed: ParsedLine, cards: Card[]): MatchResult | undefined {
  const withSet = readLooseSet(parsed, cards);
  const request = withSet ?? parsed;
  const options = uniqueNames(championCards(request.name, cards))
    .flatMap((candidate) => fittingPrintings(cards.filter((card) => card.name === candidate.name), request));

  if (options.length === 1) return { parsed, card: options[0], kind: 'fuzzy', suggestions: [] };
  if (options.length) return askWhich(parsed, options);

  const result = withSet && matchCard(withSet, cards);
  return result?.card || result?.severalFit ? { ...result, parsed } : undefined;
}

// A line that picks exactly this printing. Names with brackets, like "Recruit (DE)", would be read as notes.
export function printingLine(card: Card, quantity: number) {
  if (card.name.includes('(')) return `${quantity}x ${card.publicCode}`;
  const code = card.publicCode.split('/')[0];
  return `${quantity}x ${card.name} (${card.promo ? `${code} ${card.promo}` : code})`;
}

function uniqueNames(cards: Card[]) {
  const seen = new Set<string>();
  return cards.filter((card) => {
    const key = normalize(card.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// A filled card only takes a line from a regular card when its whole name is closer to what was typed.
function rankNames(cards: Card[], normalizedName: string) {
  const scored = uniqueNames(cards).map((card) => ({ card, score: bestNameSimilarity(card, normalizedName) }));
  const regularFits = scored.some(({ card, score }) => !card.isFilled && score >= 0.8);
  return scored
    .map((entry) => regularFits && entry.card.isFilled ? { ...entry, score: editSimilarity(normalizedName, normalize(entry.card.name)) } : entry)
    .sort((left, right) => right.score - left.score || left.card.name.localeCompare(right.card.name));
}

export function matchCard(parsed: ParsedLine, cards: Card[]): MatchResult {
  const spacedCode = readSpacedCode(parsed, cards);
  if (spacedCode) return matchCard(spacedCode, cards);

  const normalizedName = normalize(parsed.name);
  const normalizedInputId = normalizeId(parsed.name);
  const idMatches = cards.filter((card) => [card.id, card.code, card.publicCode].some((id) => normalizeId(id) === normalizedInputId));
  const exactMatches = idMatches.length ? idMatches : cards.filter((card) => hasExactName(card, normalizedName));

  if (exactMatches.length) {
    const [card, ...others] = fittingPrintings(exactMatches, parsed);
    if (others.length) return askWhich(parsed, [card, ...others]);
    if (card) return { parsed, card, kind: 'exact', suggestions: [] };
    const requested = parsed.variant ? variantLabel(parsed.variant) : parsed.setHint;
    return {
      parsed,
      kind: 'unmatched',
      suggestions: uniqueNames(exactMatches).slice(0, 3),
      message: requested ? `The card exists, but no ${requested} printing was found.` : undefined,
    };
  }

  const codeMatch = preferPrinting(matchLooseCode(parsed.name, cards), parsed);
  if (codeMatch) return { parsed, card: codeMatch, kind: 'exact', suggestions: [] };

  const runeMatch = matchRuneNumber(parsed.name, cards)
    .find((card) => hasRequestedVariant(card, parsed) && matchesSet(card, parsed.setHint));
  if (runeMatch) return { parsed, card: runeMatch, kind: parsed.setHint ? 'exact' : 'fuzzy', suggestions: [] };

  const ranked = rankNames(cards, normalizedName);

  const bestName = ranked[0];
  // A named set beats a similar name, so "Calm Rune VEN" is not the Origins rune. In "Kayn, Unleashed" it is the name.
  const looseSet = readLooseSet(parsed, cards)?.setHint;
  const setIsInName = bestName?.score >= 0.8 && looseSet && ` ${normalize(bestName.card.name)} `.includes(` ${normalize(looseSet)} `);
  if (looseSet && !setIsInName) {
    const looseMatch = matchLoosely(parsed, cards);
    if (looseMatch) return looseMatch;
  }

  if (bestName && bestName.score >= 0.8) {
    const sameName = cards.filter((card) => normalize(card.name) === normalize(bestName.card.name));
    const [card, ...others] = fittingPrintings(sameName, parsed);
    if (others.length) return askWhich(parsed, [card, ...others]);
    if (card) return { parsed, card, kind: 'fuzzy', suggestions: ranked.slice(1, 4).map(({ card: suggestion }) => suggestion) };
  }

  return matchLoosely(parsed, cards) ?? {
    parsed,
    kind: 'unmatched',
    suggestions: ranked.filter(({ score }) => score >= 0.35).slice(0, 3).map(({ card }) => card),
  };
}

export function matchCardList(parsedLines: ParsedLine[], cards: Card[]) {
  return parsedLines.map((parsed) => matchCard(parsed, cards));
}

export function aggregateMatches(results: MatchResult[]): WantedCard[] {
  const wanted = new Map<string, WantedCard>();
  results.forEach((result) => {
    if (!result.card) return;
    const current = wanted.get(result.card.id);
    if (current) {
      current.quantity += result.parsed.quantity;
      if (result.kind === 'fuzzy') current.fuzzySources.push(result.parsed.name);
    } else {
      wanted.set(result.card.id, {
        card: result.card,
        quantity: result.parsed.quantity,
        fuzzySources: result.kind === 'fuzzy' ? [result.parsed.name] : [],
      });
    }
  });
  return [...wanted.values()];
}

export function cardVariantLabel(card: Card) {
  if (card.promo) return card.promo;
  if (card.isSigned) return 'Signed Showcase';
  if (card.isAltArt) return 'Alternate art';
  if (isOvernumbered(card)) return 'Overnumbered';
  return undefined;
}

function wantedLine({ card, quantity }: WantedCard) {
  const detail = [card.publicCode, cardVariantLabel(card)].filter(Boolean).join(' · ');
  return `${quantity}x ${card.name}${detail ? ` · ${detail}` : ''}`;
}

function unmatchedLines(unmatched: MatchResult[]) {
  const missing = unmatched.map(({ parsed }) => `${parsed.quantity}x ${parsed.name} · not matched`);
  return missing.length ? ['', 'UNMATCHED', ...missing] : [];
}

export function formatWantedText(items: WantedCard[], unmatched: MatchResult[]) {
  return ['Riftbound wanted list', '', ...items.map(wantedLine), ...unmatchedLines(unmatched)].join('\n');
}

export function formatExportedWantedText(pages: ExportPage[], unmatched: MatchResult[]) {
  const lines: string[] = [];
  let previousGroup: string | undefined;
  for (const page of pages) {
    if (page.groupLabel && page.groupLabel !== previousGroup) {
      if (lines.length) lines.push('');
      lines.push(page.groupLabel.toUpperCase());
      previousGroup = page.groupLabel;
    }
    lines.push(...page.items.map(wantedLine));
  }
  return ['Riftbound wanted list', '', ...lines, ...unmatchedLines(unmatched)].join('\n');
}
