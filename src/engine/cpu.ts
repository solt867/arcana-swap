import { calculateTargetValue, getUnknownCards } from './deck';
import { compareShowdownHands, evaluateHand } from './hand';
import { getAvailableModesForR3 } from './game';
import type { SeededRng } from './rng';
import type {
  BetActionType,
  Card,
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
 * 3枚の手札の静的スコアを評価（モードと役倍率を考慮）
 */
export function scoreThreeCards(
  cards: readonly [Card, Card, Card],
  mode: RoundMode,
  target: number | null,
): number {
  const ev = evaluateHand(cards);
  if (ev.rank === 'straight_flush') return 200 + ev.sum;
  if (ev.rank === 'three_of_a_kind') return 140 + ev.sum;

  let base = 0;
  if (mode === 'high_sum') {
    base = ev.sum * 3.2 + ev.maxCard * 0.4;
  } else if (mode === 'target') {
    const t = target ?? 13;
    const diff = Math.abs(ev.sum - t);
    const notOverBonus = ev.sum <= t ? 1.5 : 0;
    base = Math.max(0, 60 - diff * 6) + notOverBonus + ev.maxCard * 0.3;
  } else {
    // low_sum
    base = (27 - ev.sum) * 3.2 + (9 - ev.maxCard) * 0.4;
  }

  const multBonus = ev.multiplier > 1 ? 14 : 0;
  return base * (ev.multiplier > 1 ? 1.12 : 1) + multBonus;
}

function getKnownCardsFromObservation(obs: SeatObservation): Card[] {
  const known: Card[] = [...obs.publicCards];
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
 * 相手の公開札が2枚のときは残り未公開札すべてに対して厳密計算を行う。
 */
export function estimateWinProbability(
  obs: SeatObservation,
  ownCards: readonly [Card, Card, Card],
  rng: SeededRng,
  difficulty: CpuDifficulty,
): { winProb: number; tieProb: number; ownEval: HandEvaluation } {
  const mode = obs.mode ?? 'high_sum';
  const target =
    mode === 'target'
      ? (obs.target ?? calculateTargetValue(obs.publicCards))
      : null;

  const ownEval = evaluateHand(ownCards);
  const unknown = getUnknownCards(getKnownCardsFromObservation(obs));
  const oppVisible = obs.opponentVisibleSlots.filter(
    (c): c is Card => c !== null,
  );

  let wins = 0;
  let ties = 0;
  let total = 0;

  if (oppVisible.length === 2 && unknown.length >= 1) {
    // 厳密列挙（相手の残り1枚を全未公開札で評価）
    const [o1, o2] = oppVisible;
    for (const cand of unknown) {
      const oppEval = evaluateHand([cand, o1, o2]);
      const cmp = compareShowdownHands(ownEval, oppEval, mode, target);
      if (cmp.winner === 'player') wins += 1;
      else if (cmp.winner === 'tie') ties += 1;
      total += 1;
    }
  } else if (oppVisible.length === 1 && unknown.length >= 2) {
    const sampleCount = difficulty === 'hard' ? 48 : difficulty === 'normal' ? 28 : 16;
    const o1 = oppVisible[0];
    for (let s = 0; s < sampleCount; s++) {
      const i = rng.nextInt(unknown.length);
      let j = rng.nextInt(unknown.length - 1);
      if (j >= i) j += 1;
      const oppEval = evaluateHand([unknown[i], unknown[j], o1]);
      const cmp = compareShowdownHands(ownEval, oppEval, mode, target);
      if (cmp.winner === 'player') wins += 1;
      else if (cmp.winner === 'tie') ties += 1;
      total += 1;
    }
  } else if (unknown.length >= 3) {
    const sampleCount = 24;
    for (let s = 0; s < sampleCount; s++) {
      const picked = rng.shuffle(unknown).slice(0, 3) as [Card, Card, Card];
      const oppEval = evaluateHand(picked);
      const cmp = compareShowdownHands(ownEval, oppEval, mode, target);
      if (cmp.winner === 'player') wins += 1;
      else if (cmp.winner === 'tie') ties += 1;
      total += 1;
    }
  }

  if (total === 0) {
    return { winProb: 0.5, tieProb: 0, ownEval };
  }

  let winProb = wins / total;
  const tieProb = ties / total;

  // 相手がすり替え宣言済みの最終ベットでは、相手の手が強化されている可能性を織り込む
  if (obs.opponentSwapDeclared === true && obs.phase === 'bet_3') {
    const penaltyFactor = difficulty === 'hard' ? 0.08 : 0.05;
    winProb = Math.max(0.02, winProb - penaltyFactor);
  }

  // easyは評価にノイズを混ぜて人間的なムラを作る
  if (difficulty === 'easy') {
    const noise = (rng.next() - 0.5) * 0.24;
    winProb = Math.min(0.98, Math.max(0.02, winProb + noise));
  }

  return { winProb, tieProb, ownEval };
}

/**
 * R3のモード選択（手札5枚と公開10枚から最も有利なモードを選ぶ）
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
      const s = scoreThreeCards(combo, mode, mode === 'target' ? target : null);
      if (s > modeBest) modeBest = s;
    }
    // モード間のスケール差を軽く正規化
    const normalized =
      mode === 'target' ? modeBest * 1.05 : modeBest;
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
    score: scoreThreeCards(combo, mode, target),
  }));
  scored.sort((a, b) => b.score - a.score);

  let chosenCombo = scored[0].combo;
  if (difficulty === 'easy' && scored.length >= 3 && rng.next() < 0.35) {
    chosenCombo = scored[rng.nextInt(Math.min(4, scored.length))].combo;
  } else if (difficulty === 'normal' && scored.length >= 2 && rng.next() < 0.15) {
    chosenCombo = scored[1].combo;
  }

  // 公開順の戦略的並び替え:
  // [0]=左(最後公開/すり替え枠), [1]=中(2番目), [2]=右(1番目)
  const ordered = [...chosenCombo];
  if (difficulty === 'easy') {
    const shuffled = rng.shuffle(ordered);
    return [shuffled[0].id, shuffled[1].id, shuffled[2].id];
  }

  // 強い札や役を隠すため、高数字（または特徴的な札）を左に隠しやすくする
  ordered.sort((a, b) => b.number - a.number);
  if (mode === 'low_sum') {
    ordered.reverse();
  }

  // 常に同じパターンだと読まれるので確率で右と中・左を入れ替える
  if (rng.next() < (difficulty === 'hard' ? 0.3 : 0.25)) {
    const tmp = ordered[0];
    ordered[0] = ordered[1];
    ordered[1] = tmp;
  }

  return [ordered[0].id, ordered[1].id, ordered[2].id];
}

/**
 * すり替え宣言をするかどうかを決定する（実交換の期待値 + 強手のフリ + 弱手ブラフ）
 */
export function cpuChooseSwapDeclaration(
  obs: SeatObservation,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): boolean {
  if (!obs.ownSlots || obs.ownReserve.length === 0) return false;

  const [left, center, right] = obs.ownSlots;
  const currentEst = estimateWinProbability(obs, [left, center, right], rng, difficulty);
  const currentEv =
    currentEst.winProb * currentEst.ownEval.multiplier -
    (1 - currentEst.winProb - currentEst.tieProb);

  let bestAltEv = currentEv;
  let bestAltWinProb = currentEst.winProb;

  for (const res of obs.ownReserve) {
    const altEst = estimateWinProbability(obs, [res, center, right], rng, difficulty);
    const altEv =
      altEst.winProb * altEst.ownEval.multiplier -
      (1 - altEst.winProb - altEst.tieProb);
    if (altEv > bestAltEv) {
      bestAltEv = altEv;
      bestAltWinProb = altEst.winProb;
    }
  }

  const gain = bestAltEv - currentEv;
  const penaltyRisk =
    (1 - bestAltWinProb) * (obs.config.swapPenalty / Math.max(3, obs.currentPot + 1)) * 0.5;

  // 1. 実交換で明確に有利になる場合（相手公開札を見ての軌道修正）
  const threshold =
    difficulty === 'hard' ? 0.04 : difficulty === 'normal' ? 0.035 : 0.02;
  if (gain - penaltyRisk > threshold) {
    return true;
  }

  // 2. 強い手での「フリ（交換しない宣言）」によるブラフ
  if (currentEst.winProb >= 0.72) {
    const fakeRate =
      difficulty === 'hard' ? 0.16 : difficulty === 'normal' ? 0.12 : 0.08;
    if (rng.next() < fakeRate) {
      return true;
    }
  }

  // 3. 弱い手でのブラフ宣言（プレッシャーをかけてフォールドを狙う）
  if (currentEst.winProb <= 0.34 && bestAltWinProb <= 0.44) {
    const bluffRate =
      difficulty === 'hard' ? 0.15 : difficulty === 'normal' ? 0.12 : 0.1;
    if (rng.next() < bluffRate) {
      return true;
    }
  }

  return false;
}

/**
 * すり替え宣言後に [元の左札, 控え1, 控え2] から1枚を秘密裏に選ぶ
 */
export function cpuChooseSwapCard(
  obs: SeatObservation,
  rng: SeededRng,
  difficulty: CpuDifficulty,
): string {
  if (!obs.ownSlots) {
    throw new Error('CPU has no slots to swap');
  }
  const [left, center, right] = obs.ownSlots;
  const candidates: Card[] = [left, ...obs.ownReserve];

  let bestCard = left;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const est = estimateWinProbability(obs, [cand, center, right], rng, difficulty);
    const ev =
      est.winProb * (obs.currentPot * est.ownEval.multiplier) -
      (1 - est.winProb - est.tieProb) * (obs.currentPot + obs.config.swapPenalty);
    if (ev > bestScore) {
      bestScore = ev;
      bestCard = cand;
    }
  }

  // easyは稀に次点を選ぶ
  if (difficulty === 'easy' && candidates.length >= 2 && rng.next() < 0.15) {
    return rng.pick(candidates).id;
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

  const { winProb, tieProb, ownEval } = estimateWinProbability(
    obs,
    obs.ownSlots,
    rng,
    difficulty,
  );
  const loseProb = Math.max(0, 1 - winProb - tieProb);
  const pot = obs.currentPot;
  const ownSwapPenalty = obs.ownSwapDeclared ? obs.config.swapPenalty : 0;
  const oppSwapPenalty = obs.opponentSwapDeclared ? obs.config.swapPenalty : 0;

  // 相手がレイズしている場面（call / raise / fold）
  if (obs.betting?.facingRaise) {
    // フォールド時は提示中pt（倍率なし）の損失。継続すると3枚目公開でpt増＋相手の役倍率リスクがある
    const minPot = obs.round >= 3 ? obs.config.minPotFromR3 : 1;
    const expectedShowdownPot = Math.max(minPot, 3 + obs.totalRaises);
    const expectedOppMult = obs.opponentSwapDeclared ? 1.32 : 1.24;

    const foldEv = -(pot + ownSwapPenalty);
    const callEv =
      winProb * (expectedShowdownPot * ownEval.multiplier + oppSwapPenalty) -
      loseProb * (expectedShowdownPot * expectedOppMult + ownSwapPenalty);

    // 強い手ならリレイズを検討
    const reraiseThreshold =
      difficulty === 'hard' ? 0.72 : difficulty === 'normal' ? 0.75 : 0.8;
    if (allowed.includes('raise') && winProb >= reraiseThreshold && rng.next() < 0.6) {
      return 'raise';
    }

    // 時々ブラフリレイズ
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

    // コール vs フォールドの判定（序盤はすり替え余地があるためやや粘る）
    const stageMargin =
      obs.phase === 'bet_1' ? -0.5 : obs.phase === 'bet_2' ? -0.15 : 0.15;
    const difficultyBias =
      difficulty === 'easy' ? -0.35 : difficulty === 'normal' ? 0 : 0.15;

    if (callEv >= foldEv + stageMargin + difficultyBias) {
      return 'call';
    }

    // すり替え直後に相手へ押された場合、少しブラフキャッチも混ぜる
    if (obs.phase === 'bet_3' && winProb >= 0.32 && rng.next() < 0.25) {
      return 'call';
    }

    return allowed.includes('fold') ? 'fold' : 'call';
  }

  // レイズに直面していない場面（check / raise）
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
      const valueRaiseFreq = ownEval.multiplier >= 1.5 ? 0.82 : 0.65;
      if (rng.next() < valueRaiseFreq) {
        return 'raise';
      }
    }

    // ブラフレイズ（特にすり替え宣言後のbet_3はブラフを少し増やす）
    let bluffProb =
      difficulty === 'hard' ? 0.14 : difficulty === 'normal' ? 0.1 : 0.08;
    if (obs.phase === 'bet_3' && obs.ownSwapDeclared) {
      bluffProb += 0.12;
    }
    if (winProb < 0.42 && rng.next() < bluffProb) {
      return 'raise';
    }
  }

  return allowed.includes('check') ? 'check' : allowed[0];
}
