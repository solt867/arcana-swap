export type ColoredSuit = 'red' | 'blue' | 'green' | 'yellow';
export type CardColor = ColoredSuit | 'colorless';

export const COLORED_SUITS: readonly ColoredSuit[] = [
  'red',
  'blue',
  'green',
  'yellow',
] as const;

export const CARD_COLORS: readonly CardColor[] = [
  'red',
  'blue',
  'green',
  'yellow',
  'colorless',
] as const;

export const COLORED_NUMBERS = [1, 2, 3, 4, 5, 6, 7] as const;
export const COLORLESS_NUMBERS = [0, 8] as const;
export const CARD_NUMBERS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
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

export type InitialPublicCount = 3 | 4 | 5;

export interface GameConfig {
  /** 初期共通公開札枚数（3/4/5、既定5） */
  initialPublicCount: InitialPublicCount;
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
  initialPublicCount: 5,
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

export type ColorStrengthMap = Record<CardColor, number>;

export interface ColorStrengthSummary {
  readonly counts: ColorStrengthMap;
  readonly maxStrength: number;
  readonly strongestColors: readonly ColoredSuit[];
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

export type SwapKind = 'none' | 'fake' | 'reserve' | 'public';

export interface PublicSwapEvent {
  readonly actor: Seat;
  readonly takenCard: Card;
  readonly placedCard: Card;
}

export interface SwapState {
  readonly reached: boolean;
  readonly declarations: Record<Seat, boolean | null>;
  readonly declarationsRevealed: boolean;
  /** 実行順（両者宣言時はラウンド先手→後手） */
  readonly executeOrder: readonly Seat[];
  /** 現在すり替えを実行すべきシート */
  readonly currentExecutor: Seat | null;
  readonly executed: Record<Seat, boolean>;
  /** 内部記録用（fake / reserve は相手・UI・CPU観測に絶対公開しない） */
  readonly swapKind: Record<Seat, SwapKind>;
  /** 内部互換フラグ（actualSwapped: reserve または public なら true, fake なら false, 未宣言は null） */
  readonly actualSwapped: Record<Seat, boolean | null>;
  /** 公開札との交換イベント（双方に公開される） */
  readonly publicSwapEvents: readonly PublicSwapEvent[];
}

export interface UsedCardRecord {
  readonly card: Card;
  readonly round: number;
  readonly owner: Seat;
  readonly wasRevealed: boolean;
}

export interface RoundResult {
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode;
  readonly target: number | null;
  readonly initialPublicCount: number;
  readonly finalPublicCount: number;
  readonly winner: Seat | 'tie';
  readonly endedByFold: boolean;
  readonly foldedBy: Seat | null;
  readonly basePot: number;
  readonly roleMultiplier: number;
  readonly colorBonusPoints: number;
  readonly colorBonusAwardedTo: Seat | null;
  readonly strongestColorsAtShowdown: readonly ColoredSuit[];
  readonly swapPenaltyPoints: number;
  readonly swapPenaltyAppliedTo: Seat | null;
  readonly playerPoints: number;
  readonly cpuPoints: number;
  readonly playerHand: HandEvaluation | null;
  readonly cpuHand: HandEvaluation | null;
  readonly playerColorStrengthSum: number | null;
  readonly cpuColorStrengthSum: number | null;
  readonly totalRaises: number;
  readonly swapReached: boolean;
  readonly swapDeclared: Record<Seat, boolean>;
  readonly swapKind: Record<Seat, SwapKind>;
  readonly actualSwapped: Record<Seat, boolean | null>;
  readonly publicSwapEvents: readonly PublicSwapEvent[];
  readonly postSwapFoldBy: Seat | null;
  readonly summaryJa: string;
}

export interface BattleLogEntry {
  readonly id: number;
  readonly round: number;
  readonly text: string;
  readonly kind: 'system' | 'reveal' | 'bet' | 'swap' | 'result';
}

export interface PlayerRoundData {
  /** 前ラウンドから持ち越した控え2枚（R1は空） */
  readonly carriedOver: readonly Card[];
  /** 配られた5枚（持ち越し2枚＋新規補充3枚、R1は新規5枚） */
  readonly dealtHand: readonly Card[];
  /** セットされた3枚: [0]=左(3番目公開/すり替え対象), [1]=中(2番目公開), [2]=右(1番目公開) */
  readonly slots: readonly [Card, Card, Card] | null;
  /** 秘密裏に保持している残り2枚（次ラウンドへ持ち越し） */
  readonly reserve: readonly Card[];
}

export interface RoundState {
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode | null;
  readonly modeChooser: Seat | null;
  /** ラウンド開始時の初期公開札から計算・固定された設定値 */
  readonly target: number | null;
  readonly initialPublicCount: number;
  readonly phase: RoundPhase;
  /** 現在の共通公開札（5→6→7→8と増加） */
  readonly publicCards: readonly Card[];
  /** 直近で追加・置かれた公開札のID（UI演出用） */
  readonly lastAddedPublicCardId: string | null;
  /** このラウンドの共通山札（内部管理、UI・CPU観測には枚数のみ公開） */
  readonly drawPile: readonly Card[];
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
  /** 試合内の使用済み札（サドンデス開始時にリセット） */
  readonly usedCards: readonly UsedCardRecord[];
  /** 次ラウンドへ持ち越す控え2枚ずつ */
  readonly carriedOverReserve: Record<Seat, readonly Card[]>;
  readonly currentRound: RoundState;
  readonly completedRounds: readonly RoundResult[];
  readonly logs: readonly BattleLogEntry[];
  readonly winner: Seat | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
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
  readonly roleMultiplier: number;
  readonly colorBonusPoints: number;
  readonly colorBonusAwardedTo: Seat | null;
  readonly strongestColorsAtShowdown: readonly ColoredSuit[];
  readonly swapPenaltyPoints: number;
  readonly swapPenaltyAppliedTo: Seat | null;
  readonly playerPoints: number;
  readonly cpuPoints: number;
  /** フォールド決着時は相手の手札役を出さない（null） */
  readonly playerHand: HandEvaluation | null;
  readonly cpuHand: HandEvaluation | null;
  readonly playerColorStrengthSum: number | null;
  readonly cpuColorStrengthSum: number | null;
  readonly totalRaises: number;
  readonly swapDeclared: Record<Seat, boolean>;
  readonly publicSwapEvents: readonly PublicSwapEvent[];
  readonly summaryJa: string;
}

/**
 * CPU・プレイヤーUIに渡すサニタイズ済み観測データ。
 * 相手の伏せ札・残り2枚・相手の控え交換/フリの区別・非公開使用済み札の中身は型レベルで存在しない。
 */
export interface SeatObservation {
  readonly seat: Seat;
  readonly round: number;
  readonly isSuddenDeath: boolean;
  readonly mode: RoundMode | null;
  readonly modeChooser: Seat | null;
  readonly target: number | null;
  readonly initialPublicCount: number;
  readonly phase: RoundPhase;
  readonly scores: Readonly<Record<Seat, number>>;
  readonly config: Readonly<GameConfig>;
  readonly publicCards: readonly Card[];
  readonly lastAddedPublicCardId: string | null;
  readonly drawPileCount: number;
  readonly colorStrength: ColorStrengthSummary;
  /** 観測可能な使用済み札（公開済み札＋自分が過去ラウンドで使用した札） */
  readonly visibleUsedCards: readonly Card[];
  /** 相手がフォールド等で非公開のまま除外した使用済み札の枚数 */
  readonly hiddenUsedCardCount: number;
  readonly ownCarriedOver: readonly Card[];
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
  readonly swapExecuteTurn: Seat | null;
  readonly ownSwapExecuted: boolean;
  readonly opponentSwapExecuted: boolean;
  readonly publicSwapEvents: readonly PublicSwapEvent[];
  readonly roundResult: SanitizedRoundResult | null;
}

export interface RemainingCounts {
  readonly byNumber: Record<CardNumber, number>;
  readonly byColor: Record<CardColor, number>;
  readonly totalRemaining: number;
}
