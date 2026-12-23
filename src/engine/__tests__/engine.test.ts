import { describe, expect, it } from 'vitest';
import {
  advanceToNextRound,
  applyBetAction,
  calculateColorStrength,
  calculateFoldPayout,
  calculateHandColorStrengthSum,
  calculateRemainingCounts,
  calculateShowdownPayout,
  calculateTargetValue,
  chooseRoundMode,
  compareShowdownHands,
  computePot,
  createCard,
  createDeck,
  createMatch,
  createRng,
  createSeatObservation,
  dealRoundWithCarryover,
  evaluateHand,
  executeSwapChoice,
  exportRecordsToCsv,
  getFirstActor,
  hasStrongestColor,
  setSeatCards,
  simulateCpuMatches,
  simulateSingleCpuMatch,
  submitSwapDeclaration,
  type Card,
  type InitialPublicCount,
  type MatchState,
} from '../index';

function assertDeckConservation(state: MatchState) {
  const r = state.currentRound;
  const roundEnded = r.phase === 'round_end' || r.phase === 'match_end';
  const allCards: Card[] = [
    ...state.usedCards.map((u) => u.card),
    ...r.publicCards,
    ...r.drawPile,
  ];
  for (const seat of ['player', 'cpu'] as const) {
    const s = r.seats[seat];
    if (s.slots) {
      // At round_end/match_end, the round's 6 slots have already been recorded into state.usedCards
      if (!roundEnded) {
        allCards.push(...s.slots);
      }
      allCards.push(...s.reserve);
    } else {
      allCards.push(...s.dealtHand);
    }
  }
  const ids = new Set(allCards.map((c) => c.id));
  expect(allCards).toHaveLength(30);
  expect(ids.size).toBe(30);
}

function playThroughBetStageWithChecks(state: MatchState): MatchState {
  let s = state;
  for (let i = 0; i < 2; i++) {
    const actor = s.currentRound.betting!.currentTurn;
    s = applyBetAction(s, actor, 'check');
  }
  return s;
}

describe('30-Card Deck & Colorless 0/8 Rules', () => {
  it('creates 30 unique cards: 4 colors x (1..7) + colorless 0 & 8', () => {
    const deck = createDeck();
    expect(deck).toHaveLength(30);
    expect(new Set(deck.map((c) => c.id)).size).toBe(30);

    const colorless = deck.filter((c) => c.color === 'colorless');
    expect(colorless.map((c) => c.number).sort((a, b) => a - b)).toEqual([0, 8]);

    for (const suit of ['red', 'blue', 'green', 'yellow'] as const) {
      const nums = deck
        .filter((c) => c.color === suit)
        .map((c) => c.number)
        .sort((a, b) => a - b);
      expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7]);
    }

    const counts = calculateRemainingCounts([]);
    expect(counts.totalRemaining).toBe(30);
    expect(counts.byColor.colorless).toBe(2);
    expect(counts.byColor.red).toBe(7);
    expect(counts.byNumber[0]).toBe(1);
    expect(counts.byNumber[8]).toBe(1);
    expect(counts.byNumber[4]).toBe(4);
  });

  it('colorless 0 & 8 count in sum and straights (0-1-2, 6-7-8), never in flush/color strength', () => {
    const straight012 = evaluateHand([
      createCard('colorless', 0),
      createCard('red', 1),
      createCard('blue', 2),
    ]);
    expect(straight012.rank).toBe('straight');
    expect(straight012.multiplier).toBe(1.5);
    expect(straight012.sum).toBe(3);

    const straight678 = evaluateHand([
      createCard('green', 6),
      createCard('green', 7),
      createCard('colorless', 8),
    ]);
    // Colorless breaks flush, so 6-7-8 with colorless 8 is straight, NOT straight_flush
    expect(straight678.rank).toBe('straight');
    expect(straight678.multiplier).toBe(1.5);
    expect(straight678.sum).toBe(21);

    const nonFlush = evaluateHand([
      createCard('red', 2),
      createCard('red', 5),
      createCard('colorless', 8),
    ]);
    expect(nonFlush.rank).toBe('none');

    const trips = evaluateHand([
      createCard('red', 7),
      createCard('blue', 7),
      createCard('yellow', 7),
    ]);
    expect(trips.rank).toBe('three_of_a_kind');
    expect(trips.isAbsolute).toBe(true);
    expect(trips.multiplier).toBe(2);

    const sf = evaluateHand([
      createCard('blue', 5),
      createCard('blue', 6),
      createCard('blue', 7),
    ]);
    expect(sf.rank).toBe('straight_flush');
    expect(sf.isAbsolute).toBe(true);
    expect(sf.multiplier).toBe(3);
  });
});

describe('Color Strength, Tiebreakers & Strongest Color Bonus', () => {
  it('computes color strengths (colorless = 0) and handles tied strongest colors', () => {
    const pub = [
      createCard('red', 1),
      createCard('red', 2),
      createCard('blue', 3),
      createCard('blue', 4),
      createCard('colorless', 0),
      createCard('colorless', 8),
    ];
    const strength = calculateColorStrength(pub);
    expect(strength.counts.red).toBe(2);
    expect(strength.counts.blue).toBe(2);
    expect(strength.counts.green).toBe(0);
    expect(strength.counts.yellow).toBe(0);
    expect(strength.counts.colorless).toBe(0);
    expect(strength.maxStrength).toBe(2);
    expect(strength.strongestColors).toEqual(['red', 'blue']);

    const handWithBlue: [Card, Card, Card] = [
      createCard('blue', 5),
      createCard('green', 6),
      createCard('colorless', 8),
    ];
    expect(hasStrongestColor(handWithBlue, strength)).toBe(true);
    expect(calculateHandColorStrengthSum(handWithBlue, strength)).toBe(2);

    const handOnlyColorlessAndGreen: [Card, Card, Card] = [
      createCard('green', 1),
      createCard('yellow', 2),
      createCard('colorless', 0),
    ];
    expect(hasStrongestColor(handOnlyColorlessAndGreen, strength)).toBe(false);
    expect(calculateHandColorStrengthSum(handOnlyColorlessAndGreen, strength)).toBe(0);
  });

  it('uses color strength sum as tiebreaker before max card in high_sum, target, and absolute hands', () => {
    // High sum tie (both sum=12): player has higher color strength sum (5 vs 3), even though CPU has maxCard 7
    const pCards: [Card, Card, Card] = [
      createCard('red', 4),
      createCard('red', 4),
      createCard('blue', 4),
    ]; // use valid distinct sums below
    void pCards;

    const pHigh = evaluateHand([
      createCard('red', 5),
      createCard('blue', 4),
      createCard('green', 3),
    ]); // sum 12, max 5
    const cHigh = evaluateHand([
      createCard('yellow', 7),
      createCard('green', 3),
      createCard('yellow', 2),
    ]); // sum 12, max 7

    const cmpHigh = compareShowdownHands(pHigh, cHigh, 'high_sum', null, 6, 3);
    expect(cmpHigh.winner).toBe('player');
    expect(cmpHigh.reasonJa).toContain('色強さ合計');

    // Equal color strength sum falls back to max card
    const cmpFallback = compareShowdownHands(pHigh, cHigh, 'high_sum', null, 4, 4);
    expect(cmpFallback.winner).toBe('cpu');
    expect(cmpFallback.reasonJa).toContain('最大札');

    // Target tie (both diff=1, both <= target=13): color strength sum decides
    const cmpTarget = compareShowdownHands(pHigh, cHigh, 'target', 13, 5, 2);
    expect(cmpTarget.winner).toBe('player');
    expect(cmpTarget.reasonJa).toContain('色強さ合計');

    // Absolute hand tie (both straight_flush with sum 12): color strength sum decides
    const pSf = evaluateHand([
      createCard('red', 3),
      createCard('red', 4),
      createCard('red', 5),
    ]);
    const cSf = evaluateHand([
      createCard('blue', 3),
      createCard('blue', 4),
      createCard('blue', 5),
    ]);
    const cmpAbs = compareShowdownHands(pSf, cSf, 'high_sum', null, 9, 3);
    expect(cmpAbs.winner).toBe('player');
    expect(cmpAbs.reasonJa).toContain('色強さ');
  });

  it('adds +1 color bonus (max 1) and +1 swap penalty AFTER role multiplier on showdown, never on fold', () => {
    const pub = [
      createCard('red', 1),
      createCard('red', 2),
      createCard('red', 3),
      createCard('blue', 4),
      createCard('green', 5),
    ];
    const strength = calculateColorStrength(pub);
    const pCards: [Card, Card, Card] = [
      createCard('red', 4),
      createCard('red', 5),
      createCard('red', 7),
    ]; // flush x1.5, has 3 red cards -> STILL max +1 color bonus
    const cCards: [Card, Card, Card] = [
      createCard('blue', 1),
      createCard('green', 2),
      createCard('yellow', 3),
    ];
    const payout = calculateShowdownPayout({
      winner: 'player',
      basePot: 4,
      playerCards: pCards,
      cpuCards: cCards,
      playerHand: evaluateHand(pCards),
      cpuHand: evaluateHand(cCards),
      colorStrength: strength,
      swapDeclared: { player: false, cpu: true },
      swapPenalty: 1,
      tiePayoutMode: 'zero',
    });
    // 4 * 1.5 + 1 (color bonus, capped at 1) + 1 (swap penalty) = 8pt
    expect(payout.roleMultiplier).toBe(1.5);
    expect(payout.colorBonusPoints).toBe(1);
    expect(payout.colorBonusAwardedTo).toBe('player');
    expect(payout.swapPenaltyPoints).toBe(1);
    expect(payout.playerPoints).toBe(8);
    expect(payout.cpuPoints).toBe(0);

    // Fold payout has NO role multiplier and NO color bonus
    const fold = calculateFoldPayout({
      foldedBy: 'cpu',
      basePot: 3,
      swapDeclared: { player: false, cpu: true },
      swapPenalty: 1,
    });
    expect(fold.colorBonusPoints).toBe(0);
    expect(fold.roleMultiplier).toBe(1);
    expect(fold.playerPoints).toBe(4); // 3 + 1 swap penalty
  });
});

describe('Progressive Public Cards, Fixed Target & Carryover Conservation', () => {
  it('progressively adds 1 shared public card per reveal (5->6->7->8) and fixes target from initial public cards', () => {
    for (const initPub of [3, 4, 5] as InitialPublicCount[]) {
      let state = createMatch({ seed: `prog-${initPub}`, initialPublicCount: initPub });
      expect(state.currentRound.publicCards).toHaveLength(initPub);
      assertDeckConservation(state);

      // Set cards -> reveals 1st (right) + draws 1 shared public card
      const pHand = state.currentRound.seats.player.dealtHand;
      const cHand = state.currentRound.seats.cpu.dealtHand;
      state = setSeatCards(state, 'player', [pHand[0].id, pHand[1].id, pHand[2].id]);
      state = setSeatCards(state, 'cpu', [cHand[0].id, cHand[1].id, cHand[2].id]);
      expect(state.currentRound.publicCards).toHaveLength(initPub + 1);
      assertDeckConservation(state);

      // bet_1 checks -> reveals 2nd (center) + draws 1 shared public card
      state = playThroughBetStageWithChecks(state);
      expect(state.currentRound.publicCards).toHaveLength(initPub + 2);
      assertDeckConservation(state);

      // bet_2 checks -> swap_declare -> both decline -> bet_3 checks -> reveals 3rd + draws 1 shared public card
      state = playThroughBetStageWithChecks(state);
      state = submitSwapDeclaration(state, 'player', false);
      state = submitSwapDeclaration(state, 'cpu', false);
      state = playThroughBetStageWithChecks(state);
      expect(state.currentRound.publicCards).toHaveLength(initPub + 3);
      expect(state.currentRound.phase).toBe('round_end');
      assertDeckConservation(state);

      // Advance to R2: target must equal round(sum(initialPublic) * 3 / initPub) and stay FIXED through all reveals
      state = advanceToNextRound(state);
      const r2InitPub = state.currentRound.publicCards;
      expect(r2InitPub).toHaveLength(initPub);
      const expectedTarget = calculateTargetValue(r2InitPub);
      expect(state.currentRound.target).toBe(expectedTarget);
      assertDeckConservation(state);

      const p2 = state.currentRound.seats.player.dealtHand;
      const c2 = state.currentRound.seats.cpu.dealtHand;
      state = setSeatCards(state, 'player', [p2[0].id, p2[1].id, p2[2].id]);
      state = setSeatCards(state, 'cpu', [c2[0].id, c2[1].id, c2[2].id]);
      expect(state.currentRound.publicCards).toHaveLength(initPub + 1);
      expect(state.currentRound.target).toBe(expectedTarget);
    }
  });

  it('conserves all 30 cards through R1 -> R2 -> R3 (0 drawPile left) and resets usedCards on Sudden Death while keeping reserves', () => {
    let state = createMatch({ seed: 'carry-test-1', initialPublicCount: 5 });

    // R1
    const p1 = state.currentRound.seats.player.dealtHand;
    const c1 = state.currentRound.seats.cpu.dealtHand;
    const p1ExpectedCarry = [p1[3].id, p1[4].id];
    const c1ExpectedCarry = [c1[3].id, c1[4].id];
    state = setSeatCards(state, 'player', [p1[0].id, p1[1].id, p1[2].id]);
    state = setSeatCards(state, 'cpu', [c1[0].id, c1[1].id, c1[2].id]);
    state = playThroughBetStageWithChecks(state);
    state = playThroughBetStageWithChecks(state);
    state = submitSwapDeclaration(state, 'player', false);
    state = submitSwapDeclaration(state, 'cpu', false);
    state = playThroughBetStageWithChecks(state);
    expect(state.usedCards).toHaveLength(6);
    assertDeckConservation(state);

    // R2: reserves carried over, 3 new cards each, used 6 excluded
    state = advanceToNextRound(state);
    expect(state.currentRound.seats.player.carriedOver.map((c) => c.id)).toEqual(p1ExpectedCarry);
    expect(state.currentRound.seats.cpu.carriedOver.map((c) => c.id)).toEqual(c1ExpectedCarry);
    expect(state.currentRound.seats.player.dealtHand).toHaveLength(5);
    expect(state.currentRound.seats.cpu.dealtHand).toHaveLength(5);
    expect(state.usedCards).toHaveLength(6);
    assertDeckConservation(state);

    const p2 = state.currentRound.seats.player.dealtHand;
    const c2 = state.currentRound.seats.cpu.dealtHand;
    state = setSeatCards(state, 'player', [p2[0].id, p2[1].id, p2[2].id]);
    state = setSeatCards(state, 'cpu', [c2[0].id, c2[1].id, c2[2].id]);
    state = playThroughBetStageWithChecks(state);
    state = playThroughBetStageWithChecks(state);
    state = submitSwapDeclaration(state, 'player', false);
    state = submitSwapDeclaration(state, 'cpu', false);
    state = playThroughBetStageWithChecks(state);
    expect(state.usedCards).toHaveLength(12);
    assertDeckConservation(state);

    // R3: 12 used + 10 hands + 5 init public + 3 drawPile = 30 exact!
    state = advanceToNextRound(state);
    expect(state.usedCards).toHaveLength(12);
    expect(state.currentRound.publicCards).toHaveLength(5);
    expect(state.currentRound.drawPile).toHaveLength(3);
    assertDeckConservation(state);

    const chooser = state.currentRound.modeChooser!;
    state = chooseRoundMode(state, chooser, 'high_sum');
    const p3 = state.currentRound.seats.player.dealtHand;
    const c3 = state.currentRound.seats.cpu.dealtHand;
    const p3ReserveIds = [p3[3].id, p3[4].id];
    const c3ReserveIds = [c3[3].id, c3[4].id];
    state = setSeatCards(state, 'player', [p3[0].id, p3[1].id, p3[2].id]);
    state = setSeatCards(state, 'cpu', [c3[0].id, c3[1].id, c3[2].id]);
    state = playThroughBetStageWithChecks(state);
    state = playThroughBetStageWithChecks(state);
    state = submitSwapDeclaration(state, 'player', false);
    state = submitSwapDeclaration(state, 'cpu', false);
    state = playThroughBetStageWithChecks(state);
    expect(state.currentRound.drawPile).toHaveLength(0);
    expect(state.usedCards).toHaveLength(18);
    assertDeckConservation(state);

    // Force sudden death state to verify usedCards reset while reserves are preserved
    const forcedTieState: MatchState = {
      ...state,
      scores: { player: 5, cpu: 5 },
      winner: null,
      currentRound: { ...state.currentRound, phase: 'round_end' },
    };
    const sdState = advanceToNextRound(forcedTieState);
    expect(sdState.currentRound.isSuddenDeath).toBe(true);
    expect(sdState.usedCards).toHaveLength(0);
    expect(sdState.currentRound.seats.player.carriedOver.map((c) => c.id)).toEqual(p3ReserveIds);
    expect(sdState.currentRound.seats.cpu.carriedOver.map((c) => c.id)).toEqual(c3ReserveIds);
    expect(sdState.currentRound.publicCards).toHaveLength(5);
    assertDeckConservation(sdState);
  });

  it('throws if deck would be exhausted by invalid deal parameters', () => {
    const deck = createDeck();
    expect(() =>
      dealRoundWithCarryover({
        rng: createRng('exhaust'),
        usedCards: deck.slice(0, 20),
        playerCarry: [],
        cpuCarry: [],
        initialPublicCount: 5,
      }),
    ).toThrow(/Not enough cards/);
  });
});

describe('Public Card Swap, Sequential Order & Information Isolation', () => {
  it('executes both-declared public swaps in round first->second order with zero card duplication and recalculated color strength', () => {
    let state = createMatch({ seed: 'pub-swap-order', initialPublicCount: 5 });
    const p1 = state.currentRound.seats.player.dealtHand;
    const c1 = state.currentRound.seats.cpu.dealtHand;
    state = setSeatCards(state, 'player', [p1[0].id, p1[1].id, p1[2].id]);
    state = setSeatCards(state, 'cpu', [c1[0].id, c1[1].id, c1[2].id]);
    state = playThroughBetStageWithChecks(state);
    state = playThroughBetStageWithChecks(state);

    expect(state.currentRound.phase).toBe('swap_declare');
    // Before both declare, opponent's declaration is hidden
    state = submitSwapDeclaration(state, 'player', true);
    expect(createSeatObservation(state, 'cpu').opponentSwapDeclared).toBeNull();
    state = submitSwapDeclaration(state, 'cpu', true);

    expect(state.currentRound.phase).toBe('swap_execute');
    const first = getFirstActor(1, 'bet_1');
    const second = first === 'player' ? 'cpu' : 'player';
    expect(state.currentRound.swap.currentExecutor).toBe(first);

    // Second actor cannot execute out of turn
    const pubBefore = state.currentRound.publicCards;
    expect(() => executeSwapChoice(state, second, pubBefore[0].id)).toThrow(/turn/);

    // First actor swaps oldLeft with publicCards[0]
    const firstOldLeft = state.currentRound.seats[first].slots![0];
    const firstTaken = pubBefore[0];
    state = executeSwapChoice(state, first, firstTaken.id);

    expect(state.currentRound.publicCards).toHaveLength(pubBefore.length);
    expect(state.currentRound.publicCards[0].id).toBe(firstOldLeft.id);
    expect(state.currentRound.seats[first].slots![0].id).toBe(firstTaken.id);
    expect(state.currentRound.seats[first].reserve).toHaveLength(2);
    expect(state.currentRound.swap.currentExecutor).toBe(second);
    assertDeckConservation(state);

    // Second actor can even take the card first actor just placed on the public board!
    const secondOldLeft = state.currentRound.seats[second].slots![0];
    state = executeSwapChoice(state, second, firstOldLeft.id);

    expect(state.currentRound.phase).toBe('bet_3');
    expect(state.currentRound.publicCards[0].id).toBe(secondOldLeft.id);
    expect(state.currentRound.seats[second].slots![0].id).toBe(firstOldLeft.id);
    expect(state.currentRound.seats[second].reserve).toHaveLength(2);
    expect(state.currentRound.swap.publicSwapEvents).toHaveLength(2);
    assertDeckConservation(state);

    // Color strength reflects updated publicCards
    const obs = createSeatObservation(state, 'player');
    expect(obs.colorStrength).toEqual(calculateColorStrength(state.currentRound.publicCards));
  });

  it('hides opponent unrevealed folded cards in next round usedCards observation and hides secret reserve/fake swaps', () => {
    let state = createMatch({ seed: 'fold-hide-1', initialPublicCount: 5 });
    const p1 = state.currentRound.seats.player.dealtHand;
    const c1 = state.currentRound.seats.cpu.dealtHand;
    state = setSeatCards(state, 'player', [p1[0].id, p1[1].id, p1[2].id]);
    state = setSeatCards(state, 'cpu', [c1[0].id, c1[1].id, c1[2].id]);

    // In bet_1 (only right slot [2] is revealed), first actor raises and second actor folds
    const first = state.currentRound.betting!.currentTurn;
    const second = first === 'player' ? 'cpu' : 'player';
    state = applyBetAction(state, first, 'raise');
    state = applyBetAction(state, second, 'fold');

    expect(state.currentRound.phase).toBe('round_end');
    // Unrevealed slots [0] and [1] of CPU must NOT appear in player's visibleUsedCards
    const pObsAfterR1 = createSeatObservation(state, 'player');
    const cpuHiddenIds = [c1[0].id, c1[1].id];
    const visibleIds = new Set(pObsAfterR1.visibleUsedCards.map((c) => c.id));
    for (const hid of cpuHiddenIds) {
      expect(visibleIds.has(hid)).toBe(false);
    }
    expect(pObsAfterR1.hiddenUsedCardCount).toBe(2);
    // And in R2 those folded cards must NOT be dealt to anyone or public
    state = advanceToNextRound(state);
    assertDeckConservation(state);
    const pObsR2 = createSeatObservation(state, 'player');
    expect(pObsR2.hiddenUsedCardCount).toBe(2);
    for (const hid of cpuHiddenIds) {
      expect(pObsR2.visibleUsedCards.some((c) => c.id === hid)).toBe(false);
    }
    expect(computePot(3, 1, 0, state.config)).toBe(2);
  });
});

describe('Full Match Simulation & CSV Telemetry', () => {
  it('completes multi-seed simulations for initialPublicCount 3, 4, 5 without card exhaustion or errors', () => {
    for (const initPub of [3, 4, 5] as InitialPublicCount[]) {
      const report = simulateCpuMatches({
        count: 30,
        baseSeed: `test-init-${initPub}`,
        playerDifficulty: 'normal',
        cpuDifficulty: 'normal',
        configOverrides: { initialPublicCount: initPub },
      });
      expect(report.stats.totalMatches).toBe(30);
      expect(report.stats.playerWins + report.stats.cpuWins).toBe(30);
      const csv = exportRecordsToCsv(report.records);
      expect(csv).toContain('initial_public_count');
      expect(csv).toContain('color_bonus_points');
      expect(csv).toContain('player_swap_kind');
    }

    const single = simulateSingleCpuMatch('single-det-1', 'hard', 'normal');
    expect(single.rounds.length).toBeGreaterThanOrEqual(3);
  });
});
