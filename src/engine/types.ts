export type CardColor = 'red' | 'blue' | 'green' | 'yellow' | 'white';

export const CARD_COLORS: readonly CardColor[] = [
  'red',
  'blue',
  'green',
  'yellow',
  'white',
] as const;

export const CARD_NUMBERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type CardNumber = (typeof CARD_NUMBERS)[number];

export interface Card {
  readonly id: string;
  readonly color: CardColor;
  readonly number: CardNumber;
}

export type Seat = 'player' | 'cpu';

export type RoundMode = 'high_sum' | 'target' | 'low_sum';

export type CpuDifficulty = 'easy' | 'normal' | 'hard';

export type TiePayoutMode = 'zero' | 'half';

export interface GameConfig {
  /** 各ベット段階での両者合計の最大レイズ回数（デフォルト2） */
  maxRaisesPerStage: number;
  /** すり替え宣言側が敗北・フォールドした際の相手への加算pt（倍率適用後、デフォルト1） */
  swapPenalty: number;
  /** 同点時の配点方式（zero: 両者0pt / half: 元ptの半分ずつ） */
  tiePayoutMode: TiePayoutMode;
  /** R3以降の最低勝負pt（デフォルト2） */
  minPotFromR3: number;
  /** R3で実験用の「合計が小さい方」モードを選択肢に含めるか（デフォルトfalse） */
  enableR3LowSumMode: boolean;
  /** CPU難易度 */
  cpuDifficulty: CpuDifficulty;
  /** 乱数シード（未指定時は自動生成） */
  seed: string;
}

export const DEFAULT_GAME_CONFIG: GameConfig = {
  maxRaisesPerStage: 2,
  swapPenalty: 1,
  tiePayoutMode: 'zero',
  minPotFromR3: 2,
  enableR3LowSumMode: false,
  cpuDifficulty: 'normal',
  seed: '',
};

export type HandRank =
  | 'straight_flush'
  | 'three_of_a_kind'
  | 'flush'
  | 'straight'
  | 'none';

export interface HandEvaluation {
  readonly rank: HandRank;
  readonly isAbsolute: boolean;
  readonly multiplier: number;
  readonly sum: number;
  readonly maxCard: number;
  readonly labelJa: string;
}

export type BetActionType = 'check' | 'raise' | 'call' | 'fold';

export type BetStage = 'bet_1' | 'bet_2' | 'bet_3';

export type RoundPhase =
  | 'mode_select'
  | 'set_cards'
  | 'bet_1'
  | 'bet_2'
  | 'swap_declare'
  | 'swap_execute'
  | 'bet_3'
  | 'round_end'
  | 'match_end';

export interface BetActionRecord {
  readonly stage: BetStage;
  readonly actor: Seat;
  readonly action: BetActionType;
  readonly potAfter: number;
}

export interface BettingState {
  readonly stage: BetStage;
  readonly firstActor: Seat;
  readonly currentTurn: Seat;
  readonly stageRaises: number;
  readonly facingRaise: boolean;
  readonly raiseBy: Seat | null;
  readonly checkedBy: readonly Seat[];
  readonly stageComplete: boolean;
}

export interface SwapState {
  readonly reached: boolean;
  readonly declarations: Record<Seat, boolean | null>;
  readonly declarationsRevealed: boolean;
  readonly executed: Record<Seat, boolean>;
  /** 内部記録用（プレイ中は相手・UI・CPU観測に絶対公開しない） */
  readonly actualSwapped: Record<Seat, boolean | null>;
}

export interface RoundResult {
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode;
  readonly target: number | null;
  readonly winner: Seat | 'tie';
  readonly endedByFold: boolean;
  readonly foldedBy: Seat | null;
  readonly basePot: number;
  readonly playerPoints: number;
  readonly cpuPoints: number;
  readonly playerHand: HandEvaluation | null;
  readonly cpuHand: HandEvaluation | null;
  readonly totalRaises: number;
  readonly swapReached: boolean;
  readonly swapDeclared: Record<Seat, boolean>;
  readonly actualSwapped: Record<Seat, boolean | null>;
  readonly postSwapFoldBy: Seat | null;
  readonly swapPenaltyAppliedTo: Seat | null;
  readonly summaryJa: string;
}

export interface BattleLogEntry {
  readonly id: number;
  readonly round: number;
  readonly text: string;
  readonly kind: 'system' | 'reveal' | 'bet' | 'swap' | 'result';
}

export interface PlayerRoundData {
  /** 配られた5枚（セット確定前） */
  readonly dealtHand: readonly Card[];
  /** セットされた3枚: [0]=左(3番目公開/すり替え対象), [1]=中(2番目公開), [2]=右(1番目公開) */
  readonly slots: readonly [Card, Card, Card] | null;
  /** 秘密裏に保持している残り2枚 */
  readonly reserve: readonly Card[];
}

export interface RoundState {
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode | null;
  readonly modeChooser: Seat | null;
  readonly target: number | null;
  readonly phase: RoundPhase;
  readonly publicCards: readonly Card[];
  /** 各スロットが公開済みか [0]=左, [1]=中, [2]=右 */
  readonly revealedSlots: readonly [boolean, boolean, boolean];
  readonly revealedCount: number;
  readonly totalRaises: number;
  readonly seats: Record<Seat, PlayerRoundData>;
  readonly betting: BettingState | null;
  readonly actionHistory: readonly BetActionRecord[];
  readonly swap: SwapState;
  readonly result: RoundResult | null;
}

export interface MatchState {
  readonly matchId: string;
  readonly seed: string;
  readonly config: GameConfig;
  readonly scores: Record<Seat, number>;
  readonly currentRound: RoundState;
  readonly completedRounds: readonly RoundResult[];
  readonly logs: readonly BattleLogEntry[];
  readonly winner: Seat | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
}

/**
 * CPU・プレイヤーUIに渡すサニタイズ済み観測データ。
 * 相手の伏せ札・残り2枚・実交換の有無は型レベルで存在しない。
 */
export interface SeatObservation {
  readonly seat: Seat;
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode | null;
  readonly modeChooser: Seat | null;
  readonly target: number | null;
  readonly phase: RoundPhase;
  readonly scores: Readonly<Record<Seat, number>>;
  readonly config: Readonly<GameConfig>;
  readonly publicCards: readonly Card[];
  readonly ownDealtHand: readonly Card[];
  readonly ownSlots: readonly [Card, Card, Card] | null;
  readonly ownReserve: readonly Card[];
  /** 相手の3スロット。未公開は必ず null */
  readonly opponentVisibleSlots: readonly [Card | null, Card | null, Card | null];
  readonly revealedSlots: readonly [boolean, boolean, boolean];
  readonly revealedCount: number;
  readonly totalRaises: number;
  readonly currentPot: number;
  readonly betting: BettingState | null;
  readonly actionHistory: readonly BetActionRecord[];
  readonly swapReached: boolean;
  readonly ownSwapDeclared: boolean | null;
  /** 両者確定後のみ公開、それ以前は null */
  readonly opponentSwapDeclared: boolean | null;
  readonly swapDeclarationsRevealed: boolean;
  readonly ownSwapExecuted: boolean;
  readonly opponentSwapExecuted: boolean;
  readonly roundResult: SanitizedRoundResult | null;
}

export interface SanitizedRoundResult {
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode;
  readonly target: number | null;
  readonly winner: Seat | 'tie';
  readonly endedByFold: boolean;
  readonly foldedBy: Seat | null;
  readonly basePot: number;
  readonly playerPoints: number;
  readonly cpuPoints: number;
  /** フォールド決着時は相手の手札役を出さない（null） */
  readonly playerHand: HandEvaluation | null;
  readonly cpuHand: HandEvaluation | null;
  readonly totalRaises: number;
  readonly swapDeclared: Record<Seat, boolean>;
  readonly swapPenaltyAppliedTo: Seat | null;
  readonly summaryJa: string;
}

export interface RemainingCounts {
  readonly byNumber: Record<CardNumber, number>;
  readonly byColor: Record<CardColor, number>;
  readonly totalRemaining: number;
}
