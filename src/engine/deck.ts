import {
  CARD_COLORS,
  CARD_NUMBERS,
  type Card,
  type CardColor,
  type CardNumber,
  type RemainingCounts,
} from './types';
import type { SeededRng } from './rng';

export const COLOR_LABELS_JA: Record<CardColor, string> = {
  red: '赤',
  blue: '青',
  green: '緑',
  yellow: '黄',
  white: '白',
};

export function createCard(color: CardColor, number: CardNumber): Card {
  return {
    id: `${color}-${number}`,
    color,
    number,
  };
}

/**
 * 数字0〜9 × 5色 = 50枚の完全デッキを生成する
 */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const color of CARD_COLORS) {
    for (const num of CARD_NUMBERS) {
      deck.push(createCard(color, num));
    }
  }
  return deck;
}

export interface RoundDeal {
  readonly playerHand: readonly Card[];
  readonly cpuHand: readonly Card[];
  readonly publicCards: readonly Card[];
}

/**
 * 50枚を新規シャッフルし、重複なくプレイヤー5枚・CPU5枚・公開札10枚を配る
 */
export function dealRound(rng: SeededRng): RoundDeal {
  const shuffled = rng.shuffle(createDeck());
  const playerHand = shuffled.slice(0, 5);
  const cpuHand = shuffled.slice(5, 10);
  const publicCards = shuffled.slice(10, 20);
  return { playerHand, cpuHand, publicCards };
}

/**
 * 設定値 = 公開10枚の合計 ÷ 3 の四捨五入
 */
export function calculateTargetValue(publicCards: readonly Card[]): number {
  const sum = publicCards.reduce((acc, card) => acc + card.number, 0);
  return Math.round(sum / 3);
}

/**
 * 観測可能な既知カード（公開10枚＋自分の5枚＋相手が公開済みの札）を除いた残り枚数を集計
 */
export function calculateRemainingCounts(knownCards: readonly Card[]): RemainingCounts {
  const seen = new Set<string>();
  const byNumber = {} as Record<CardNumber, number>;
  const byColor = {} as Record<CardColor, number>;

  for (const n of CARD_NUMBERS) {
    byNumber[n] = 5;
  }
  for (const c of CARD_COLORS) {
    byColor[c] = 10;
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
    totalRemaining: 50 - knownUnique,
  };
}

/**
 * 既知カード以外の未公開プールを返す（CPUの確率推論用）
 */
export function getUnknownCards(knownCards: readonly Card[]): Card[] {
  const seen = new Set(knownCards.map((c) => c.id));
  return createDeck().filter((c) => !seen.has(c.id));
}

export function formatCardJa(card: Card): string {
  return `${COLOR_LABELS_JA[card.color]}${card.number}`;
}
