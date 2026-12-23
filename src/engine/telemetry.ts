import type {
  CpuDifficulty,
  HandRank,
  MatchState,
  RoundResult,
  Seat,
} from './types';

export interface MatchRecord {
  readonly matchId: string;
  readonly seed: string;
  readonly finishedAt: string;
  readonly cpuDifficulty: CpuDifficulty;
  readonly initialPublicCount: number;
  readonly winner: Seat;
  readonly playerScore: number;
  readonly cpuScore: number;
  readonly rounds: readonly RoundResult[];
}

export interface SeatRoundStats {
  readonly roundsPlayed: number;
  readonly wins: number;
  readonly totalPoints: number;
  readonly avgPoints: number;
  readonly swapOpportunities: number;
  readonly swapDeclarations: number;
  readonly swapDeclareRate: number;
  readonly actualSwaps: number;
  readonly reserveSwaps: number;
  readonly publicSwaps: number;
  readonly fakeSwaps: number;
  readonly actualSwapRate: number;
  readonly reserveSwapRate: number;
  readonly publicSwapRate: number;
  readonly fakeSwapRate: number;
  readonly postSwapFolds: number;
  readonly postSwapFoldRate: number;
  readonly colorBonusWins: number;
  readonly colorBonusRate: number;
  readonly roleCounts: Record<HandRank, number>;
}

export type RoundBucketKey = 'R1' | 'R2' | 'R3' | 'SD' | 'ALL';

export interface AggregatedStats {
  readonly totalMatches: number;
  readonly playerWins: number;
  readonly cpuWins: number;
  readonly playerWinRate: number;
  readonly avgPlayerScore: number;
  readonly avgCpuScore: number;
  readonly suddenDeathMatches: number;
  readonly suddenDeathRate: number;
  readonly totalRounds: number;
  readonly avgRaisesPerRound: number;
  readonly bySeatAndRound: Record<Seat, Record<RoundBucketKey, SeatRoundStats>>;
}

const STORAGE_KEY = 'bluff_swap_poker_match_records_v2';

export function matchStateToRecord(state: MatchState): MatchRecord {
  if (!state.winner) {
    throw new Error('Cannot convert unfinished match to MatchRecord');
  }
  return {
    matchId: state.matchId,
    seed: state.seed,
    finishedAt: state.finishedAt ?? new Date().toISOString(),
    cpuDifficulty: state.config.cpuDifficulty,
    initialPublicCount: state.config.initialPublicCount,
    winner: state.winner,
    playerScore: state.scores.player,
    cpuScore: state.scores.cpu,
    rounds: state.completedRounds,
  };
}

export function loadMatchRecords(): MatchRecord[] {
  try {
    if (typeof globalThis.localStorage === 'undefined') return [];
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as MatchRecord[]) : [];
  } catch {
    return [];
  }
}

export function saveMatchRecord(record: MatchRecord): MatchRecord[] {
  const existing = loadMatchRecords();
  const deduped = existing.filter((r) => r.matchId !== record.matchId);
  const next = [record, ...deduped].slice(0, 500);
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function clearMatchRecords(): void {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

function createEmptyBucket() {
  return {
    roundsPlayed: 0,
    wins: 0,
    totalPoints: 0,
    swapOpportunities: 0,
    swapDeclarations: 0,
    actualSwaps: 0,
    reserveSwaps: 0,
    publicSwaps: 0,
    fakeSwaps: 0,
    postSwapFolds: 0,
    colorBonusWins: 0,
    roleCounts: {
      straight_flush: 0,
      three_of_a_kind: 0,
      flush: 0,
      straight: 0,
      none: 0,
    } as Record<HandRank, number>,
  };
}

function finalizeBucket(b: ReturnType<typeof createEmptyBucket>): SeatRoundStats {
  return {
    roundsPlayed: b.roundsPlayed,
    wins: b.wins,
    totalPoints: Math.round(b.totalPoints * 100) / 100,
    avgPoints: b.roundsPlayed > 0 ? b.totalPoints / b.roundsPlayed : 0,
    swapOpportunities: b.swapOpportunities,
    swapDeclarations: b.swapDeclarations,
    swapDeclareRate:
      b.swapOpportunities > 0 ? b.swapDeclarations / b.swapOpportunities : 0,
    actualSwaps: b.actualSwaps,
    reserveSwaps: b.reserveSwaps,
    publicSwaps: b.publicSwaps,
    fakeSwaps: b.fakeSwaps,
    actualSwapRate:
      b.swapDeclarations > 0 ? b.actualSwaps / b.swapDeclarations : 0,
    reserveSwapRate:
      b.swapDeclarations > 0 ? b.reserveSwaps / b.swapDeclarations : 0,
    publicSwapRate:
      b.swapDeclarations > 0 ? b.publicSwaps / b.swapDeclarations : 0,
    fakeSwapRate: b.swapDeclarations > 0 ? b.fakeSwaps / b.swapDeclarations : 0,
    postSwapFolds: b.postSwapFolds,
    postSwapFoldRate:
      b.swapOpportunities > 0 ? b.postSwapFolds / b.swapOpportunities : 0,
    colorBonusWins: b.colorBonusWins,
    colorBonusRate: b.wins > 0 ? b.colorBonusWins / b.wins : 0,
    roleCounts: { ...b.roleCounts },
  };
}

function roundToBucketKey(r: RoundResult): RoundBucketKey {
  if (r.isSuddenDeath || r.round >= 4) return 'SD';
  if (r.round === 1) return 'R1';
  if (r.round === 2) return 'R2';
  return 'R3';
}

export function aggregateRecords(
  records: readonly MatchRecord[],
): AggregatedStats {
  const keys: RoundBucketKey[] = ['R1', 'R2', 'R3', 'SD', 'ALL'];
  const raw: Record<Seat, Record<RoundBucketKey, ReturnType<typeof createEmptyBucket>>> = {
    player: {
      R1: createEmptyBucket(),
      R2: createEmptyBucket(),
      R3: createEmptyBucket(),
      SD: createEmptyBucket(),
      ALL: createEmptyBucket(),
    },
    cpu: {
      R1: createEmptyBucket(),
      R2: createEmptyBucket(),
      R3: createEmptyBucket(),
      SD: createEmptyBucket(),
      ALL: createEmptyBucket(),
    },
  };

  let playerWins = 0;
  let cpuWins = 0;
  let sumPlayerScore = 0;
  let sumCpuScore = 0;
  let suddenDeathMatches = 0;
  let totalRounds = 0;
  let totalRaises = 0;

  for (const m of records) {
    if (m.winner === 'player') playerWins += 1;
    else cpuWins += 1;
    sumPlayerScore += m.playerScore;
    sumCpuScore += m.cpuScore;
    if (m.rounds.some((r) => r.isSuddenDeath)) {
      suddenDeathMatches += 1;
    }

    for (const r of m.rounds) {
      totalRounds += 1;
      totalRaises += r.totalRaises;
      const bKey = roundToBucketKey(r);

      for (const seat of ['player', 'cpu'] as const) {
        const targets = [raw[seat][bKey], raw[seat].ALL];
        const pts = seat === 'player' ? r.playerPoints : r.cpuPoints;
        const hand = seat === 'player' ? r.playerHand : r.cpuHand;
        const declared = r.swapDeclared[seat];
        const kind = r.swapKind?.[seat] ?? 'none';
        const actual = r.actualSwapped[seat];
        const postFold = r.postSwapFoldBy === seat;
        const gotColorBonus = r.colorBonusAwardedTo === seat;

        for (const t of targets) {
          t.roundsPlayed += 1;
          if (r.winner === seat) t.wins += 1;
          t.totalPoints += pts;
          if (gotColorBonus) t.colorBonusWins += 1;
          if (r.swapReached) t.swapOpportunities += 1;
          if (declared) {
            t.swapDeclarations += 1;
            if (kind === 'public') {
              t.publicSwaps += 1;
              t.actualSwaps += 1;
            } else if (kind === 'reserve') {
              t.reserveSwaps += 1;
              t.actualSwaps += 1;
            } else if (kind === 'fake' || actual === false) {
              t.fakeSwaps += 1;
            } else if (actual === true) {
              t.actualSwaps += 1;
            }
          }
          if (postFold) t.postSwapFolds += 1;
          if (hand) {
            t.roleCounts[hand.rank] += 1;
          }
        }
      }
    }
  }

  const bySeatAndRound = {
    player: {} as Record<RoundBucketKey, SeatRoundStats>,
    cpu: {} as Record<RoundBucketKey, SeatRoundStats>,
  };

  for (const seat of ['player', 'cpu'] as const) {
    for (const key of keys) {
      bySeatAndRound[seat][key] = finalizeBucket(raw[seat][key]);
    }
  }

  const totalMatches = records.length;
  return {
    totalMatches,
    playerWins,
    cpuWins,
    playerWinRate: totalMatches > 0 ? playerWins / totalMatches : 0,
    avgPlayerScore: totalMatches > 0 ? sumPlayerScore / totalMatches : 0,
    avgCpuScore: totalMatches > 0 ? sumCpuScore / totalMatches : 0,
    suddenDeathMatches,
    suddenDeathRate: totalMatches > 0 ? suddenDeathMatches / totalMatches : 0,
    totalRounds,
    avgRaisesPerRound: totalRounds > 0 ? totalRaises / totalRounds : 0,
    bySeatAndRound,
  };
}

function escapeCsvCell(val: string | number | boolean | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * 試遊記録をUTF-8 CSV文字列に変換する（30枚版・色ボーナス・公開交換対応）
 */
export function exportRecordsToCsv(records: readonly MatchRecord[]): string {
  const headers = [
    'match_id',
    'seed',
    'finished_at',
    'cpu_difficulty',
    'initial_public_count',
    'match_winner',
    'match_player_score',
    'match_cpu_score',
    'round',
    'is_sudden_death',
    'mode',
    'target',
    'final_public_count',
    'round_winner',
    'ended_by_fold',
    'folded_by',
    'base_pot',
    'role_multiplier',
    'color_bonus_points',
    'color_bonus_awarded_to',
    'strongest_colors',
    'swap_penalty_points',
    'swap_penalty_applied_to',
    'player_points',
    'cpu_points',
    'player_rank',
    'cpu_rank',
    'total_raises',
    'swap_reached',
    'player_swap_declared',
    'player_swap_kind',
    'player_actual_swapped',
    'cpu_swap_declared',
    'cpu_swap_kind',
    'cpu_actual_swapped',
    'post_swap_fold_by',
  ];

  const rows: string[] = [headers.join(',')];

  for (const m of records) {
    for (const r of m.rounds) {
      const cells = [
        m.matchId,
        m.seed,
        m.finishedAt,
        m.cpuDifficulty,
        r.initialPublicCount,
        m.winner,
        m.playerScore,
        m.cpuScore,
        r.round,
        r.isSuddenDeath,
        r.mode,
        r.target,
        r.finalPublicCount,
        r.winner,
        r.endedByFold,
        r.foldedBy,
        r.basePot,
        r.roleMultiplier,
        r.colorBonusPoints,
        r.colorBonusAwardedTo,
        r.strongestColorsAtShowdown.join('|'),
        r.swapPenaltyPoints,
        r.swapPenaltyAppliedTo,
        r.playerPoints,
        r.cpuPoints,
        r.playerHand?.rank ?? '',
        r.cpuHand?.rank ?? '',
        r.totalRaises,
        r.swapReached,
        r.swapDeclared.player,
        r.swapKind.player,
        r.actualSwapped.player,
        r.swapDeclared.cpu,
        r.swapKind.cpu,
        r.actualSwapped.cpu,
        r.postSwapFoldBy,
      ];
      rows.push(cells.map(escapeCsvCell).join(','));
    }
  }

  return '\uFEFF' + rows.join('\n');
}
