import {
  calculateColorStrength,
  calculateHandColorStrengthSum,
  calculateTargetValue,
  getUnknownCards,
  hasStrongestColor,
} from './deck';
import { compareShowdownHands, evaluateHand } from './hand';
import { getAvailableModesForR3 } from './game';
import type { SeededRng } from './rng';
import type {
  BetActionType,
  Card,
  ColorStrengthSummary,
  CpuDifficulty,
  HandEvaluation,
  RoundMode,
  SeatObservation,
} from './types';

function combinations3(cards: readonly Card[]): Array<[Card, Card, Card]> {
  const res: Array<[Card, Card, Card]> = [];
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      for (let k = j + 1; k < cards.length; k++) {
        res.push([cards[i], cards[j], cards[k]]);
      }
    }
  }
  return res;
}

/**
 * 3枚の手札の静的スコアを評価（モード・役倍率・色の強さ・最強色ボーナスを考慮）
 */
export function scoreThreeCards(
  cards: readonly [Card, Card, Card],
  mode: RoundMode,
  target: number | null,
  colorStrength?: ColorStrengthSummary,
): number {
  const ev = evaluateHand(cards);
  const colorSum = colorStrength
    ? calculateHandColorStrengthSum(cards, colorStrength)
    : 0;
  const strongestBonus =
    colorStrength && hasStrongestColor(cards, colorStrength) ? 3.5 : 0;

  if (ev.rank === 'straight_flush') return 220 + ev.sum + colorSum * 0.5;
  if (ev.rank === 'three_of_a_kind') return 150 + ev.sum + colorSum * 0.5;

  let base = 0;
  if (mode === 'high_sum') {
    base = ev.sum * 3.4 + colorSum * 0.8 + ev.maxCard * 0.35;
  } else if (mode === 'target') {
    const t = target ?? 12;
    const diff = Math.abs(ev.sum - t);
    const notOverBonus = ev.sum <= t ? 1.8 : 0;
    base = Math.max(0, 62 - diff * 6.5) + notOverBonus + colorSum * 0.7 + ev.maxCard * 0.25;
  } else {
    base = (24 - ev.sum) * 3.4 + colorSum * 0.8 + (8 - ev.maxCard) * 0.35;
  }

  const multBonus = ev.multiplier > 1 ? 15 : 0;
  return base * (ev.multiplier > 1 ? 1.12 : 1) + multBonus + strongestBonus;
}

function getKnownCardsFromObservation(obs: SeatObservation): Card[] {
  const known: Card[] = [...obs.publicCards, ...obs.visibleUsedCards];
  if (obs.ownSlots) {
    known.push(...obs.ownSlots, ...obs.ownReserve);
  } else {
    known.push(...obs.ownDealtHand);
  }
  for (const c of obs.opponentVisibleSlots) {
    if (c) known.push(c);
  }
  return known;
}

/**
 * 観測可能な情報のみを使って勝率を推定する。
 * - 相手の公開札が2枚かつ相手が公開札交換していた場合は、相手の左札も公開情報として確定計算
 * - 相手の公開札が2枚で左札が未公開の場合は、残り未確認札すべてに対して厳密列挙
 */
export function estimateWinProbability(
  obs: SeatObservation,
  ownCards: readonly [Card, Card, Card],
  rng: SeededRng,
  difficulty: CpuDifficulty,
  overridePublicCards?: readonly Card[],
): {
  winProb: number;
  tieProb: number;
  ownEval: HandEvaluation;
  hasStrongest: boolean;
} {
  const mode = obs.mode ?? 'high_sum';
  const target =
    mode === 'target'
      ? (obs.target ?? calculateTargetValue(obs.publicCards))
      : null;

  const activePublic = overridePublicCards ?? obs.publicCards;
  const strength = calculateColorStrength(activePublic);
  const ownEval = evaluateHand(ownCards);
  const ownColorSum = calculateHandColorStrengthSum(ownCards, strength);
  const hasStrongest = hasStrongestColor(ownCards, strength);

  const known = getKnownCardsFromObservation(obs);
  if (overridePublicCards) {
    known.push(...overridePublicCards);
  }
  const unknown = getUnknownCards(known);
  const oppVisible = obs.opponentVisibleSlots.filter(
    (c): c is Card => c !== null,
  );

  // 相手が公開札とすり替えを行っていた場合、相手の新しい左札は公開情報として確定している
  const oppSeat = obs.seat === 'player' ? 'cpu' : 'player';
  const oppPublicSwap = [...obs.publicSwapEvents]
    .reverse()
    .find((ev) => ev.actor === oppSeat);

  let wins = 0;
  let ties = 0;
  let total = 0;

  if (oppVisible.length === 2 && oppPublicSwap) {
    const oppCards: [Card, Card, Card] = [
      oppPublicSwap.takenCard,
      oppVisible[0],
      oppVisible[1],
    ];
    const oppEval = evaluateHand(oppCards);
    const oppColorSum = calculateHandColorStrengthSum(oppCards, strength);
    const cmp = compareShowdownHands(
      ownEval,
      oppEval,
      mode,
      target,
      ownColorSum,
      oppColorSum,
    );
    wins = cmp.winner === 'player' ? 1 : 0;
    ties = cmp.winner === 'tie' ? 1 : 0;
    total = 1;
  } else if (oppVisible.length === 2 && unknown.length >= 1) {
    const [o1, o2] = oppVisible;
    for (const cand of unknown) {
      const oppCards: [Card, Card, Card] = [cand, o1, o2];
      const oppEval = evaluateHand(oppCards);
      const oppColorSum = calculateHandColorStrengthSum(oppCards, strength);
      const cmp = compareShowdownHands(
        ownEval,
        oppEval,
        mode,
        target,
        ownColorSum,
        oppColorSum,
      );
      if (cmp.winner === 'player') wins += 1;
      else if (cmp.winner === 'tie') ties += 1;
      total += 1;
    }
  } else if (oppVisible.length === 1 && unknown.length >= 2) {
    const sampleCount =
      difficulty === 'hard' ? 44 : difficulty === 'normal' ? 28 : 16;
    const o1 = oppVisible[0];
    for (let s = 0; s < sampleCount; s++) {
      const i = rng.nextInt(unknown.length);
      let j = rng.nextInt(unknown.length - 1);
      if (j >= i) j += 1;
      const oppCards: [Card, Card, Card] = [unknown[i], unknown[j], o1];
      const oppEval = evaluateHand(oppCards);
      const oppColorSum = calculateHandColorStrengthSum(oppCards, strength);
      const cmp = compareShowdownHands(
        ownEval,
        oppEval,
        mode,
        target,
        ownColorSum,
        oppColorSum,
      );
      if (cmp.winner === 'player') wins += 1;
      else if (cmp.winner === 'tie') ties += 1;
      total += 1;
    }
  } else if (unknown.length >= 3) {
    const sampleCount = 24;
    for (let s = 0; s < sampleCount; s++) {
      const picked = rng.shuffle(unknown).slice(0, 3) as [Card, Card, Card];
      const oppEval = evaluateHand(picked);
      const oppColorSum = calculateHandColorStrengthSum(picked, strength);
      const cmp = compareShowdownHands(
        ownEval,
        oppEval,
        mode,
        target,
        ownColorSum,
        oppColorSum,
      );
      if (cmp.winner === 'player') wins += 1;
      else if (cmp.winner === 'tie') ties += 1;
      total += 1;
    }
  }

  if (total === 0) {
    return { winProb: 0.5, tieProb: 0, ownEval, hasStrongest };
  }

  let winProb = wins / total;
  const tieProb = ties / total;

  // 相手が非公開のすり替え（控え交換またはフリ）を宣言していた場合、強化の可能性を少し織り込む
  if (obs.opponentSwapDeclared === true && !oppPublicSwap && obs.phase === 'bet_3') {
    const penaltyFactor = difficulty === 'hard' ? 0.07 : 0.04;
    winProb = Math.max(0.02, winProb - penaltyFactor);
  }

  if (difficulty === 'easy') {
    const noise = (rng.next() - 0.5) * 0.24;
    winProb = Math.min(0.98, Math.max(0.02, winProb + noise));
  }

  return { winProb, tieProb, ownEval, hasStrongest };
}

/**
 * R3のモード選択（手札5枚と初期公開札から最も有利なモードを選ぶ）
 */
export function cpuChooseR3Mode(
  obs: SeatObservation,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): RoundMode {
  const available = getAvailableModesForR3(obs.config);
  if (available.length === 1) return available[0];

  if (difficulty === 'easy' && rng.next() < 0.35) {
    return rng.pick(available);
  }

  const target = calculateTargetValue(obs.publicCards);
  const combos = combinations3(obs.ownDealtHand);

  let bestMode: RoundMode = available[0];
  let bestScore = -Infinity;

  for (const mode of available) {
    let modeBest = -Infinity;
    for (const combo of combos) {
      const s = scoreThreeCards(
        combo,
        mode,
        mode === 'target' ? target : null,
        obs.colorStrength,
      );
      if (s > modeBest) modeBest = s;
    }
    const normalized = mode === 'target' ? modeBest * 1.05 : modeBest;
    if (normalized > bestScore) {
      bestScore = normalized;
      bestMode = mode;
    }
  }

  return bestMode;
}

/**
 * 5枚から3枚を選び、[左(3番目公開/すり替え枠), 中(2番目公開), 右(1番目公開)] の順を決定する
 */
export function cpuChooseSlots(
  obs: SeatObservation,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): [string, string, string] {
  const mode = obs.mode ?? 'high_sum';
  const target =
    mode === 'target'
      ? (obs.target ?? calculateTargetValue(obs.publicCards))
      : null;

  const combos = combinations3(obs.ownDealtHand);
  const scored = combos.map((combo) => ({
    combo,
    score: scoreThreeCards(combo, mode, target, obs.colorStrength),
  }));
  scored.sort((a, b) => b.score - a.score);

  let chosenCombo = scored[0].combo;
  if (difficulty === 'easy' && scored.length >= 3 && rng.next() < 0.35) {
    chosenCombo = scored[rng.nextInt(Math.min(4, scored.length))].combo;
  } else if (difficulty === 'normal' && scored.length >= 2 && rng.next() < 0.15) {
    chosenCombo = scored[1].combo;
  }

  const ordered = [...chosenCombo];
  if (difficulty === 'easy') {
    const shuffled = rng.shuffle(ordered);
    return [shuffled[0].id, shuffled[1].id, shuffled[2].id];
  }

  ordered.sort((a, b) => b.number - a.number);
  if (mode === 'low_sum') {
    ordered.reverse();
  }

  if (rng.next() < (difficulty === 'hard' ? 0.3 : 0.25)) {
    const tmp = ordered[0];
    ordered[0] = ordered[1];
    ordered[1] = tmp;
  }

  return [ordered[0].id, ordered[1].id, ordered[2].id];
}

function evaluateSwapCandidateEv(
  obs: SeatObservation,
  cand: Card,
  isPublicSwap: boolean,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): { ev: number; winProb: number } {
  const [oldLeft, center, right] = obs.ownSlots!;
  const overridePublic = isPublicSwap
    ? obs.publicCards.map((c) => (c.id === cand.id ? oldLeft : c))
    : undefined;

  const est = estimateWinProbability(
    obs,
    [cand, center, right],
    rng,
    difficulty,
    overridePublic,
  );
  const minPot = obs.round >= 3 ? obs.config.minPotFromR3 : 1;
  const showdownPot = Math.max(minPot, 3 + obs.totalRaises);
  const colorBonus = est.hasStrongest ? 1 : 0;
  // 公開札交換は自分の左札が相手に割れるため、わずかな情報開示コストを加味する
  const infoCost = isPublicSwap ? 0.22 : 0;
  const ev =
    est.winProb * (showdownPot * est.ownEval.multiplier + colorBonus) -
    (1 - est.winProb - est.tieProb) * (showdownPot + obs.config.swapPenalty) -
    infoCost;
  return { ev, winProb: est.winProb };
}

/**
 * すり替え宣言をするかどうかを決定する（控え交換＋公開札交換の改善幅・強手のフリ・弱手ブラフを考慮）
 */
export function cpuChooseSwapDeclaration(
  obs: SeatObservation,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): boolean {
  if (!obs.ownSlots) return false;
  const [left, center, right] = obs.ownSlots;

  const currentEst = estimateWinProbability(obs, [left, center, right], rng, difficulty);
  const minPot = obs.round >= 3 ? obs.config.minPotFromR3 : 1;
  const showdownPot = Math.max(minPot, 3 + obs.totalRaises);
  const currentBonus = currentEst.hasStrongest ? 1 : 0;
  const currentEv =
    currentEst.winProb * (showdownPot * currentEst.ownEval.multiplier + currentBonus) -
    (1 - currentEst.winProb - currentEst.tieProb) * showdownPot;

  let bestAltEv = -Infinity;
  let bestAltWinProb = currentEst.winProb;

  for (const res of obs.ownReserve) {
    const r = evaluateSwapCandidateEv(obs, res, false, rng, difficulty);
    if (r.ev > bestAltEv) {
      bestAltEv = r.ev;
      bestAltWinProb = r.winProb;
    }
  }
  for (const pub of obs.publicCards) {
    const r = evaluateSwapCandidateEv(obs, pub, true, rng, difficulty);
    if (r.ev > bestAltEv) {
      bestAltEv = r.ev;
      bestAltWinProb = r.winProb;
    }
  }

  const gain = bestAltEv - currentEv;
  const threshold =
    difficulty === 'hard' ? 0.35 : difficulty === 'normal' ? 0.4 : 0.3;
  if (gain > threshold) {
    return true;
  }

  // 強い手での「フリ」
  if (currentEst.winProb >= 0.74) {
    const fakeRate =
      difficulty === 'hard' ? 0.14 : difficulty === 'normal' ? 0.1 : 0.06;
    if (rng.next() < fakeRate) {
      return true;
    }
  }

  // 弱い手でのブラフ宣言
  if (currentEst.winProb <= 0.32 && bestAltWinProb <= 0.42) {
    const bluffRate =
      difficulty === 'hard' ? 0.12 : difficulty === 'normal' ? 0.09 : 0.08;
    if (rng.next() < bluffRate) {
      return true;
    }
  }

  return false;
}

/**
 * すり替え宣言後に [元の左札(フリ), 控え2枚, 共通公開札] から1枚を選ぶ
 */
export function cpuChooseSwapCard(
  obs: SeatObservation,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): string {
  if (!obs.ownSlots) {
    throw new Error('CPU has no slots to swap');
  }
  const [left] = obs.ownSlots;

  const candidates: Array<{ card: Card; isPublic: boolean }> = [
    { card: left, isPublic: false },
    ...obs.ownReserve.map((c) => ({ card: c, isPublic: false })),
    ...obs.publicCards.map((c) => ({ card: c, isPublic: true })),
  ];

  let bestCard = left;
  let bestEv = -Infinity;

  for (const item of candidates) {
    const { ev } = evaluateSwapCandidateEv(
      obs,
      item.card,
      item.isPublic,
      rng,
      difficulty,
    );
    if (ev > bestEv) {
      bestEv = ev;
      bestCard = item.card;
    }
  }

  if (difficulty === 'easy' && candidates.length >= 2 && rng.next() < 0.12) {
    return rng.pick(candidates).card.id;
  }

  return bestCard.id;
}

/**
 * ベットアクション（check / raise / call / fold）を選択する
 */
export function cpuChooseBetAction(
  obs: SeatObservation,
  allowed: readonly BetActionType[],
  rng: SeededRng,
  difficulty: CpuDifficulty,
): BetActionType {
  if (allowed.length === 0) {
    throw new Error('No allowed bet actions for CPU');
  }
  if (allowed.length === 1) return allowed[0];
  if (!obs.ownSlots) return allowed[0];

  const { winProb, tieProb, ownEval, hasStrongest } = estimateWinProbability(
    obs,
    obs.ownSlots,
    rng,
    difficulty,
  );
  const loseProb = Math.max(0, 1 - winProb - tieProb);
  const pot = obs.currentPot;
  const ownSwapPenalty = obs.ownSwapDeclared ? obs.config.swapPenalty : 0;
  const oppSwapPenalty = obs.opponentSwapDeclared ? obs.config.swapPenalty : 0;
  const ownColorBonus = hasStrongest ? 1 : 0;

  if (obs.betting?.facingRaise) {
    const minPot = obs.round >= 3 ? obs.config.minPotFromR3 : 1;
    const expectedShowdownPot = Math.max(minPot, 3 + obs.totalRaises);
    const expectedOppMult = obs.opponentSwapDeclared ? 1.32 : 1.24;

    const foldEv = -(pot + ownSwapPenalty);
    const callEv =
      winProb *
        (expectedShowdownPot * ownEval.multiplier + ownColorBonus + oppSwapPenalty) -
      loseProb * (expectedShowdownPot * expectedOppMult + 0.65 + ownSwapPenalty);

    const reraiseThreshold =
      difficulty === 'hard' ? 0.72 : difficulty === 'normal' ? 0.75 : 0.8;
    if (allowed.includes('raise') && winProb >= reraiseThreshold && rng.next() < 0.6) {
      return 'raise';
    }

    const bluffReraiseRate =
      difficulty === 'hard' ? 0.08 : difficulty === 'normal' ? 0.05 : 0.04;
    if (
      allowed.includes('raise') &&
      obs.phase === 'bet_3' &&
      winProb < 0.3 &&
      rng.next() < bluffReraiseRate
    ) {
      return 'raise';
    }

    const stageMargin =
      obs.phase === 'bet_1' ? -0.5 : obs.phase === 'bet_2' ? -0.15 : 0.15;
    const difficultyBias =
      difficulty === 'easy' ? -0.35 : difficulty === 'normal' ? 0 : 0.15;

    if (callEv >= foldEv + stageMargin + difficultyBias) {
      return 'call';
    }

    if (obs.phase === 'bet_3' && winProb >= 0.32 && rng.next() < 0.25) {
      return 'call';
    }

    return allowed.includes('fold') ? 'fold' : 'call';
  }

  if (allowed.includes('raise')) {
    const valueRaiseThreshold =
      obs.phase === 'bet_3'
        ? difficulty === 'hard'
          ? 0.6
          : 0.64
        : difficulty === 'hard'
          ? 0.64
          : 0.68;

    if (winProb >= valueRaiseThreshold) {
      const valueRaiseFreq = ownEval.multiplier >= 1.5 || hasStrongest ? 0.8 : 0.64;
      if (rng.next() < valueRaiseFreq) {
        return 'raise';
      }
    }

    let bluffProb =
      difficulty === 'hard' ? 0.14 : difficulty === 'normal' ? 0.1 : 0.08;
    if (obs.phase === 'bet_3' && obs.ownSwapDeclared) {
      bluffProb += 0.1;
    }
    if (winProb < 0.42 && rng.next() < bluffProb) {
      return 'raise';
    }
  }

  return allowed.includes('check') ? 'check' : allowed[0];
}
