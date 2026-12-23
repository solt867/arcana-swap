import type {
  Card,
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
    descriptionJa: '同色かつ連続3数字（9-0は非連続）。絶対勝利 ×3',
  },
  three_of_a_kind: {
    labelJa: 'スリーカード',
    multiplier: 2,
    isAbsolute: true,
    descriptionJa: '同じ数字3枚。絶対勝利 ×2',
  },
  flush: {
    labelJa: 'フラッシュ',
    multiplier: 1.5,
    isAbsolute: false,
    descriptionJa: '同じ色3枚。勝利時獲得pt ×1.5',
  },
  straight: {
    labelJa: 'ストレート',
    multiplier: 1.5,
    isAbsolute: false,
    descriptionJa: '連続3数字（順不同・9-0非連続）。勝利時獲得pt ×1.5',
  },
  none: {
    labelJa: '役なし',
    multiplier: 1,
    isAbsolute: false,
    descriptionJa: '通常の数字勝負 ×1',
  },
};

/**
 * 3枚のカードから役・倍率・合計・最大札を判定する
 */
export function evaluateHand(cards: readonly [Card, Card, Card]): HandEvaluation {
  const [c1, c2, c3] = cards;
  const nums = [c1.number, c2.number, c3.number].sort((a, b) => a - b);
  const sum = c1.number + c2.number + c3.number;
  const maxCard = nums[2];

  const isFlush = c1.color === c2.color && c2.color === c3.color;
  // 9と0はつながらない（ソート後の連続のみ）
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
 * ショーダウンの勝敗判定
 */
export function compareShowdownHands(
  playerHand: HandEvaluation,
  cpuHand: HandEvaluation,
  mode: RoundMode,
  target: number | null,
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
    return { winner: 'tie', reasonJa: '同種絶対役・同合計で引き分け' };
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
    if (playerHand.maxCard !== cpuHand.maxCard) {
      const winner: Seat =
        playerHand.maxCard > cpuHand.maxCard ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同合計・最大札比較（${playerHand.maxCard} vs ${cpuHand.maxCard}）`,
      };
    }
    return { winner: 'tie', reasonJa: '同合計・同最大札で引き分け' };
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
    // 次に最大札を比較
    if (playerHand.maxCard !== cpuHand.maxCard) {
      const winner: Seat =
        playerHand.maxCard > cpuHand.maxCard ? 'player' : 'cpu';
      return {
        winner,
        reasonJa: `同差・最大札比較（${playerHand.maxCard} vs ${cpuHand.maxCard}）`,
      };
    }
    return { winner: 'tie', reasonJa: '同差・同最大札で引き分け' };
  }

  // low_sum (将来の実験用モード)
  if (playerHand.sum !== cpuHand.sum) {
    const winner: Seat = playerHand.sum < cpuHand.sum ? 'player' : 'cpu';
    return {
      winner,
      reasonJa: `最小合計勝負（${playerHand.sum} vs ${cpuHand.sum}）`,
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
  return { winner: 'tie', reasonJa: '同合計・同最大札で引き分け' };
}

/**
 * 浮動小数点誤差を防ぎつつ小数（0.5刻み等）を保持する
 */
export function roundPoints(val: number): number {
  return Math.round(val * 100) / 100;
}

export interface PayoutCalculation {
  readonly playerPoints: number;
  readonly cpuPoints: number;
  readonly swapPenaltyAppliedTo: Seat | null;
}

/**
 * ショーダウンの獲得ptを計算する
 * - 勝者の役倍率を勝負ptに適用し、小数を保持
 * - 敗者がすり替え宣言していた場合は倍率適用後に +swapPenalty
 * - 引き分けは 0pt（または tiePayoutMode === 'half' で元の半分ずつ）、すり替えペナルティは加算しない
 */
export function calculateShowdownPayout(params: {
  winner: Seat | 'tie';
  basePot: number;
  playerHand: HandEvaluation;
  cpuHand: HandEvaluation;
  swapDeclared: Record<Seat, boolean>;
  swapPenalty: number;
  tiePayoutMode: TiePayoutMode;
}): PayoutCalculation {
  const {
    winner,
    basePot,
    playerHand,
    cpuHand,
    swapDeclared,
    swapPenalty,
    tiePayoutMode,
  } = params;

  if (winner === 'tie') {
    if (tiePayoutMode === 'half') {
      const half = roundPoints(basePot / 2);
      return {
        playerPoints: half,
        cpuPoints: half,
        swapPenaltyAppliedTo: null,
      };
    }
    return { playerPoints: 0, cpuPoints: 0, swapPenaltyAppliedTo: null };
  }

  const loser: Seat = winner === 'player' ? 'cpu' : 'player';
  const winnerHand = winner === 'player' ? playerHand : cpuHand;
  const penalty = swapDeclared[loser] ? swapPenalty : 0;
  const total = roundPoints(basePot * winnerHand.multiplier + penalty);

  return {
    playerPoints: winner === 'player' ? total : 0,
    cpuPoints: winner === 'cpu' ? total : 0,
    swapPenaltyAppliedTo: penalty > 0 ? loser : null,
  };
}

/**
 * フォールド決着の獲得ptを計算する
 * - 提示中の勝負ptを相手が獲得（役倍率なし）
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
  const penalty = swapDeclared[foldedBy] ? swapPenalty : 0;
  const total = roundPoints(basePot + penalty);

  return {
    playerPoints: winner === 'player' ? total : 0,
    cpuPoints: winner === 'cpu' ? total : 0,
    swapPenaltyAppliedTo: penalty > 0 ? foldedBy : null,
  };
}
