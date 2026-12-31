export interface Card {
  id: string;
  code: string;
  publicCode: string;
  set: string;
  setName: string;
  collectorNumber: number;
  name: string;
  type: string;
  rarity: string;
  domains: string[];
  energy: number | null;
  might: number | null;
  power: number | null;
  orientation: 'portrait' | 'landscape';
  isAltArt: boolean;
  isSigned: boolean;
  isVariant: boolean;
  aliases?: string[];
  /** The champion of a legend, whose name is only its title. */
  champion?: string;
  isSupplement?: boolean;
  /** Not in Riot's gallery yet, so its details come from RiftHunt. */
  isFilled?: boolean;
  /** What kind of promo this is, such as "Promo" or "Metal promo". */
  promo?: string;
  /** Position of the set in release order. */
  setOrder?: number;
  imageUrl: string;
  imagePath: string;
}

export interface CardCatalog {
  source: string;
  generatedAt: string;
  /** Set codes in release order. */
  sets?: string[];
  cards: Card[];
}

export type VariantRequest = 'alternate-art' | 'signed-showcase' | 'overnumbered';

export interface ParsedLine {
  lineNumber: number;
  original: string;
  quantity: number;
  name: string;
  notes: string[];
  setHint?: string;
  variant?: VariantRequest;
}

export interface MatchResult {
  parsed: ParsedLine;
  card?: Card;
  kind: 'exact' | 'fuzzy' | 'unmatched';
  suggestions: Card[];
  /** The suggestions are specific printings that all fit the line. */
  severalFit?: boolean;
  message?: string;
}

export interface WantedCard {
  card: Card;
  quantity: number;
  fuzzySources: string[];
}

export type OutputStyle = 'grid' | 'list' | 'compact';

export type SortField = 'input' | 'name' | 'domain' | 'energy' | 'might' | 'rarity' | 'set' | 'type';
export type GroupField = 'none' | 'domain' | 'set' | 'rarity' | 'type';

export interface ExportPreferences {
  style: OutputStyle;
  cardsPerImage: Record<OutputStyle, number>;
  sortBy: SortField;
  groupBy: GroupField;
  includeText: boolean;
}
