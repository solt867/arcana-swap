import {
  COLOR_LABELS_JA,
  calculateColorStrength,
  calculateHandColorStrengthSum,
  calculateTargetValue,
  dealRoundWithCarryover,
  formatCardJa,
} from './deck';
import {
  calculateFoldPayout,
  calculateShowdownPayout,
  compareShowdownHands,
  evaluateHand,
  roundPoints,
} from './hand';
import { createRng } from './rng';
import {
  DEFAULT_GAME_CONFIG,
  type BattleLogEntry,
  type BetActionRecord,
  type BetActionType,
  type BetStage,
  type BettingState,
  type Card,
  type GameConfig,
  type MatchState,
  type PlayerRoundData,
  type PublicSwapEvent,
  type RoundMode,
  type RoundResult,
  type RoundState,
  type SanitizedRoundResult,
  type Seat,
  type SeatObservation,
  type SwapKind,
  type SwapState,
  type UsedCardRecord,
} from './types';

export function otherSeat(seat: Seat): Seat {
  return seat === 'player' ? 'cpu' : 'player';
}

export function seatLabelJa(seat: Seat): string {
  return seat === 'player' ? 'あなた' : 'CPU';
}

export function modeLabelJa(mode: RoundMode): string {
  switch (mode) {
    case 'high_sum':
      return '合計勝負（大きい方）';
    case 'target':
      return '設定値勝負';
    case 'low_sum':
      return '最小合計勝負（実験）';
  }
}

export function roundLabelJa(round: number, isSuddenDeath: boolean): string {
  if (isSuddenDeath) {
    const sdNum = round - 3;
    return sdNum === 1 ? 'サドンデス' : `サドンデス${sdNum}`;
  }
  return `R${round}`;
}

export function computePot(
  round: number,
  revealedCount: number,
  totalRaises: number,
  config: GameConfig,
): number {
  const minPot = round >= 3 ? config.minPotFromR3 : 1;
  return Math.max(minPot, revealedCount + totalRaises);
}

/**
 * 先手はベット段階・ラウンドを通じて交互にする
 */
export function getFirstActor(round: number, stage: BetStage): Seat {
  const stageIdx = stage === 'bet_1' ? 0 : stage === 'bet_2' ? 1 : 2;
  const globalIdx = (round - 1) * 3 + stageIdx;
  return globalIdx % 2 === 0 ? 'player' : 'cpu';
}

export function getAvailableModesForR3(config: GameConfig): RoundMode[] {
  return config.enableR3LowSumMode
    ? ['high_sum', 'target', 'low_sum']
    : ['high_sum', 'target'];
}

function createInitialSwapState(): SwapState {
  return {
    reached: false,
    declarations: { player: null, cpu: null },
    declarationsRevealed: false,
    executeOrder: [],
    currentExecutor: null,
    executed: { player: false, cpu: false },
    swapKind: { player: 'none', cpu: 'none' },
    actualSwapped: { player: null, cpu: null },
    publicSwapEvents: [],
  };
}

function createBettingState(round: number, stage: BetStage): BettingState {
  const firstActor = getFirstActor(round, stage);
  return {
    stage,
    firstActor,
    currentTurn: firstActor,
    stageRaises: 0,
    facingRaise: false,
    raiseBy: null,
    checkedBy: [],
    stageComplete: false,
  };
}

function appendLog(
  logs: readonly BattleLogEntry[],
  round: number,
  text: string,
  kind: BattleLogEntry['kind'],
): BattleLogEntry[] {
  const nextId = logs.length === 0 ? 1 : logs[logs.length - 1].id + 1;
  return [...logs, { id: nextId, round, text, kind }];
}

function drawOnePublicCard(round: RoundState): {
  drawn: Card;
  publicCards: Card[];
  drawPile: Card[];
} {
  if (round.drawPile.length === 0) {
    throw new Error(`Draw pile exhausted in round ${round.round}`);
  }
  const [drawn, ...rest] = round.drawPile;
  return {
    drawn,
    publicCards: [...round.publicCards, drawn],
    drawPile: rest,
  };
}

function buildRoundState(params: {
  matchSeed: string;
  round: number;
  scores: Record<Seat, number>;
  config: GameConfig;
  usedCards: readonly UsedCardRecord[];
  carriedOverReserve: Record<Seat, readonly Card[]>;
}): {
  roundState: RoundState;
  initialLogs: Array<{ text: string; kind: BattleLogEntry['kind'] }>;
} {
  const { matchSeed, round, scores, config, usedCards, carriedOverReserve } = params;
  const rng = createRng(matchSeed).fork(`round-${round}`);
  const deal = dealRoundWithCarryover({
    rng,
    usedCards: usedCards.map((u) => u.card),
    playerCarry: carriedOverReserve.player,
    cpuCarry: carriedOverReserve.cpu,
    initialPublicCount: config.initialPublicCount,
  });

  const isSuddenDeath = round >= 4;
  let mode: RoundMode | null = null;
  let modeChooser: Seat | null = null;
  let target: number | null = null;
  let phase: RoundState['phase'] = 'set_cards';
  const initialLogs: Array<{ text: string; kind: BattleLogEntry['kind'] }> = [];
  const rLabel = roundLabelJa(round, isSuddenDeath);

  if (round === 1) {
    mode = 'high_sum';
    initialLogs.push({
      text: `${rLabel}開始：${modeLabelJa(mode)}（30枚デッキ・初期公開${deal.publicCards.length}枚）。控え2枚は次Rへ持ち越し、使用した3枚は試合中除外されます。`,
      kind: 'system',
    });
  } else if (round === 2) {
    mode = 'target';
    target = calculateTargetValue(deal.publicCards);
    initialLogs.push({
      text: `${rLabel}開始：${modeLabelJa(mode)}（設定値 ${target} 固定）。控え2枚を持ち越し、3枚補充しました（使用済み${usedCards.length}枚除外）。`,
      kind: 'system',
    });
  } else if (round === 3) {
    phase = 'mode_select';
    if (scores.player < scores.cpu) {
      modeChooser = 'player';
    } else if (scores.cpu < scores.player) {
      modeChooser = 'cpu';
    } else {
      modeChooser = rng.fork('r3-chooser').nextInt(2) === 0 ? 'player' : 'cpu';
    }
    initialLogs.push({
      text: `${rLabel}開始：${seatLabelJa(modeChooser)}が勝利条件を選択します（使用済み${usedCards.length}枚除外・最低勝負pt 2）。`,
      kind: 'system',
    });
  } else {
    mode = 'target';
    target = calculateTargetValue(deal.publicCards);
    initialLogs.push({
      text: `${rLabel}突入：使用済み札をリセットし控え2枚を持ち越して再配札！${modeLabelJa(mode)}（設定値 ${target}・最低勝負pt 2）。`,
      kind: 'system',
    });
  }

  const makeSeatData = (
    hand: readonly Card[],
    carried: readonly Card[],
  ): PlayerRoundData => ({
    carriedOver: carried,
    dealtHand: hand,
    slots: null,
    reserve: [],
  });

  const roundState: RoundState = {
    round,
    isSuddenDeath,
    mode,
    modeChooser,
    target,
    initialPublicCount: deal.publicCards.length,
    phase,
    publicCards: deal.publicCards,
    lastAddedPublicCardId: null,
    drawPile: deal.drawPile,
    revealedSlots: [false, false, false],
    revealedCount: 0,
    totalRaises: 0,
    seats: {
      player: makeSeatData(deal.playerHand, carriedOverReserve.player),
      cpu: makeSeatData(deal.cpuHand, carriedOverReserve.cpu),
    },
    betting: null,
    actionHistory: [],
    swap: createInitialSwapState(),
    result: null,
  };

  return { roundState, initialLogs };
}

export function createMatch(configOverrides?: Partial<GameConfig>): MatchState {
  const merged: GameConfig = {
    ...DEFAULT_GAME_CONFIG,
    ...configOverrides,
  };
  const rng = createRng(merged.seed);
  const resolvedSeed = rng.seed;
  const config: GameConfig = { ...merged, seed: resolvedSeed };
  const scores: Record<Seat, number> = { player: 0, cpu: 0 };
  const emptyCarry: Record<Seat, readonly Card[]> = { player: [], cpu: [] };

  const { roundState, initialLogs } = buildRoundState({
    matchSeed: resolvedSeed,
    round: 1,
    scores,
    config,
    usedCards: [],
    carriedOverReserve: emptyCarry,
  });

  let logs: BattleLogEntry[] = [];
  for (const item of initialLogs) {
    logs = appendLog(logs, 1, item.text, item.kind);
  }

  return {
    matchId: `match-${resolvedSeed}`,
    seed: resolvedSeed,
    config,
    scores,
    usedCards: [],
    carriedOverReserve: emptyCarry,
    currentRound: roundState,
    completedRounds: [],
    logs,
    winner: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
}

/**
 * R3のモード選択を確定する（設定値は初期公開札のみで計算・固定）
 */
export function chooseRoundMode(
  state: MatchState,
  seat: Seat,
  mode: RoundMode,
): MatchState {
  const round = state.currentRound;
  if (round.phase !== 'mode_select') {
    throw new Error(`Cannot choose mode in phase ${round.phase}`);
  }
  if (round.modeChooser !== seat) {
    throw new Error(`Seat ${seat} is not allowed to choose mode`);
  }
  const allowed = getAvailableModesForR3(state.config);
  if (!allowed.includes(mode)) {
    throw new Error(`Mode ${mode} is not enabled in config`);
  }

  const target =
    mode === 'target' ? calculateTargetValue(round.publicCards) : null;
  const targetSuffix = target !== null ? `（設定値 ${target} 固定）` : '';

  const logs = appendLog(
    state.logs,
    round.round,
    `${seatLabelJa(seat)}が「${modeLabelJa(mode)}」${targetSuffix}を選択しました。`,
    'system',
  );

  return {
    ...state,
    currentRound: {
      ...round,
      mode,
      target,
      phase: 'set_cards',
    },
    logs,
  };
}

/**
 * 手札5枚から3枚を左・中・右にセットする
 * slotCardIds = [leftId (3番目公開), centerId (2番目公開), rightId (1番目公開)]
 */
export function setSeatCards(
  state: MatchState,
  seat: Seat,
  slotCardIds: readonly [string, string, string],
): MatchState {
  const round = state.currentRound;
  if (round.phase !== 'set_cards') {
    throw new Error(`Cannot set cards in phase ${round.phase}`);
  }
  if (round.seats[seat].slots !== null) {
    throw new Error(`Seat ${seat} has already set cards`);
  }
  const uniqueIds = new Set(slotCardIds);
  if (uniqueIds.size !== 3) {
    throw new Error('Must choose 3 distinct cards');
  }

  const dealt = round.seats[seat].dealtHand;
  const byId = new Map(dealt.map((c) => [c.id, c]));
  const chosen: Card[] = [];
  for (const id of slotCardIds) {
    const card = byId.get(id);
    if (!card) {
      throw new Error(`Card ${id} is not in ${seat}'s hand`);
    }
    chosen.push(card);
  }
  const reserve = dealt.filter((c) => !uniqueIds.has(c.id));

  const nextSeats: Record<Seat, PlayerRoundData> = {
    ...round.seats,
    [seat]: {
      ...round.seats[seat],
      slots: [chosen[0], chosen[1], chosen[2]] as const,
      reserve,
    },
  };

  let nextRound: RoundState = {
    ...round,
    seats: nextSeats,
  };
  let logs = state.logs;

  // 両者セット完了したら1枚目（右）を同時公開＋共通山札から1枚を公開札へ追加
  if (nextSeats.player.slots !== null && nextSeats.cpu.slots !== null) {
    const pRight = nextSeats.player.slots[2];
    const cRight = nextSeats.cpu.slots[2];
    const { drawn, publicCards, drawPile } = drawOnePublicCard(nextRound);
    const betting = createBettingState(round.round, 'bet_1');
    const pot = computePot(round.round, 1, 0, state.config);

    nextRound = {
      ...nextRound,
      phase: 'bet_1',
      publicCards,
      lastAddedPublicCardId: drawn.id,
      drawPile,
      revealedSlots: [false, false, true],
      revealedCount: 1,
      betting,
    };

    logs = appendLog(
      logs,
      round.round,
      `1枚目（右）公開：あなた ${formatCardJa(pRight)} ／ CPU ${formatCardJa(cRight)} ｜ 新公開札 ${formatCardJa(drawn)}（計${publicCards.length}枚・勝負pt ${pot}）`,
      'reveal',
    );
  }

  return {
    ...state,
    currentRound: nextRound,
    logs,
  };
}

/**
 * 現在の手番プレイヤーが選べるベットアクション一覧を返す
 */
export function getAvailableBetActions(
  state: MatchState,
  seat: Seat,
): BetActionType[] {
  const round = state.currentRound;
  const betting = round.betting;
  if (
    !betting ||
    betting.stageComplete ||
    betting.currentTurn !== seat ||
    (round.phase !== 'bet_1' && round.phase !== 'bet_2' && round.phase !== 'bet_3')
  ) {
    return [];
  }

  const canRaise = betting.stageRaises < state.config.maxRaisesPerStage;

  if (betting.facingRaise) {
    const actions: BetActionType[] = ['call'];
    if (canRaise) actions.push('raise');
    actions.push('fold');
    return actions;
  }

  const actions: BetActionType[] = ['check'];
  if (canRaise) actions.push('raise');
  return actions;
}

function finalizeRound(
  state: MatchState,
  round: RoundState,
  result: RoundResult,
  logs: BattleLogEntry[],
): MatchState {
  const nextScores: Record<Seat, number> = {
    player: roundPoints(state.scores.player + result.playerPoints),
    cpu: roundPoints(state.scores.cpu + result.cpuPoints),
  };

  // 使用済み札の記録（両者の最終セット3枚＝計6枚。途中フォールドの未公開札も非公開フラグ付きで除外）
  const newUsed: UsedCardRecord[] = [...state.usedCards];
  for (const seat of ['player', 'cpu'] as const) {
    const slots = round.seats[seat].slots;
    if (slots) {
      for (let i = 0; i < 3; i++) {
        const knownPublicLeft = i === 0 && round.swap.swapKind[seat] === 'public';
        newUsed.push({
          card: slots[i],
          round: round.round,
          owner: seat,
          wasRevealed: round.revealedSlots[i] || knownPublicLeft,
        });
      }
    }
  }

  // 控え2枚ずつを次ラウンドへ持ち越し
  const nextCarried: Record<Seat, readonly Card[]> = {
    player: [...round.seats.player.reserve],
    cpu: [...round.seats.cpu.reserve],
  };

  const completedRounds = [...state.completedRounds, result];
  const isMatchOver =
    round.round >= 3 && nextScores.player !== nextScores.cpu;
  const matchWinner: Seat | null = isMatchOver
    ? nextScores.player > nextScores.cpu
      ? 'player'
      : 'cpu'
    : null;

  let nextLogs = appendLog(logs, round.round, result.summaryJa, 'result');
  if (isMatchOver && matchWinner) {
    nextLogs = appendLog(
      nextLogs,
      round.round,
      `試合終了！ ${seatLabelJa(matchWinner)}の勝利（あなた ${nextScores.player}pt － CPU ${nextScores.cpu}pt）`,
      'system',
    );
  } else if (round.round >= 3 && nextScores.player === nextScores.cpu) {
    nextLogs = appendLog(
      nextLogs,
      round.round,
      `合計 ${nextScores.player}pt で同点！サドンデス（使用済み札リセット・控え2枚持ち越し・設定値勝負）へ突入します。`,
      'system',
    );
  }

  return {
    ...state,
    scores: nextScores,
    usedCards: newUsed,
    carriedOverReserve: nextCarried,
    currentRound: {
      ...round,
      phase: isMatchOver ? 'match_end' : 'round_end',
      betting: null,
      result,
    },
    completedRounds,
    logs: nextLogs,
    winner: matchWinner,
    finishedAt: isMatchOver ? new Date().toISOString() : null,
  };
}

function resolveShowdown(
  state: MatchState,
  roundBeforeReveal: RoundState,
  logsBeforeReveal: BattleLogEntry[],
): MatchState {
  const pSlots = roundBeforeReveal.seats.player.slots;
  const cSlots = roundBeforeReveal.seats.cpu.slots;
  const mode = roundBeforeReveal.mode;
  if (!pSlots || !cSlots || !mode) {
    throw new Error('Cannot resolve showdown without slots and mode');
  }

  // 3枚目公開と同時に共通山札から1枚を公開札へ追加（7→8枚目）
  const { drawn, publicCards, drawPile } = drawOnePublicCard(roundBeforeReveal);
  const revealedRound: RoundState = {
    ...roundBeforeReveal,
    publicCards,
    lastAddedPublicCardId: drawn.id,
    drawPile,
    revealedSlots: [true, true, true],
    revealedCount: 3,
  };

  const pLeft = pSlots[0];
  const cLeft = cSlots[0];
  const basePot = computePot(
    revealedRound.round,
    3,
    revealedRound.totalRaises,
    state.config,
  );

  const colorStrength = calculateColorStrength(publicCards);
  const strongestJa =
    colorStrength.strongestColors.length > 0
      ? colorStrength.strongestColors.map((c) => COLOR_LABELS_JA[c]).join('・')
      : 'なし';

  const logs = appendLog(
    logsBeforeReveal,
    revealedRound.round,
    `3枚目（左）公開：あなた ${formatCardJa(pLeft)} ／ CPU ${formatCardJa(cLeft)} ｜ 新公開札 ${formatCardJa(drawn)}（計${publicCards.length}枚・最強色：${strongestJa}）`,
    'reveal',
  );

  const playerHand = evaluateHand(pSlots);
  const cpuHand = evaluateHand(cSlots);
  const playerColorSum = calculateHandColorStrengthSum(pSlots, colorStrength);
  const cpuColorSum = calculateHandColorStrengthSum(cSlots, colorStrength);

  const comparison = compareShowdownHands(
    playerHand,
    cpuHand,
    mode,
    revealedRound.target,
    playerColorSum,
    cpuColorSum,
  );

  const swapDeclared: Record<Seat, boolean> = {
    player: revealedRound.swap.declarations.player === true,
    cpu: revealedRound.swap.declarations.cpu === true,
  };

  const payout = calculateShowdownPayout({
    winner: comparison.winner,
    basePot,
    playerCards: pSlots,
    cpuCards: cSlots,
    playerHand,
    cpuHand,
    colorStrength,
    swapDeclared,
    swapPenalty: state.config.swapPenalty,
    tiePayoutMode: state.config.tiePayoutMode,
  });

  let summaryJa: string;
  if (comparison.winner === 'tie') {
    const tiePts =
      payout.playerPoints > 0
        ? `両者 +${payout.playerPoints}pt`
        : '両者 0pt';
    summaryJa = `ショーダウン引き分け：${comparison.reasonJa}（${tiePts}）`;
  } else {
    const winPts =
      comparison.winner === 'player' ? payout.playerPoints : payout.cpuPoints;
    const winHand = comparison.winner === 'player' ? playerHand : cpuHand;
    const parts: string[] = [];
    parts.push(
      winHand.multiplier > 1
        ? `${basePot}pt×${winHand.multiplier}(${winHand.labelJa})`
        : `${basePot}pt`,
    );
    if (payout.colorBonusPoints > 0) {
      parts.push(`+${payout.colorBonusPoints}pt(最強色:${strongestJa})`);
    }
    if (payout.swapPenaltyPoints > 0) {
      parts.push(`+${payout.swapPenaltyPoints}pt(すり替えコスト)`);
    }
    summaryJa = `${seatLabelJa(comparison.winner)}の勝利！ +${winPts}pt（${comparison.reasonJa}｜内訳: ${parts.join(' ')}）`;
  }

  const result: RoundResult = {
    round: revealedRound.round,
    isSuddenDeath: revealedRound.isSuddenDeath,
    mode,
    target: revealedRound.target,
    initialPublicCount: revealedRound.initialPublicCount,
    finalPublicCount: publicCards.length,
    winner: comparison.winner,
    endedByFold: false,
    foldedBy: null,
    basePot,
    roleMultiplier: payout.roleMultiplier,
    colorBonusPoints: payout.colorBonusPoints,
    colorBonusAwardedTo: payout.colorBonusAwardedTo,
    strongestColorsAtShowdown: colorStrength.strongestColors,
    swapPenaltyPoints: payout.swapPenaltyPoints,
    swapPenaltyAppliedTo: payout.swapPenaltyAppliedTo,
    playerPoints: payout.playerPoints,
    cpuPoints: payout.cpuPoints,
    playerHand,
    cpuHand,
    playerColorStrengthSum: playerColorSum,
    cpuColorStrengthSum: cpuColorSum,
    totalRaises: revealedRound.totalRaises,
    swapReached: revealedRound.swap.reached,
    swapDeclared,
    swapKind: { ...revealedRound.swap.swapKind },
    actualSwapped: { ...revealedRound.swap.actualSwapped },
    publicSwapEvents: [...revealedRound.swap.publicSwapEvents],
    postSwapFoldBy: null,
    summaryJa,
  };

  return finalizeRound(state, revealedRound, result, logs);
}

/**
 * ベットアクションを適用する
 */
export function applyBetAction(
  state: MatchState,
  seat: Seat,
  action: BetActionType,
): MatchState {
  const allowed = getAvailableBetActions(state, seat);
  if (!allowed.includes(action)) {
    throw new Error(
      `Action "${action}" not allowed for ${seat} (allowed: ${allowed.join(', ')})`,
    );
  }

  const round = state.currentRound;
  const betting = round.betting!;
  const opp = otherSeat(seat);

  let totalRaises = round.totalRaises;
  let stageRaises = betting.stageRaises;
  let facingRaise = betting.facingRaise;
  let raiseBy = betting.raiseBy;
  let checkedBy = [...betting.checkedBy];
  let stageComplete = false;
  const currentTurn = opp;

  if (action === 'check') {
    checkedBy.push(seat);
    if (checkedBy.length >= 2) {
      stageComplete = true;
    }
  } else if (action === 'raise') {
    totalRaises += 1;
    stageRaises += 1;
    facingRaise = true;
    raiseBy = seat;
    checkedBy = [];
  } else if (action === 'call') {
    facingRaise = false;
    stageComplete = true;
  }

  const potAfter = computePot(
    round.round,
    round.revealedCount,
    totalRaises,
    state.config,
  );

  const actionLabelJa: Record<BetActionType, string> = {
    check: 'チェック',
    raise: `レイズ（勝負pt ${potAfter}）`,
    call: `コール（勝負pt ${potAfter}）`,
    fold: 'フォールド',
  };

  const record: BetActionRecord = {
    stage: betting.stage,
    actor: seat,
    action,
    potAfter,
  };

  let logs = appendLog(
    state.logs,
    round.round,
    `${seatLabelJa(seat)}：${actionLabelJa[action]}`,
    'bet',
  );

  const updatedRound: RoundState = {
    ...round,
    totalRaises,
    actionHistory: [...round.actionHistory, record],
    betting: {
      ...betting,
      stageRaises,
      facingRaise,
      raiseBy,
      checkedBy,
      stageComplete,
      currentTurn,
    },
  };

  // フォールド決着（最強色ボーナスなし・役倍率なし）
  if (action === 'fold') {
    const swapDeclared: Record<Seat, boolean> = {
      player: round.swap.declarations.player === true,
      cpu: round.swap.declarations.cpu === true,
    };
    const payout = calculateFoldPayout({
      foldedBy: seat,
      basePot: potAfter,
      swapDeclared,
      swapPenalty: state.config.swapPenalty,
    });
    const winner = opp;
    const winPts = winner === 'player' ? payout.playerPoints : payout.cpuPoints;
    const penaltyNote =
      payout.swapPenaltyPoints > 0
        ? `＋${payout.swapPenaltyPoints}pt(すり替えコスト)`
        : '';

    const result: RoundResult = {
      round: round.round,
      isSuddenDeath: round.isSuddenDeath,
      mode: round.mode!,
      target: round.target,
      initialPublicCount: round.initialPublicCount,
      finalPublicCount: round.publicCards.length,
      winner,
      endedByFold: true,
      foldedBy: seat,
      basePot: potAfter,
      roleMultiplier: 1,
      colorBonusPoints: 0,
      colorBonusAwardedTo: null,
      strongestColorsAtShowdown: [],
      swapPenaltyPoints: payout.swapPenaltyPoints,
      swapPenaltyAppliedTo: payout.swapPenaltyAppliedTo,
      playerPoints: payout.playerPoints,
      cpuPoints: payout.cpuPoints,
      playerHand: null,
      cpuHand: null,
      playerColorStrengthSum: null,
      cpuColorStrengthSum: null,
      totalRaises,
      swapReached: round.swap.reached,
      swapDeclared,
      swapKind: { ...round.swap.swapKind },
      actualSwapped: { ...round.swap.actualSwapped },
      publicSwapEvents: [...round.swap.publicSwapEvents],
      postSwapFoldBy: betting.stage === 'bet_3' ? seat : null,
      summaryJa: `${seatLabelJa(seat)}がフォールド。${seatLabelJa(winner)}が +${winPts}pt 獲得（${potAfter}pt${penaltyNote}・倍率/色ボーナスなし）`,
    };

    return finalizeRound(state, updatedRound, result, logs);
  }

  // ベット段階継続中
  if (!stageComplete) {
    return {
      ...state,
      currentRound: updatedRound,
      logs,
    };
  }

  // ベット段階完了 → 次のフェーズへ遷移
  if (betting.stage === 'bet_1') {
    const pCenter = round.seats.player.slots![1];
    const cCenter = round.seats.cpu.slots![1];
    const { drawn, publicCards, drawPile } = drawOnePublicCard(updatedRound);
    const nextBetting = createBettingState(round.round, 'bet_2');
    const nextPot = computePot(round.round, 2, totalRaises, state.config);
    logs = appendLog(
      logs,
      round.round,
      `2枚目（中）公開：あなた ${formatCardJa(pCenter)} ／ CPU ${formatCardJa(cCenter)} ｜ 新公開札 ${formatCardJa(drawn)}（計${publicCards.length}枚・勝負pt ${nextPot}）`,
      'reveal',
    );
    return {
      ...state,
      currentRound: {
        ...updatedRound,
        phase: 'bet_2',
        publicCards,
        lastAddedPublicCardId: drawn.id,
        drawPile,
        revealedSlots: [false, true, true],
        revealedCount: 2,
        betting: nextBetting,
      },
      logs,
    };
  }

  if (betting.stage === 'bet_2') {
    logs = appendLog(
      logs,
      round.round,
      'すり替えタイム：左の伏せ札をすり替える宣言をするか同時に選択します（控え2枚・フリ・共通公開札との交換が可能）。',
      'swap',
    );
    return {
      ...state,
      currentRound: {
        ...updatedRound,
        phase: 'swap_declare',
        betting: null,
        swap: {
          ...updatedRound.swap,
          reached: true,
        },
      },
      logs,
    };
  }

  // bet_3 完了 → 3枚目公開＋新公開札1枚追加・ショーダウン
  return resolveShowdown(state, updatedRound, logs);
}

/**
 * すり替え宣言を提出する（両者確定後に同時公開。両者宣言時はラウンド先手→後手の順で実行）
 */
export function submitSwapDeclaration(
  state: MatchState,
  seat: Seat,
  declareSwap: boolean,
): MatchState {
  const round = state.currentRound;
  if (round.phase !== 'swap_declare') {
    throw new Error(`Cannot declare swap in phase ${round.phase}`);
  }
  if (round.swap.declarations[seat] !== null) {
    throw new Error(`Seat ${seat} already submitted swap declaration`);
  }

  const nextDeclarations: Record<Seat, boolean | null> = {
    ...round.swap.declarations,
    [seat]: declareSwap,
  };

  if (nextDeclarations.player === null || nextDeclarations.cpu === null) {
    return {
      ...state,
      currentRound: {
        ...round,
        swap: {
          ...round.swap,
          declarations: nextDeclarations,
        },
      },
    };
  }

  const pDec = nextDeclarations.player;
  const cDec = nextDeclarations.cpu;
  const pText = pDec ? '宣言する' : '宣言しない';
  const cText = cDec ? '宣言する' : '宣言しない';

  let logs = appendLog(
    state.logs,
    round.round,
    `すり替え宣言 同時公開：あなた「${pText}」 ／ CPU「${cText}」`,
    'swap',
  );

  if (!pDec && !cDec) {
    const nextBetting = createBettingState(round.round, 'bet_3');
    logs = appendLog(
      logs,
      round.round,
      `最終ベット開始（先手：${seatLabelJa(nextBetting.firstActor)}）`,
      'bet',
    );
    return {
      ...state,
      currentRound: {
        ...round,
        phase: 'bet_3',
        betting: nextBetting,
        swap: {
          ...round.swap,
          declarations: nextDeclarations,
          declarationsRevealed: true,
          executeOrder: [],
          currentExecutor: null,
          executed: { player: true, cpu: true },
          swapKind: { player: 'none', cpu: 'none' },
          actualSwapped: { player: null, cpu: null },
        },
      },
      logs,
    };
  }

  // 両者宣言時はラウンド先手(bet_1の先手) → 後手の順で実行し、公開札交換の競合・重複を防ぐ
  const roundFirst = getFirstActor(round.round, 'bet_1');
  const roundSecond = otherSeat(roundFirst);
  const executeOrder: Seat[] = [roundFirst, roundSecond].filter(
    (s) => nextDeclarations[s] === true,
  );

  return {
    ...state,
    currentRound: {
      ...round,
      phase: 'swap_execute',
      swap: {
        ...round.swap,
        declarations: nextDeclarations,
        declarationsRevealed: true,
        executeOrder,
        currentExecutor: executeOrder[0],
        executed: {
          player: !pDec,
          cpu: !cDec,
        },
        swapKind: {
          player: 'none',
          cpu: 'none',
        },
        actualSwapped: {
          player: null,
          cpu: null,
        },
      },
    },
    logs,
  };
}

/**
 * すり替え宣言者が次のいずれかから1枚を選んで左の伏せ札にする：
 * 1. 元の左札（フリ / fake：非公開）
 * 2. 自分の控え2枚のうち1枚（控え交換 / reserve：非公開、控えは2枚維持）
 * 3. 共通公開札のうち1枚（公開札交換 / public：旧左札が公開札に置かれ、双方に交換の事実とカードが公開される）
 */
export function executeSwapChoice(
  state: MatchState,
  seat: Seat,
  chosenCardId: string,
): MatchState {
  const round = state.currentRound;
  if (round.phase !== 'swap_execute') {
    throw new Error(`Cannot execute swap in phase ${round.phase}`);
  }
  if (round.swap.declarations[seat] !== true) {
    throw new Error(`Seat ${seat} did not declare swap`);
  }
  if (round.swap.executed[seat]) {
    throw new Error(`Seat ${seat} already executed swap`);
  }
  if (round.swap.currentExecutor !== seat) {
    throw new Error(
      `It is ${round.swap.currentExecutor}'s turn to execute swap, not ${seat}`,
    );
  }

  const seatData = round.seats[seat];
  if (!seatData.slots) {
    throw new Error(`Seat ${seat} has no slots`);
  }

  const oldLeft = seatData.slots[0];
  let newLeft: Card;
  let newReserve: Card[] = [...seatData.reserve];
  let newPublicCards: Card[] = [...round.publicCards];
  let lastAddedPublicCardId = round.lastAddedPublicCardId;
  let kind: SwapKind;
  let didActuallySwap: boolean;
  const nextPublicSwapEvents: PublicSwapEvent[] = [...round.swap.publicSwapEvents];
  let logs = state.logs;

  if (chosenCardId === oldLeft.id) {
    // 1. フリ（元の左札を維持）
    newLeft = oldLeft;
    kind = 'fake';
    didActuallySwap = false;
  } else if (seatData.reserve.some((c) => c.id === chosenCardId)) {
    // 2. 控えとの秘密交換
    const chosen = seatData.reserve.find((c) => c.id === chosenCardId)!;
    newLeft = chosen;
    newReserve = seatData.reserve.map((c) => (c.id === chosenCardId ? oldLeft : c));
    kind = 'reserve';
    didActuallySwap = true;
  } else {
    // 3. 共通公開札との公開交換
    const pubIdx = round.publicCards.findIndex((c) => c.id === chosenCardId);
    if (pubIdx === -1) {
      throw new Error(`Card ${chosenCardId} is not a valid swap candidate`);
    }
    const taken = round.publicCards[pubIdx];
    newLeft = taken;
    newPublicCards[pubIdx] = oldLeft;
    lastAddedPublicCardId = oldLeft.id;
    kind = 'public';
    didActuallySwap = true;
    nextPublicSwapEvents.push({
      actor: seat,
      takenCard: taken,
      placedCard: oldLeft,
    });
    const nextStrength = calculateColorStrength(newPublicCards);
    const strongestJa =
      nextStrength.strongestColors.length > 0
        ? nextStrength.strongestColors.map((c) => COLOR_LABELS_JA[c]).join('・')
        : 'なし';
    logs = appendLog(
      logs,
      round.round,
      `${seatLabelJa(seat)}が公開札とすり替え：${formatCardJa(taken)} を取り、${formatCardJa(oldLeft)} を公開札へ配置（最強色：${strongestJa}）`,
      'swap',
    );
  }

  const nextSeats: Record<Seat, PlayerRoundData> = {
    ...round.seats,
    [seat]: {
      ...seatData,
      slots: [newLeft, seatData.slots[1], seatData.slots[2]] as const,
      reserve: newReserve,
    },
  };

  const nextExecuted: Record<Seat, boolean> = {
    ...round.swap.executed,
    [seat]: true,
  };
  const nextSwapKind: Record<Seat, SwapKind> = {
    ...round.swap.swapKind,
    [seat]: kind,
  };
  const nextActualSwapped: Record<Seat, boolean | null> = {
    ...round.swap.actualSwapped,
    [seat]: didActuallySwap,
  };

  const nextExecutor =
    round.swap.executeOrder.find((s) => !nextExecuted[s]) ?? null;
  const allDone = nextExecutor === null;

  let nextPhase: RoundState['phase'] = 'swap_execute';
  let nextBetting: BettingState | null = null;

  if (allDone) {
    nextPhase = 'bet_3';
    nextBetting = createBettingState(round.round, 'bet_3');
    logs = appendLog(
      logs,
      round.round,
      `すり替えフェーズ完了。最終ベット開始（先手：${seatLabelJa(nextBetting.firstActor)}）`,
      'swap',
    );
  }

  return {
    ...state,
    currentRound: {
      ...round,
      phase: nextPhase,
      publicCards: newPublicCards,
      lastAddedPublicCardId,
      seats: nextSeats,
      betting: nextBetting,
      swap: {
        ...round.swap,
        currentExecutor: nextExecutor,
        executed: nextExecuted,
        swapKind: nextSwapKind,
        actualSwapped: nextActualSwapped,
        publicSwapEvents: nextPublicSwapEvents,
      },
    },
    logs,
  };
}

/**
 * ラウンド終了後に次ラウンド（R2, R3, またはサドンデス）へ進む。
 * サドンデス（R4以降）は使用済み札を山札へ戻してリセットし、控え2枚ずつは温存する。
 */
export function advanceToNextRound(state: MatchState): MatchState {
  if (state.currentRound.phase !== 'round_end') {
    throw new Error(
      `Cannot advance to next round from phase ${state.currentRound.phase}`,
    );
  }

  const nextRoundNumber = state.currentRound.round + 1;
  const isNextSuddenDeath = nextRoundNumber >= 4;
  const effectiveUsedCards: readonly UsedCardRecord[] = isNextSuddenDeath
    ? []
    : state.usedCards;

  const { roundState, initialLogs } = buildRoundState({
    matchSeed: state.seed,
    round: nextRoundNumber,
    scores: state.scores,
    config: state.config,
    usedCards: effectiveUsedCards,
    carriedOverReserve: state.carriedOverReserve,
  });

  let logs = state.logs;
  for (const item of initialLogs) {
    logs = appendLog(logs, nextRoundNumber, item.text, item.kind);
  }

  return {
    ...state,
    usedCards: effectiveUsedCards,
    currentRound: roundState,
    logs,
  };
}

/**
 * 指定シート（player または cpu）から観測可能な情報だけを抽出した安全なビューを生成する。
 * 相手の未公開札・相手の控え2枚・相手の控え交換/フリの区別・相手の非公開使用済み札は一切含まれない。
 */
export function createSeatObservation(
  state: MatchState,
  seat: Seat,
): SeatObservation {
  const round = state.currentRound;
  const opp = otherSeat(seat);
  const ownData = round.seats[seat];
  const oppData = round.seats[opp];

  const opponentVisibleSlots: [Card | null, Card | null, Card | null] = [
    round.revealedSlots[0] && oppData.slots ? oppData.slots[0] : null,
    round.revealedSlots[1] && oppData.slots ? oppData.slots[1] : null,
    round.revealedSlots[2] && oppData.slots ? oppData.slots[2] : null,
  ];

  const currentPot = computePot(
    round.round,
    round.revealedCount,
    round.totalRaises,
    state.config,
  );

  const colorStrength = calculateColorStrength(round.publicCards);

  const visibleUsedCards: Card[] = [];
  let hiddenUsedCardCount = 0;
  for (const u of state.usedCards) {
    if (u.wasRevealed || u.owner === seat) {
      visibleUsedCards.push(u.card);
    } else {
      hiddenUsedCardCount += 1;
    }
  }

  const sanitizedResult: SanitizedRoundResult | null = round.result
    ? {
        round: round.result.round,
        isSuddenDeath: round.result.isSuddenDeath,
        mode: round.result.mode,
        target: round.result.target,
        winner: round.result.winner,
        endedByFold: round.result.endedByFold,
        foldedBy: round.result.foldedBy,
        basePot: round.result.basePot,
        roleMultiplier: round.result.roleMultiplier,
        colorBonusPoints: round.result.colorBonusPoints,
        colorBonusAwardedTo: round.result.colorBonusAwardedTo,
        strongestColorsAtShowdown: round.result.strongestColorsAtShowdown,
        swapPenaltyPoints: round.result.swapPenaltyPoints,
        swapPenaltyAppliedTo: round.result.swapPenaltyAppliedTo,
        playerPoints: round.result.playerPoints,
        cpuPoints: round.result.cpuPoints,
        playerHand: round.result.endedByFold ? null : round.result.playerHand,
        cpuHand: round.result.endedByFold ? null : round.result.cpuHand,
        playerColorStrengthSum: round.result.endedByFold
          ? null
          : round.result.playerColorStrengthSum,
        cpuColorStrengthSum: round.result.endedByFold
          ? null
          : round.result.cpuColorStrengthSum,
        totalRaises: round.result.totalRaises,
        swapDeclared: { ...round.result.swapDeclared },
        publicSwapEvents: [...round.result.publicSwapEvents],
        summaryJa: round.result.summaryJa,
      }
    : null;

  return {
    seat,
    round: round.round,
    isSuddenDeath: round.isSuddenDeath,
    mode: round.mode,
    modeChooser: round.modeChooser,
    target: round.target,
    initialPublicCount: round.initialPublicCount,
    phase: round.phase,
    scores: { ...state.scores },
    config: { ...state.config },
    publicCards: round.publicCards,
    lastAddedPublicCardId: round.lastAddedPublicCardId,
    drawPileCount: round.drawPile.length,
    colorStrength,
    visibleUsedCards,
    hiddenUsedCardCount,
    ownCarriedOver: ownData.carriedOver,
    ownDealtHand: ownData.dealtHand,
    ownSlots: ownData.slots,
    ownReserve: ownData.reserve,
    opponentVisibleSlots,
    revealedSlots: round.revealedSlots,
    revealedCount: round.revealedCount,
    totalRaises: round.totalRaises,
    currentPot,
    betting: round.betting,
    actionHistory: round.actionHistory,
    swapReached: round.swap.reached,
    ownSwapDeclared: round.swap.declarations[seat],
    opponentSwapDeclared: round.swap.declarationsRevealed
      ? round.swap.declarations[opp]
      : null,
    swapDeclarationsRevealed: round.swap.declarationsRevealed,
    swapExecuteTurn: round.swap.currentExecutor,
    ownSwapExecuted: round.swap.executed[seat],
    opponentSwapExecuted: round.swap.executed[opp],
    publicSwapEvents: round.swap.publicSwapEvents,
    roundResult: sanitizedResult,
  };
}
