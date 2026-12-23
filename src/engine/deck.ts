import {
  CARD_COLORS,
  CARD_NUMBERS,
  COLORED_NUMBERS,
  COLORED_SUITS,
  COLORLESS_NUMBERS,
  type Card,
  type CardColor,
  type CardNumber,
  type ColorStrengthMap,
  type ColorStrengthSummary,
  type ColoredSuit,
  type RemainingCounts,
} from './types';
import type { SeededRng } from './rng';

export const COLOR_LABELS_JA: Record<CardColor, string> = {
  red: '赤',
  blue: '青',
  green: '緑',
  yellow: '黄',
  colorless: '無',
};

export function createCard(color: CardColor, number: CardNumber): Card {
  return {
    id: `${color}-${number}`,
    color,
    number,
  };
}

/**
 * 30枚デッキ：赤・青・緑・黄 各1〜7（28枚）＋ 無色 0・8（2枚）
 */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const color of COLORED_SUITS) {
    for (const num of COLORED_NUMBERS) {
      deck.push(createCard(color, num));
    }
  }
  for (const num of COLORLESS_NUMBERS) {
    deck.push(createCard('colorless', num));
  }
  return deck;
}

export interface RoundDeal {
  readonly playerHand: readonly Card[];
  readonly cpuHand: readonly Card[];
  readonly publicCards: readonly Card[];
  readonly drawPile: readonly Card[];
}

/**
 * 使用済み札と両者の持ち越し控え札を除外した山札から配り直す。
 * - R1（持ち越しなし）：各5枚＋初期公開札（3/4/5枚）＋残りを共通山札
 * - R2/R3/SD（持ち越し2枚ずつ）：各3枚補充＋初期公開札＋残りを共通山札
 */
export function dealRoundWithCarryover(params: {
  rng: SeededRng;
  usedCards: readonly Card[];
  playerCarry: readonly Card[];
  cpuCarry: readonly Card[];
  initialPublicCount: number;
}): RoundDeal {
  const { rng, usedCards, playerCarry, cpuCarry, initialPublicCount } = params;

  const excluded = new Set<string>();
  for (const c of usedCards) excluded.add(c.id);
  for (const c of playerCarry) {
    if (excluded.has(c.id)) {
      throw new Error(`Duplicate card ${c.id} between used and player carryover`);
    }
    excluded.add(c.id);
  }
  for (const c of cpuCarry) {
    if (excluded.has(c.id)) {
      throw new Error(`Duplicate card ${c.id} between used/player and cpu carryover`);
    }
    excluded.add(c.id);
  }

  const available = createDeck().filter((c) => !excluded.has(c.id));
  const playerNeed = 5 - playerCarry.length;
  const cpuNeed = 5 - cpuCarry.length;
  const minRequired = playerNeed + cpuNeed + initialPublicCount + 3; // +3 for 3 reveal draws

  if (available.length < minRequired) {
    throw new Error(
      `Not enough cards in pool: have ${available.length}, need at least ${minRequired}`,
    );
  }

  const shuffled = rng.shuffle(available);
  let cursor = 0;
  const playerNew = shuffled.slice(cursor, cursor + playerNeed);
  cursor += playerNeed;
  const cpuNew = shuffled.slice(cursor, cursor + cpuNeed);
  cursor += cpuNeed;
  const publicCards = shuffled.slice(cursor, cursor + initialPublicCount);
  cursor += initialPublicCount;
  const drawPile = shuffled.slice(cursor);

  return {
    playerHand: [...playerCarry, ...playerNew],
    cpuHand: [...cpuCarry, ...cpuNew],
    publicCards,
    drawPile,
  };
}

/**
 * 設定値 = 初期公開札の平均 × 3 の四捨五入 = Math.round(sum * 3 / initialPublicCards.length)
 */
export function calculateTargetValue(initialPublicCards: readonly Card[]): number {
  if (initialPublicCards.length === 0) {
    throw new Error('Cannot calculate target value with 0 public cards');
  }
  const sum = initialPublicCards.reduce((acc, card) => acc + card.number, 0);
  return Math.round((sum * 3) / initialPublicCards.length);
}

/**
 * 現在の共通公開札から各色の強さ（枚数）と最強色（同率含む）を計算する。
 * 無色は常に 0。
 */
export function calculateColorStrength(
  publicCards: readonly Card[],
): ColorStrengthSummary {
  const counts: ColorStrengthMap = {
    red: 0,
    blue: 0,
    green: 0,
    yellow: 0,
    colorless: 0,
  };

  for (const card of publicCards) {
    if (card.color !== 'colorless') {
      counts[card.color] += 1;
    }
  }

  let maxStrength = 0;
  for (const suit of COLORED_SUITS) {
    if (counts[suit] > maxStrength) {
      maxStrength = counts[suit];
    }
  }

  const strongestColors: ColoredSuit[] =
    maxStrength > 0
      ? COLORED_SUITS.filter((suit) => counts[suit] === maxStrength)
      : [];

  return {
    counts,
    maxStrength,
    strongestColors,
  };
}

/**
 * 3枚の手札の「色の強さの合計」を算出する（無色は0）
 */
export function calculateHandColorStrengthSum(
  cards: readonly [Card, Card, Card],
  strength: ColorStrengthSummary,
): number {
  let total = 0;
  for (const c of cards) {
    total += c.color === 'colorless' ? 0 : strength.counts[c.color];
  }
  return total;
}

/**
 * 3枚の手札が最強色（同率含む）のいずれかを含むか判定する（無色は対象外）
 */
export function hasStrongestColor(
  cards: readonly [Card, Card, Card],
  strength: ColorStrengthSummary,
): boolean {
  if (strength.strongestColors.length === 0) return false;
  return cards.some(
    (c) =>
      c.color !== 'colorless' &&
      strength.strongestColors.includes(c.color),
  );
}

/**
 * 30枚デッキから、観測可能な既知カード（公開札＋自分の5枚＋相手公開札＋観測可能な使用済み札）を除いた残り枚数を集計
 */
export function calculateRemainingCounts(knownCards: readonly Card[]): RemainingCounts {
  const seen = new Set<string>();
  const byNumber = {} as Record<CardNumber, number>;
  const byColor = {} as Record<CardColor, number>;

  for (const n of CARD_NUMBERS) {
    byNumber[n] = n === 0 || n === 8 ? 1 : 4;
  }
  for (const c of CARD_COLORS) {
    byColor[c] = c === 'colorless' ? 2 : 7;
  }

  let knownUnique = 0;
  for (const card of knownCards) {
    if (seen.has(card.id)) continue;
    seen.add(card.id);
    knownUnique += 1;
    byNumber[card.number] -= 1;
    byColor[card.color] -= 1;
  }

  return {
    byNumber,
    byColor,
    totalRemaining: 30 - knownUnique,
  };
}

/**
 * 既知カード以外の未確認カードプールを返す（CPUの確率推論用）
 */
export function getUnknownCards(knownCards: readonly Card[]): Card[] {
  const seen = new Set(knownCards.map((c) => c.id));
  return createDeck().filter((c) => !seen.has(c.id));
}

export function formatCardJa(card: Card): string {
  return `${COLOR_LABELS_JA[card.color]}${card.number}`;
}
