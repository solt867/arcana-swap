import { calculateHandColorStrengthSum, hasStrongestColor } from './deck';
import type {
  Card,
  ColorStrengthSummary,
  HandEvaluation,
  HandRank,
  RoundMode,
  Seat,
  TiePayoutMode,
} from './types';

export const HAND_RANK_INFO: Record<
  HandRank,
  { labelJa: string; multiplier: number; isAbsolute: boolean; descriptionJa: string }
> = {
  straight_flush: {
    labelJa: 'ストレートフラッシュ',
    multiplier: 3,
    isAbsolute: true,
    descriptionJa: '同色(4色)かつ連続3数字。絶対勝利 ×3',
  },
  three_of_a_kind: {
    labelJa: 'スリーカード',
    multiplier: 2,
    isAbsolute: true,
    descriptionJa: '同じ数字3枚（1〜7）。絶対勝利 ×2',
  },
  flush: {
    labelJa: 'フラッシュ',
    multiplier: 1.5,
    isAbsolute: false,
    descriptionJa: '同じ色3枚（無色は非対応）。勝利時獲得pt ×1.5',
  },
  straight: {
    labelJa: 'ストレート',
    multiplier: 1.5,
    isAbsolute: false,
    descriptionJa: '連続3数字（順不同・0-1-2 / 6-7-8 含む）。勝利時獲得pt ×1.5',
  },
  none: {
    labelJa: '役なし',
    multiplier: 1,
    isAbsolute: false,
    descriptionJa: '通常の数字勝負 ×1',
  },
};

/**
 * 3枚のカードから役・倍率・合計・最大札を判定する。
 * 無色(colorless: 0, 8)はフラッシュには寄与しないが、ストレート(0-1-2, 6-7-8含む)と合計には寄与する。
 */
export function evaluateHand(cards: readonly [Card, Card, Card]): HandEvaluation {
  const [c1, c2, c3] = cards;
  const nums = [c1.number, c2.number, c3.number].sort((a, b) => a - b);
  const sum = c1.number + c2.number + c3.number;
  const maxCard = nums[2];

  const isFlush =
    c1.color !== 'colorless' &&
    c1.color === c2.color &&
    c2.color === c3.color;
  // ソート後の連続のみ（8と0はつながらない。0-1-2、6-7-8は成立）
  const isStraight = nums[1] === nums[0] + 1 && nums[2] === nums[1] + 1;
  const isThree = nums[0] === nums[1] && nums[1] === nums[2];

  let rank: HandRank = 'none';
  if (isFlush && isStraight) {
    rank = 'straight_flush';
  } else if (isThree) {
    rank = 'three_of_a_kind';
  } else if (isFlush) {
    rank = 'flush';
  } else if (isStraight) {
    rank = 'straight';
  }

  const info = HAND_RANK_INFO[rank];
  return {
    rank,
    isAbsolute: info.isAbsolute,
    multiplier: info.multiplier,
    sum,
    maxCard,
    labelJa: info.labelJa,
  };
}

export interface ShowdownComparison {
  readonly winner: Seat | 'tie';
  readonly reasonJa: string;
}

/**
 * ショーダウンの勝敗判定（色の強さ合計によるタイブレーク対応）
 */
export function compareShowdownHands(
  playerHand: HandEvaluation,
  cpuHand: HandEvaluation,
  mode: RoundMode,
  target: number | null,
  playerColorStrengthSum = 0,
  cpuColorStrengthSum = 0,
): ShowdownComparison {
  // 1. 絶対勝利の比較
  if (playerHand.isAbsolute || cpuHand.isAbsolute) {
    if (playerHand.isAbsolute && !cpuHand.isAbsolute) {
      return { winner: 'player', reasonJa: `${playerHand.labelJa}で絶対勝利` };
    }
    if (!playerHand.isAbsolute && cpuHand.isAbsolute) {
      return { winner: 'cpu', reasonJa: `${cpuHand.labelJa}で絶対勝利` };
    }
    // 両者絶対勝利: ストレートフラッシュ > スリーカード
    if (playerHand.rank !== cpuHand.rank) {
      const winner: Seat =
        playerHand.rank === 'straight_flush' ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: '絶対役対決（ストレートフラッシュがスリーカードに勝利）',
      };
    }
    // 同じ絶対役なら合計が大きい側
    if (playerHand.sum !== cpuHand.sum) {
      const winner: Seat = playerHand.sum > cpuHand.sum ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同種絶対役対決（合計 ${playerHand.sum} vs ${cpuHand.sum}）`,
      };
    }
    // 同じ絶対役・同合計なら色の強さ合計が大きい側
    if (playerColorStrengthSum !== cpuColorStrengthSum) {
      const winner: Seat =
        playerColorStrengthSum > cpuColorStrengthSum ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同種絶対役・同合計・色強さ比較（${playerColorStrengthSum} vs ${cpuColorStrengthSum}）`,
      };
    }
    return { winner: 'tie', reasonJa: '同種絶対役・同合計・同色強さで引き分け' };
  }

  // 2. 通常モード比較
  if (mode === 'high_sum') {
    if (playerHand.sum !== cpuHand.sum) {
      const winner: Seat = playerHand.sum > cpuHand.sum ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `合計勝負（${playerHand.sum} vs ${cpuHand.sum}）`,
      };
    }
    if (playerColorStrengthSum !== cpuColorStrengthSum) {
      const winner: Seat =
        playerColorStrengthSum > cpuColorStrengthSum ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同合計・色強さ合計比較（${playerColorStrengthSum} vs ${cpuColorStrengthSum}）`,
      };
    }
    if (playerHand.maxCard !== cpuHand.maxCard) {
      const winner: Seat =
        playerHand.maxCard > cpuHand.maxCard ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同合計・最大札比較（${playerHand.maxCard} vs ${cpuHand.maxCard}）`,
      };
    }
    return { winner: 'tie', reasonJa: '同合計・同色強さ・同最大札で引き分け' };
  }

  if (mode === 'target') {
    if (target === null) {
      throw new Error('target mode requires a numeric target value');
    }
    const pDiff = Math.abs(playerHand.sum - target);
    const cDiff = Math.abs(cpuHand.sum - target);
    if (pDiff !== cDiff) {
      const winner: Seat = pDiff < cDiff ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `設定値${target}との差（差${pDiff} vs 差${cDiff}）`,
      };
    }
    // 同じ差なら設定値を超えていない側
    const pNotOver = playerHand.sum <= target;
    const cNotOver = cpuHand.sum <= target;
    if (pNotOver !== cNotOver) {
      const winner: Seat = pNotOver ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同差・設定値${target}以下優先`,
      };
    }
    // 次に3枚の色の強さ合計を比較
    if (playerColorStrengthSum !== cpuColorStrengthSum) {
      const winner: Seat =
        playerColorStrengthSum > cpuColorStrengthSum ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同差・色強さ合計比較（${playerColorStrengthSum} vs ${cpuColorStrengthSum}）`,
      };
    }
    // 次に最大札を比較
    if (playerHand.maxCard !== cpuHand.maxCard) {
      const winner: Seat =
        playerHand.maxCard > cpuHand.maxCard ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同差・最大札比較（${playerHand.maxCard} vs ${cpuHand.maxCard}）`,
      };
    }
    return { winner: 'tie', reasonJa: '同差・同色強さ・同最大札で引き分け' };
  }

  // low_sum (将来の実験用モード)
  if (playerHand.sum !== cpuHand.sum) {
    const winner: Seat = playerHand.sum < cpuHand.sum ? 'player' : 'cpu';
    return {
      winner,
      reasonJa: `最小合計勝負（${playerHand.sum} vs ${cpuHand.sum}）`,
    };
  }
  if (playerColorStrengthSum !== cpuColorStrengthSum) {
    const winner: Seat =
      playerColorStrengthSum > cpuColorStrengthSum ? 'player' : 'cpu';
    return {
      winner,
      reasonJa: `同合計・色強さ合計比較（${playerColorStrengthSum} vs ${cpuColorStrengthSum}）`,
    };
  }
  if (playerHand.maxCard !== cpuHand.maxCard) {
    const winner: Seat =
      playerHand.maxCard < cpuHand.maxCard ? 'player' : 'cpu';
    return {
      winner,
      reasonJa: `同合計・最小最大札比較（${playerHand.maxCard} vs ${cpuHand.maxCard}）`,
    };
  }
  return { winner: 'tie', reasonJa: '同合計・同色強さ・同最大札で引き分け' };
}

/**
 * 浮動小数点誤差を防ぎつつ小数（0.5刻み等）を保持する
 */
export function roundPoints(val: number): number {
  return Math.round(val * 100) / 100;
}

export interface PayoutCalculation {
  readonly roleMultiplier: number;
  readonly colorBonusPoints: number;
  readonly colorBonusAwardedTo: Seat | null;
  readonly swapPenaltyPoints: number;
  readonly swapPenaltyAppliedTo: Seat | null;
  readonly playerPoints: number;
  readonly cpuPoints: number;
}

/**
 * ショーダウンの獲得ptを計算する
 * - 勝者の役倍率を勝負ptに適用し、小数を保持
 * - 勝者が最強色（同率含む）のいずれかを含んでいれば倍率適用後に +1pt（最大1pt）
 * - 敗者がすり替え宣言していた場合は倍率適用後に +swapPenalty
 * - 引き分けは 0pt（または half）、色ボーナス・すり替えペナルティは加算しない
 */
export function calculateShowdownPayout(params: {
  winner: Seat | 'tie';
  basePot: number;
  playerCards: readonly [Card, Card, Card];
  cpuCards: readonly [Card, Card, Card];
  playerHand: HandEvaluation;
  cpuHand: HandEvaluation;
  colorStrength: ColorStrengthSummary;
  swapDeclared: Record<Seat, boolean>;
  swapPenalty: number;
  tiePayoutMode: TiePayoutMode;
}): PayoutCalculation {
  const {
    winner,
    basePot,
    playerCards,
    cpuCards,
    playerHand,
    cpuHand,
    colorStrength,
    swapDeclared,
    swapPenalty,
    tiePayoutMode,
  } = params;

  if (winner === 'tie') {
    const pts = tiePayoutMode === 'half' ? roundPoints(basePot / 2) : 0;
    return {
      roleMultiplier: 1,
      colorBonusPoints: 0,
      colorBonusAwardedTo: null,
      swapPenaltyPoints: 0,
      swapPenaltyAppliedTo: null,
      playerPoints: pts,
      cpuPoints: pts,
    };
  }

  const loser: Seat = winner === 'player' ? 'cpu' : 'player';
  const winnerHand = winner === 'player' ? playerHand : cpuHand;
  const winnerCards = winner === 'player' ? playerCards : cpuCards;

  const colorBonusPoints = hasStrongestColor(winnerCards, colorStrength) ? 1 : 0;
  const swapPenaltyPoints = swapDeclared[loser] ? swapPenalty : 0;
  const total = roundPoints(
    basePot * winnerHand.multiplier + colorBonusPoints + swapPenaltyPoints,
  );

  return {
    roleMultiplier: winnerHand.multiplier,
    colorBonusPoints,
    colorBonusAwardedTo: colorBonusPoints > 0 ? winner : null,
    swapPenaltyPoints,
    swapPenaltyAppliedTo: swapPenaltyPoints > 0 ? loser : null,
    playerPoints: winner === 'player' ? total : 0,
    cpuPoints: winner === 'cpu' ? total : 0,
  };
}

/**
 * フォールド決着の獲得ptを計算する
 * - 提示中の勝負ptを相手が獲得（役倍率なし・最強色ボーナスなし）
 * - フォールド側がすり替え宣言していた場合は +swapPenalty
 */
export function calculateFoldPayout(params: {
  foldedBy: Seat;
  basePot: number;
  swapDeclared: Record<Seat, boolean>;
  swapPenalty: number;
}): PayoutCalculation {
  const { foldedBy, basePot, swapDeclared, swapPenalty } = params;
  const winner: Seat = foldedBy === 'player' ? 'cpu' : 'player';
  const swapPenaltyPoints = swapDeclared[foldedBy] ? swapPenalty : 0;
  const total = roundPoints(basePot + swapPenaltyPoints);

  return {
    roleMultiplier: 1,
    colorBonusPoints: 0,
    colorBonusAwardedTo: null,
    swapPenaltyPoints,
    swapPenaltyAppliedTo: swapPenaltyPoints > 0 ? foldedBy : null,
    playerPoints: winner === 'player' ? total : 0,
    cpuPoints: winner === 'cpu' ? total : 0,
  };
}

export { calculateHandColorStrengthSum };
