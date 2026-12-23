import {
  cpuChooseBetAction,
  cpuChooseR3Mode,
  cpuChooseSlots,
  cpuChooseSwapCard,
  cpuChooseSwapDeclaration,
} from './cpu';
import {
  advanceToNextRound,
  applyBetAction,
  chooseRoundMode,
  createMatch,
  createSeatObservation,
  executeSwapChoice,
  getAvailableBetActions,
  setSeatCards,
  submitSwapDeclaration,
} from './game';
import { createRng } from './rng';
import {
  aggregateRecords,
  matchStateToRecord,
  type AggregatedStats,
  type MatchRecord,
} from './telemetry';
import type { CpuDifficulty, GameConfig, Seat } from './types';

export interface SimulationOptions {
  readonly count: number;
  readonly baseSeed: string;
  readonly playerDifficulty: CpuDifficulty;
  readonly cpuDifficulty: CpuDifficulty;
  readonly configOverrides?: Partial<GameConfig>;
}

export interface SimulationReport {
  readonly options: SimulationOptions;
  readonly records: readonly MatchRecord[];
  readonly stats: AggregatedStats;
  readonly elapsedMs: number;
}

/**
 * 1試合をCPU同士で完全自動実行する（両者ともSeatObservationのみを入力とする）
 */
export function simulateSingleCpuMatch(
  seed: string,
  playerDifficulty: CpuDifficulty,
  cpuDifficulty: CpuDifficulty,
  configOverrides?: Partial<GameConfig>,
): MatchRecord {
  let state = createMatch({
    ...configOverrides,
    cpuDifficulty,
    seed,
  });

  const aiRng: Record<Seat, ReturnType<typeof createRng>> = {
    player: createRng(`${seed}::ai-player`),
    cpu: createRng(`${seed}::ai-cpu`),
  };
  const diff: Record<Seat, CpuDifficulty> = {
    player: playerDifficulty,
    cpu: cpuDifficulty,
  };

  let guard = 0;
  const maxSteps = 500;

  while (state.currentRound.phase !== 'match_end') {
    guard += 1;
    if (guard > maxSteps) {
      throw new Error(`Simulation exceeded ${maxSteps} steps on seed ${seed}`);
    }

    const round = state.currentRound;
    if (round.phase === 'mode_select') {
      const chooser = round.modeChooser!;
      const obs = createSeatObservation(state, chooser);
      const mode = cpuChooseR3Mode(obs, aiRng[chooser], diff[chooser]);
      state = chooseRoundMode(state, chooser, mode);
    } else if (round.phase === 'set_cards') {
      for (const seat of ['player', 'cpu'] as const) {
        if (state.currentRound.seats[seat].slots === null) {
          const obs = createSeatObservation(state, seat);
          const slotIds = cpuChooseSlots(obs, aiRng[seat], diff[seat]);
          state = setSeatCards(state, seat, slotIds);
        }
      }
    } else if (
      round.phase === 'bet_1' ||
      round.phase === 'bet_2' ||
      round.phase === 'bet_3'
    ) {
      const actor = round.betting!.currentTurn;
      const obs = createSeatObservation(state, actor);
      const allowed = getAvailableBetActions(state, actor);
      const action = cpuChooseBetAction(obs, allowed, aiRng[actor], diff[actor]);
      state = applyBetAction(state, actor, action);
    } else if (round.phase === 'swap_declare') {
      // 両者が互いの選択を知らずに同時決定
      const pObs = createSeatObservation(state, 'player');
      const cObs = createSeatObservation(state, 'cpu');
      const pDec = cpuChooseSwapDeclaration(pObs, aiRng.player, diff.player);
      const cDec = cpuChooseSwapDeclaration(cObs, aiRng.cpu, diff.cpu);
      state = submitSwapDeclaration(state, 'player', pDec);
      state = submitSwapDeclaration(state, 'cpu', cDec);
    } else if (round.phase === 'swap_execute') {
      for (const seat of ['player', 'cpu'] as const) {
        if (
          state.currentRound.phase === 'swap_execute' &&
          state.currentRound.swap.declarations[seat] === true &&
          !state.currentRound.swap.executed[seat]
        ) {
          const obs = createSeatObservation(state, seat);
          const chosenId = cpuChooseSwapCard(obs, aiRng[seat], diff[seat]);
          state = executeSwapChoice(state, seat, chosenId);
        }
      }
    } else if (round.phase === 'round_end') {
      state = advanceToNextRound(state);
    }
  }

  return matchStateToRecord(state);
}

/**
 * CPU同士のN戦シミュレーションを実行し集計レポートを返す
 */
export function simulateCpuMatches(options: SimulationOptions): SimulationReport {
  const start = performance.now();
  const records: MatchRecord[] = [];

  for (let i = 0; i < options.count; i++) {
    const matchSeed = `${options.baseSeed}-${i + 1}`;
    records.push(
      simulateSingleCpuMatch(
        matchSeed,
        options.playerDifficulty,
        options.cpuDifficulty,
        options.configOverrides,
      ),
    );
  }

  const stats = aggregateRecords(records);
  const elapsedMs = Math.round(performance.now() - start);
  return { options, records, stats, elapsedMs };
}
