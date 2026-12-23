import {
  calculateTargetValue,
  dealRound,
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
  type RoundMode,
  type RoundResult,
  type RoundState,
  type SanitizedRoundResult,
  type Seat,
  type SeatObservation,
  type SwapState,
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
    executed: { player: false, cpu: false },
    actualSwapped: { player: null, cpu: null },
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

function buildRoundState(
  matchSeed: string,
  round: number,
  scores: Record<Seat, number>,
): { roundState: RoundState; initialLogs: Array<{ text: string; kind: BattleLogEntry['kind'] }> } {
  const rng = createRng(matchSeed).fork(`round-${round}`);
  const deal = dealRound(rng);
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
      text: `${rLabel}開始：${modeLabelJa(mode)}。手札5枚から3枚をセットしてください。`,
      kind: 'system',
    });
  } else if (round === 2) {
    mode = 'target';
    target = calculateTargetValue(deal.publicCards);
    initialLogs.push({
      text: `${rLabel}開始：${modeLabelJa(mode)}（設定値 ${target}）。手札から3枚をセットしてください。`,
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
      text: `${rLabel}開始：${seatLabelJa(modeChooser)}が勝利条件を選択します（最低勝負pt 2）。`,
      kind: 'system',
    });
  } else {
    // Sudden Death
    mode = 'target';
    target = calculateTargetValue(deal.publicCards);
    initialLogs.push({
      text: `${rLabel}突入：${modeLabelJa(mode)}（設定値 ${target}・最低勝負pt 2）。決着するまで続行！`,
      kind: 'system',
    });
  }

  const makeSeatData = (hand: readonly Card[]): PlayerRoundData => ({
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
    phase,
    publicCards: deal.publicCards,
    revealedSlots: [false, false, false],
    revealedCount: 0,
    totalRaises: 0,
    seats: {
      player: makeSeatData(deal.playerHand),
      cpu: makeSeatData(deal.cpuHand),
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

  const { roundState, initialLogs } = buildRoundState(resolvedSeed, 1, scores);
  let logs: BattleLogEntry[] = [];
  for (const item of initialLogs) {
    logs = appendLog(logs, 1, item.text, item.kind);
  }

  return {
    matchId: `match-${resolvedSeed}`,
    seed: resolvedSeed,
    config,
    scores,
    currentRound: roundState,
    completedRounds: [],
    logs,
    winner: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
}

/**
 * R3のモード選択を確定する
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
  const targetSuffix = target !== null ? `（設定値 ${target}）` : '';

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

  // 両者セット完了したら1枚目（右）を同時公開して bet_1 へ
  if (nextSeats.player.slots !== null && nextSeats.cpu.slots !== null) {
    const pRight = nextSeats.player.slots[2];
    const cRight = nextSeats.cpu.slots[2];
    const betting = createBettingState(round.round, 'bet_1');
    const pot = computePot(round.round, 1, 0, state.config);

    nextRound = {
      ...nextRound,
      phase: 'bet_1',
      revealedSlots: [false, false, true],
      revealedCount: 1,
      betting,
    };

    logs = appendLog(
      logs,
      round.round,
      `1枚目（右）同時公開：あなた ${formatCardJa(pRight)} ／ CPU ${formatCardJa(cRight)}（勝負pt ${pot}・先手：${seatLabelJa(betting.firstActor)}）`,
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
      `合計 ${nextScores.player}pt で同点！サドンデス（設定値勝負）へ突入します。`,
      'system',
    );
  }

  return {
    ...state,
    scores: nextScores,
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

  const revealedRound: RoundState = {
    ...roundBeforeReveal,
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

  let logs = appendLog(
    logsBeforeReveal,
    revealedRound.round,
    `3枚目（左）同時公開：あなた ${formatCardJa(pLeft)} ／ CPU ${formatCardJa(cLeft)}（最終勝負pt ${basePot}）`,
    'reveal',
  );

  const playerHand = evaluateHand(pSlots);
  const cpuHand = evaluateHand(cSlots);
  const comparison = compareShowdownHands(
    playerHand,
    cpuHand,
    mode,
    revealedRound.target,
  );

  const swapDeclared: Record<Seat, boolean> = {
    player: revealedRound.swap.declarations.player === true,
    cpu: revealedRound.swap.declarations.cpu === true,
  };

  const payout = calculateShowdownPayout({
    winner: comparison.winner,
    basePot,
    playerHand,
    cpuHand,
    swapDeclared,
    swapPenalty: state.config.swapPenalty,
    tiePayoutMode: state.config.tiePayoutMode,
  });

  const penaltyNote =
    payout.swapPenaltyAppliedTo !== null
      ? `（すり替え失敗ペナルティ+${state.config.swapPenalty}pt）`
      : '';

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
    const multNote =
      winHand.multiplier > 1
        ? `・${winHand.labelJa}×${winHand.multiplier}`
        : '';
    summaryJa = `${seatLabelJa(comparison.winner)}の勝利！ +${winPts}pt（${comparison.reasonJa}${multNote}${penaltyNote}）`;
  }

  const result: RoundResult = {
    round: revealedRound.round,
    isSuddenDeath: revealedRound.isSuddenDeath,
    mode,
    target: revealedRound.target,
    winner: comparison.winner,
    endedByFold: false,
    foldedBy: null,
    basePot,
    playerPoints: payout.playerPoints,
    cpuPoints: payout.cpuPoints,
    playerHand,
    cpuHand,
    totalRaises: revealedRound.totalRaises,
    swapReached: revealedRound.swap.reached,
    swapDeclared,
    actualSwapped: { ...revealedRound.swap.actualSwapped },
    postSwapFoldBy: null,
    swapPenaltyAppliedTo: payout.swapPenaltyAppliedTo,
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
  let currentTurn = opp;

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

  // フォールド決着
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
      payout.swapPenaltyAppliedTo !== null
        ? `（すり替え宣言ペナルティ+${state.config.swapPenalty}pt）`
        : '';

    const result: RoundResult = {
      round: round.round,
      isSuddenDeath: round.isSuddenDeath,
      mode: round.mode!,
      target: round.target,
      winner,
      endedByFold: true,
      foldedBy: seat,
      basePot: potAfter,
      playerPoints: payout.playerPoints,
      cpuPoints: payout.cpuPoints,
      playerHand: null,
      cpuHand: null,
      totalRaises,
      swapReached: round.swap.reached,
      swapDeclared,
      actualSwapped: { ...round.swap.actualSwapped },
      postSwapFoldBy: betting.stage === 'bet_3' ? seat : null,
      swapPenaltyAppliedTo: payout.swapPenaltyAppliedTo,
      summaryJa: `${seatLabelJa(seat)}がフォールド。${seatLabelJa(winner)}が +${winPts}pt 獲得（倍率なし${penaltyNote}）`,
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
    const nextBetting = createBettingState(round.round, 'bet_2');
    const nextPot = computePot(round.round, 2, totalRaises, state.config);
    logs = appendLog(
      logs,
      round.round,
      `2枚目（中）同時公開：あなた ${formatCardJa(pCenter)} ／ CPU ${formatCardJa(cCenter)}（勝負pt ${nextPot}・先手：${seatLabelJa(nextBetting.firstActor)}）`,
      'reveal',
    );
    return {
      ...state,
      currentRound: {
        ...updatedRound,
        phase: 'bet_2',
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
      'すり替えタイム：左の伏せ札をすり替える宣言をするか同時に選択します。',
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

  // bet_3 完了 → 3枚目公開・ショーダウン
  return resolveShowdown(state, updatedRound, logs);
}

/**
 * すり替え宣言を提出する（両者確定後に同時公開）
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

  // 片方のみ提出済みなら公開せず待機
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

  // 両者確定 → 同時公開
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

  // 両者とも宣言しなかった場合は即座に最終ベットへ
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
          executed: { player: true, cpu: true },
          actualSwapped: { player: null, cpu: null },
        },
      },
      logs,
    };
  }

  return {
    ...state,
    currentRound: {
      ...round,
      phase: 'swap_execute',
      swap: {
        ...round.swap,
        declarations: nextDeclarations,
        declarationsRevealed: true,
        executed: {
          player: !pDec,
          cpu: !cDec,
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
 * すり替え宣言者が [左の伏せ札, 控え1, 控え2] の3枚から1枚を秘密裏に選んで伏せ直す
 * 元の左札を選んだ場合は「フリ（actualSwapped = false）」となる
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

  const seatData = round.seats[seat];
  if (!seatData.slots) {
    throw new Error(`Seat ${seat} has no slots`);
  }

  const oldLeft = seatData.slots[0];
  const candidates: Card[] = [oldLeft, ...seatData.reserve];
  const chosen = candidates.find((c) => c.id === chosenCardId);
  if (!chosen) {
    throw new Error(`Card ${chosenCardId} is not a valid swap candidate`);
  }

  const newReserve = candidates.filter((c) => c.id !== chosenCardId);
  const didActuallySwap = chosen.id !== oldLeft.id;

  const nextSeats: Record<Seat, PlayerRoundData> = {
    ...round.seats,
    [seat]: {
      ...seatData,
      slots: [chosen, seatData.slots[1], seatData.slots[2]] as const,
      reserve: newReserve,
    },
  };

  const nextExecuted: Record<Seat, boolean> = {
    ...round.swap.executed,
    [seat]: true,
  };

  const nextActualSwapped: Record<Seat, boolean | null> = {
    ...round.swap.actualSwapped,
    [seat]: didActuallySwap,
  };

  const bothDone = nextExecuted.player && nextExecuted.cpu;

  let logs = state.logs;
  let nextPhase: RoundState['phase'] = 'swap_execute';
  let nextBetting: BettingState | null = null;

  if (bothDone) {
    nextPhase = 'bet_3';
    nextBetting = createBettingState(round.round, 'bet_3');
    logs = appendLog(
      logs,
      round.round,
      `すり替え完了（交換の有無は非公開）。最終ベット開始（先手：${seatLabelJa(nextBetting.firstActor)}）`,
      'swap',
    );
  }

  return {
    ...state,
    currentRound: {
      ...round,
      phase: nextPhase,
      seats: nextSeats,
      betting: nextBetting,
      swap: {
        ...round.swap,
        executed: nextExecuted,
        actualSwapped: nextActualSwapped,
      },
    },
    logs,
  };
}

/**
 * ラウンド終了後に次ラウンド（R2, R3, またはサドンデス）へ進む
 */
export function advanceToNextRound(state: MatchState): MatchState {
  if (state.currentRound.phase !== 'round_end') {
    throw new Error(
      `Cannot advance to next round from phase ${state.currentRound.phase}`,
    );
  }

  const nextRoundNumber = state.currentRound.round + 1;
  const { roundState, initialLogs } = buildRoundState(
    state.seed,
    nextRoundNumber,
    state.scores,
  );

  let logs = state.logs;
  for (const item of initialLogs) {
    logs = appendLog(logs, nextRoundNumber, item.text, item.kind);
  }

  return {
    ...state,
    currentRound: roundState,
    logs,
  };
}

/**
 * 指定シート（player または cpu）から観測可能な情報だけを抽出した安全なビューを生成する。
 * 相手の未公開札・相手の控え2枚・相手の実交換有無は一切含まれない。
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
        playerPoints: round.result.playerPoints,
        cpuPoints: round.result.cpuPoints,
        playerHand: round.result.endedByFold ? null : round.result.playerHand,
        cpuHand: round.result.endedByFold ? null : round.result.cpuHand,
        totalRaises: round.result.totalRaises,
        swapDeclared: { ...round.result.swapDeclared },
        swapPenaltyAppliedTo: round.result.swapPenaltyAppliedTo,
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
    phase: round.phase,
    scores: { ...state.scores },
    config: { ...state.config },
    publicCards: round.publicCards,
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
    ownSwapExecuted: round.swap.executed[seat],
    opponentSwapExecuted: round.swap.executed[opp],
    roundResult: sanitizedResult,
  };
}
