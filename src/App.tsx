import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  COLORED_SUITS,
  COLOR_LABELS_JA,
  DEFAULT_GAME_CONFIG,
  advanceToNextRound,
  applyBetAction,
  calculateColorStrength,
  calculateHandColorStrengthSum,
  calculateTargetValue,
  chooseRoundMode,
  clearMatchRecords,
  cpuChooseBetAction,
  cpuChooseR3Mode,
  cpuChooseSlots,
  cpuChooseSwapCard,
  cpuChooseSwapDeclaration,
  createMatch,
  createRng,
  createSeatObservation,
  evaluateHand,
  executeSwapChoice,
  formatCardJa,
  getAvailableBetActions,
  getAvailableModesForR3,
  hasStrongestColor,
  loadMatchRecords,
  matchStateToRecord,
  modeLabelJa,
  roundLabelJa,
  saveMatchRecord,
  setSeatCards,
  submitSwapDeclaration,
  type Card,
  type CpuDifficulty,
  type GameConfig,
  type MatchRecord,
  type MatchState,
  type RoundMode,
} from './engine';
import { ArcanaCard, ColorEmblem } from './components/ArcanaCard';
import {
  LogModal,
  RemainingModal,
  RulesModal,
  SettingsModal,
  StatsModal,
} from './components/Modals';

type ModalKind = 'rules' | 'remaining' | 'log' | 'settings' | 'stats' | null;

const DIFF_LABEL_JA: Record<CpuDifficulty, string> = {
  easy: 'よわい',
  normal: 'ふつう',
  hard: 'つよい',
};

export const App: React.FC = () => {
  const [config, setConfig] = useState<GameConfig>({ ...DEFAULT_GAME_CONFIG });
  const [match, setMatch] = useState<MatchState>(() => createMatch(DEFAULT_GAME_CONFIG));
  const [records, setRecords] = useState<MatchRecord[]>(() => loadMatchRecords());
  const [activeModal, setActiveModal] = useState<ModalKind>(null);
  const [showIntroBanner, setShowIntroBanner] = useState(true);

  // セットフェーズ中の仮スロット: [0]=左(3番目), [1]=中(2番目), [2]=右(1番目)
  const [draftSlots, setDraftSlots] = useState<[Card | null, Card | null, Card | null]>([
    null,
    null,
    null,
  ]);
  // すり替え実行中の選択候補ID
  const [swapSelectionId, setSwapSelectionId] = useState<string | null>(null);

  // 公開・交換アニメーション制御
  const prevRevealedRef = useRef<readonly [boolean, boolean, boolean]>([false, false, false]);
  const [justRevealedIdx, setJustRevealedIdx] = useState<number | null>(null);
  const [justSwapped, setJustSwapped] = useState(false);

  const savedMatchIdRef = useRef<string | null>(null);
  const cpuStepCounterRef = useRef(0);

  // プレイヤー向けのサニタイズ済みビュー（相手の伏せ札・控え・秘密交換・非公開使用済は存在しない）
  const obs = useMemo(() => createSeatObservation(match, 'player'), [match]);

  // ラウンド切替時に仮スロット等をリセット
  useEffect(() => {
    setDraftSlots([null, null, null]);
    setSwapSelectionId(null);
    prevRevealedRef.current = [false, false, false];
    setJustRevealedIdx(null);
    setJustSwapped(false);
  }, [match.matchId, obs.round]);

  // すり替えフェーズに入ったら初期選択をクリア
  useEffect(() => {
    if (obs.phase !== 'swap_execute') {
      setSwapSelectionId(null);
    }
  }, [obs.phase]);

  // カード公開アニメーション（新規公開されたスロットのみ）
  useEffect(() => {
    const prev = prevRevealedRef.current;
    let newlyOpened: number | null = null;
    for (let i = 0; i < 3; i++) {
      if (!prev[i] && obs.revealedSlots[i]) {
        newlyOpened = i;
      }
    }
    prevRevealedRef.current = obs.revealedSlots;
    if (newlyOpened !== null) {
      setJustRevealedIdx(newlyOpened);
      const timer = window.setTimeout(() => setJustRevealedIdx(null), 350);
      return () => window.clearTimeout(timer);
    }
  }, [obs.revealedSlots]);

  // 試合終了時のローカル自動保存
  useEffect(() => {
    if (
      match.currentRound.phase === 'match_end' &&
      match.winner &&
      savedMatchIdRef.current !== match.matchId
    ) {
      savedMatchIdRef.current = match.matchId;
      const rec = matchStateToRecord(match);
      setRecords(saveMatchRecord(rec));
    }
  }, [match]);

  // CPUの自動進行（R3モード選択・ベット手番・すり替え実行［先手→後手順］）
  useEffect(() => {
    const phase = match.currentRound.phase;
    const isCpuModeSelect =
      phase === 'mode_select' && match.currentRound.modeChooser === 'cpu';
    const isCpuBetTurn =
      (phase === 'bet_1' || phase === 'bet_2' || phase === 'bet_3') &&
      match.currentRound.betting?.currentTurn === 'cpu';
    const isCpuSwapExec =
      phase === 'swap_execute' && match.currentRound.swap.currentExecutor === 'cpu';

    if (!isCpuModeSelect && !isCpuBetTurn && !isCpuSwapExec) return;

    const timer = window.setTimeout(() => {
      cpuStepCounterRef.current += 1;
      const stepRng = createRng(
        `${match.seed}::cpu-r${match.currentRound.round}-s${cpuStepCounterRef.current}`,
      );
      setMatch((curr) => {
        const cPhase = curr.currentRound.phase;
        if (cPhase === 'mode_select' && curr.currentRound.modeChooser === 'cpu') {
          const cpuObs = createSeatObservation(curr, 'cpu');
          const mode = cpuChooseR3Mode(cpuObs, stepRng, curr.config.cpuDifficulty);
          return chooseRoundMode(curr, 'cpu', mode);
        }
        if (
          (cPhase === 'bet_1' || cPhase === 'bet_2' || cPhase === 'bet_3') &&
          curr.currentRound.betting?.currentTurn === 'cpu'
        ) {
          const cpuObs = createSeatObservation(curr, 'cpu');
          const allowed = getAvailableBetActions(curr, 'cpu');
          if (allowed.length === 0) return curr;
          const act = cpuChooseBetAction(
            cpuObs,
            allowed,
            stepRng,
            curr.config.cpuDifficulty,
          );
          return applyBetAction(curr, 'cpu', act);
        }
        if (
          cPhase === 'swap_execute' &&
          curr.currentRound.swap.currentExecutor === 'cpu'
        ) {
          const cpuObs = createSeatObservation(curr, 'cpu');
          const cardId = cpuChooseSwapCard(
            cpuObs,
            stepRng,
            curr.config.cpuDifficulty,
          );
          return executeSwapChoice(curr, 'cpu', cardId);
        }
        return curr;
      });
    }, 360);

    return () => window.clearTimeout(timer);
  }, [match]);

  const startNewMatch = (nextConfig?: GameConfig) => {
    const cfg = nextConfig ?? { ...config, seed: '' };
    setConfig(cfg);
    setShowIntroBanner(true);
    savedMatchIdRef.current = null;
    cpuStepCounterRef.current = 0;
    setMatch(createMatch(cfg));
  };

  // セットフェーズ: 右(2) → 中(1) → 左(0) の順で空きスロットを埋める
  const nextFillSlotIdx: number | null =
    draftSlots[2] === null
      ? 2
      : draftSlots[1] === null
        ? 1
        : draftSlots[0] === null
          ? 0
          : null;

  const handleToggleHandCard = (card: Card) => {
    if (obs.phase !== 'set_cards') return;
    const existingIdx = draftSlots.findIndex((c) => c?.id === card.id);
    if (existingIdx !== -1) {
      const next: [Card | null, Card | null, Card | null] = [...draftSlots];
      next[existingIdx] = null;
      setDraftSlots(next);
      return;
    }
    if (nextFillSlotIdx === null) return;
    const next: [Card | null, Card | null, Card | null] = [...draftSlots];
    next[nextFillSlotIdx] = card;
    setDraftSlots(next);
  };

  const handleClearSlot = (slotIdx: 0 | 1 | 2) => {
    if (obs.phase !== 'set_cards') return;
    const next: [Card | null, Card | null, Card | null] = [...draftSlots];
    next[slotIdx] = null;
    setDraftSlots(next);
  };

  const handleAutoPick = () => {
    if (obs.phase !== 'set_cards') return;
    const rng = createRng(`${match.seed}::hint-r${obs.round}`);
    const ids = cpuChooseSlots(obs, rng, 'hard');
    const byId = new Map(obs.ownDealtHand.map((c) => [c.id, c]));
    setDraftSlots([
      byId.get(ids[0]) ?? null,
      byId.get(ids[1]) ?? null,
      byId.get(ids[2]) ?? null,
    ]);
  };

  const handleConfirmSlots = () => {
    if (!draftSlots[0] || !draftSlots[1] || !draftSlots[2]) return;
    setShowIntroBanner(false);
    const playerIds: [string, string, string] = [
      draftSlots[0].id,
      draftSlots[1].id,
      draftSlots[2].id,
    ];
    setMatch((curr) => {
      const cpuObs = createSeatObservation(curr, 'cpu');
      const cpuRng = createRng(`${curr.seed}::cpu-set-r${curr.currentRound.round}`);
      const cpuIds = cpuChooseSlots(cpuObs, cpuRng, curr.config.cpuDifficulty);
      let next = setSeatCards(curr, 'player', playerIds);
      next = setSeatCards(next, 'cpu', cpuIds);
      return next;
    });
  };

  const handleChooseMode = (mode: RoundMode) => {
    setMatch((curr) => chooseRoundMode(curr, 'player', mode));
  };

  const handleBet = (action: 'check' | 'raise' | 'call' | 'fold') => {
    setMatch((curr) => applyBetAction(curr, 'player', action));
  };

  const handleSwapDeclare = (declareSwap: boolean) => {
    setMatch((curr) => {
      const cpuObs = createSeatObservation(curr, 'cpu');
      const cpuRng = createRng(`${curr.seed}::cpu-swapdec-r${curr.currentRound.round}`);
      const cpuDec = cpuChooseSwapDeclaration(
        cpuObs,
        cpuRng,
        curr.config.cpuDifficulty,
      );
      let next = submitSwapDeclaration(curr, 'player', declareSwap);
      next = submitSwapDeclaration(next, 'cpu', cpuDec);
      return next;
    });
  };

  const handleSwapConfirm = () => {
    if (!swapSelectionId) return;
    const chosenId = swapSelectionId;
    setSwapSelectionId(null);
    setJustSwapped(true);
    window.setTimeout(() => setJustSwapped(false), 350);
    setMatch((curr) => executeSwapChoice(curr, 'player', chosenId));
  };

  const handleNextRound = () => {
    setMatch((curr) => advanceToNextRound(curr));
  };

  const isPlayerSwapTurn =
    obs.phase === 'swap_execute' && obs.swapExecuteTurn === 'player';

  const strongestSet = useMemo(
    () => new Set<string>(obs.colorStrength.strongestColors),
    [obs.colorStrength.strongestColors],
  );

  const carriedIdSet = useMemo(
    () => new Set(obs.ownCarriedOver.map((c) => c.id)),
    [obs.ownCarriedOver],
  );

  // プレイヤーの現在3枚の役・色強さプレビュー
  const playerPreview = useMemo(() => {
    const trio: readonly [Card, Card, Card] | null = obs.ownSlots
      ? obs.ownSlots
      : draftSlots[0] && draftSlots[1] && draftSlots[2]
        ? [draftSlots[0], draftSlots[1], draftSlots[2]]
        : null;
    if (!trio) return null;
    return {
      eval: evaluateHand(trio),
      colorSum: calculateHandColorStrengthSum(trio, obs.colorStrength),
      hasStrongest: hasStrongestColor(trio, obs.colorStrength),
    };
  }, [obs.ownSlots, draftSlots, obs.colorStrength]);

  // すり替え候補のプレビュー説明
  const swapPreviewText = useMemo(() => {
    if (!isPlayerSwapTurn || !obs.ownSlots || !swapSelectionId) return null;
    const oldLeft = obs.ownSlots[0];
    if (swapSelectionId === oldLeft.id) {
      return `フリ（元の左札 ${formatCardJa(oldLeft)} のまま・非公開）`;
    }
    const res = obs.ownReserve.find((c) => c.id === swapSelectionId);
    if (res) {
      return `控えと秘密交換：${formatCardJa(res)} を左へ（相手には非公開・控え2枚維持）`;
    }
    const pub = obs.publicCards.find((c) => c.id === swapSelectionId);
    if (pub) {
      const nextPub = obs.publicCards.map((c) => (c.id === pub.id ? oldLeft : c));
      const nextStr = calculateColorStrength(nextPub);
      const nextStrongest =
        nextStr.strongestColors.length > 0
          ? nextStr.strongestColors.map((c) => COLOR_LABELS_JA[c]).join('・')
          : 'なし';
      return `公開札と交換：${formatCardJa(pub)} を取り ${formatCardJa(oldLeft)} を公開へ（交換後の最強色：${nextStrongest}）`;
    }
    return null;
  }, [isPlayerSwapTurn, obs.ownSlots, obs.ownReserve, obs.publicCards, swapSelectionId]);

  const availableBetActions = useMemo(
    () => getAvailableBetActions(match, 'player'),
    [match],
  );

  const previewTarget = useMemo(
    () => calculateTargetValue(obs.publicCards),
    [obs.publicCards],
  );

  const rLabel = roundLabelJa(obs.round, obs.isSuddenDeath);
  const lastLog = match.logs[match.logs.length - 1]?.text ?? '';
  const totalUsedCount = obs.visibleUsedCards.length + obs.hiddenUsedCardCount;
  const maxPublicInRound = obs.initialPublicCount + 3;

  const guideText = useMemo(() => {
    switch (obs.phase) {
      case 'mode_select':
        return obs.modeChooser === 'player'
          ? `R3の勝利条件を選んでください（手札5枚・初期公開${obs.publicCards.length}枚を確認できます）`
          : 'CPUがR3の勝利条件を選択中…';
      case 'set_cards': {
        if (nextFillSlotIdx === 2) {
          return '手札5枚から【①右：最初に公開する札】をタップ（残る2枚は次Rへ持ち越し）';
        }
        if (nextFillSlotIdx === 1) {
          return '次に【②中：2番目に公開する札】をタップしてください';
        }
        if (nextFillSlotIdx === 0) {
          return '最後に【③左：伏せ札（すり替え枠）】をタップしてください';
        }
        return '3枚セット完了！「この3枚で決定」で1枚目公開＋新公開札追加へ進みます';
      }
      case 'bet_1':
      case 'bet_2':
      case 'bet_3': {
        if (obs.betting?.currentTurn !== 'player') {
          return 'CPUが思考中…';
        }
        if (obs.betting.facingRaise) {
          return `CPUがレイズ（勝負pt ${obs.currentPot}）。コール・リレイズ・フォールドを選択`;
        }
        return obs.phase === 'bet_3'
          ? '最終ベット：チェック（勝負へ）またはレイズ（+1pt）を選択'
          : 'あなたの番：チェック または レイズ（+1pt）を選択';
      }
      case 'swap_declare':
        return `すり替えタイム：控え2枚・フリ・公開札交換のいずれかを狙うなら宣言（敗北時+${obs.config.swapPenalty}pt）`;
      case 'swap_execute':
        if (isPlayerSwapTurn) {
          return '左札にする1枚を選択（下の候補 または 中央の共通公開札をタップ）';
        }
        return 'CPUがすり替えを実行中（先手→後手順）…';
      case 'round_end':
        return 'ラウンド終了。結果を確認して次のラウンドへ進んでください';
      case 'match_end':
        return match.winner === 'player'
          ? 'あなたの勝利です！試遊記録を自動保存しました'
          : 'CPUの勝利です。再戦や試遊記録の集計を確認できます';
    }
  }, [obs, nextFillSlotIdx, isPlayerSwapTurn, match.winner]);

  const draftIdSet = useMemo(
    () => new Set(draftSlots.filter((c): c is Card => c !== null).map((c) => c.id)),
    [draftSlots],
  );

  const strongestLabel =
    obs.colorStrength.strongestColors.length > 0
      ? obs.colorStrength.strongestColors.map((c) => COLOR_LABELS_JA[c]).join('・')
      : 'なし';

  return (
    <div className="app-shell">
      {/* ===== Top Compact Header ===== */}
      <header className="top-bar">
        <div className="top-left">
          <span className="round-badge">{rLabel}</span>
          <span className="mode-pill">
            {obs.mode ? modeLabelJa(obs.mode) : 'R3 モード選択'}
            {obs.mode === 'target' && obs.target !== null && (
              <span className="target-highlight">設定値 {obs.target}</span>
            )}
          </span>
          <span className="score-pill" aria-label="現在スコア">
            <span className="score-player">あなた {obs.scores.player}pt</span>
            <span className="score-sep">vs</span>
            <span className="score-cpu">CPU {obs.scores.cpu}pt</span>
          </span>
        </div>

        <nav className="nav-actions" aria-label="メニュー">
          <button type="button" className="nav-btn" onClick={() => setActiveModal('rules')}>
            ルール
          </button>
          <button type="button" className="nav-btn" onClick={() => setActiveModal('remaining')}>
            残数・使用済
          </button>
          <button type="button" className="nav-btn" onClick={() => setActiveModal('log')}>
            ログ
          </button>
          <button type="button" className="nav-btn" onClick={() => setActiveModal('stats')}>
            統計・1000戦
          </button>
          <button type="button" className="nav-btn" onClick={() => setActiveModal('settings')}>
            設定
          </button>
          <button
            type="button"
            className="nav-btn nav-btn-accent"
            onClick={() => startNewMatch()}
          >
            再戦
          </button>
        </nav>
      </header>

      {/* ===== R1 New Rule Intro Banner (Carryover & Used Cards) ===== */}
      {showIntroBanner && obs.round === 1 && obs.phase === 'set_cards' && (
        <div className="intro-banner" role="region" aria-label="30枚版ルール案内">
          <span className="intro-banner-text">
            <strong>【30枚版】</strong>
            4色1〜7＋無色0/8。<strong>セットした3枚は試合中使用済み</strong>となり再配布されず、
            <strong>使わなかった控え2枚は次Rへ持ち越し</strong>（SDで使用済みリセット）。
            公開ごとに共通公開札が1枚増え、<strong>最強色を含む勝者は倍率後+1pt</strong>！
          </span>
          <button
            type="button"
            className="intro-close-btn"
            onClick={() => setShowIntroBanner(false)}
          >
            OK
          </button>
        </div>
      )}

      {/* ===== Main RPG Card Table ===== */}
      <main className="table-arena">
        {/* --- Opponent (CPU) 3 Slots --- */}
        <section className="seat-zone" aria-label="CPUの盤面">
          <div className="seat-header">
            <span className="seat-name">
              CPU
              <span className="diff-tag">{DIFF_LABEL_JA[obs.config.cpuDifficulty]}</span>
            </span>
            <div className="seat-badges">
              {obs.publicSwapEvents
                .filter((ev) => ev.actor === 'cpu')
                .map((ev, i) => (
                  <span key={i} className="pub-swap-pill">
                    公開交換：{formatCardJa(ev.takenCard)}取得
                  </span>
                ))}
              {obs.swapDeclarationsRevealed && obs.opponentSwapDeclared !== null && (
                <span
                  className={`swap-badge ${
                    obs.opponentSwapDeclared ? 'swap-badge-yes' : 'swap-badge-no'
                  }`}
                >
                  {obs.opponentSwapDeclared ? 'すり替え宣言' : '宣言なし'}
                </span>
              )}
              {obs.roundResult && !obs.roundResult.endedByFold && obs.roundResult.cpuHand && (
                <span className="hand-eval-tag">
                  合計 {obs.roundResult.cpuHand.sum}
                  {obs.roundResult.cpuHand.rank !== 'none'
                    ? `・${obs.roundResult.cpuHand.labelJa}`
                    : ''}
                  {obs.roundResult.cpuColorStrengthSum !== null
                    ? ` (色${obs.roundResult.cpuColorStrengthSum})`
                    : ''}
                </span>
              )}
            </div>
          </div>

          <div className="slots-row">
            {([0, 1, 2] as const).map((idx) => {
              const orderText = idx === 2 ? '①右' : idx === 1 ? '②中' : '③左(伏)';
              const visibleCard = obs.opponentVisibleSlots[idx];
              const anim =
                justRevealedIdx === idx && visibleCard !== null
                  ? 'reveal'
                  : idx === 0 &&
                      obs.opponentSwapDeclared &&
                      obs.phase === 'bet_3' &&
                      justSwapped
                    ? 'swap'
                    : 'none';
              return (
                <div key={idx} className="slot-col">
                  <span className="slot-label">{orderText}</span>
                  <ArcanaCard
                    card={visibleCard}
                    orderBadge={idx === 2 ? '1st' : idx === 1 ? '2nd' : '3rd'}
                    isStrongest={visibleCard !== null && strongestSet.has(visibleCard.color)}
                    animation={anim}
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* --- Center Pot, Color Strength & Progressive Public Cards --- */}
        <section
          className={`center-strip ${isPlayerSwapTurn ? 'center-strip-swap-active' : ''}`}
          aria-label="勝負ポイント・色の強さ・共通公開札"
        >
          <div className="pot-row">
            <div className="pot-box">
              <span className="pot-label">勝負pt</span>
              <span className="pot-value">{obs.currentPot}pt</span>
            </div>
            <div className="pot-meta">
              <span>公開 {obs.revealedCount}/3</span>
              <span>レイズ +{obs.totalRaises}</span>
              <span>山札 {obs.drawPileCount}</span>
              <span>使用済 {totalUsedCount}</span>
            </div>
          </div>

          {/* Color Strength Bar */}
          <div className="color-strength-bar" aria-label="色の強さ">
            <div className="strength-chips">
              {COLORED_SUITS.map((suit) => {
                const count = obs.colorStrength.counts[suit];
                const isTop = strongestSet.has(suit);
                return (
                  <span
                    key={suit}
                    className={`strength-chip chip-${suit} ${isTop ? 'strength-top' : ''}`}
                  >
                    <ColorEmblem color={suit} className="strength-emblem" />
                    <span>{COLOR_LABELS_JA[suit]}</span>
                    <strong>{count}</strong>
                  </span>
                );
              })}
            </div>
            <span className="strongest-badge">
              最強色：{strongestLabel}
              {obs.colorStrength.strongestColors.length > 0 ? ' (+1pt)' : ''}
            </span>
          </div>

          {/* Progressive Public Cards Strip (clickable during swap_execute!) */}
          <div className="public-strip">
            <span className="public-strip-label">
              公開 {obs.publicCards.length}/{maxPublicInRound}
            </span>
            <div className="public-cards-grid" aria-label="共通公開札">
              {obs.publicCards.map((c) => {
                const isNew = c.id === obs.lastAddedPublicCardId;
                const isPicked = isPlayerSwapTurn && swapSelectionId === c.id;
                const cls = `mini-pub-card card-${c.color} ${isNew ? 'mini-pub-new' : ''} ${
                  isPlayerSwapTurn ? 'mini-pub-selectable' : ''
                } ${isPicked ? 'mini-pub-selected' : ''}`;
                if (isPlayerSwapTurn) {
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={cls}
                      onClick={() => setSwapSelectionId(c.id)}
                      aria-label={`公開札 ${formatCardJa(c)} と交換`}
                    >
                      {isNew && <span className="mini-new-dot">NEW</span>}
                      <ColorEmblem color={c.color} className="mini-pub-emblem" />
                      <span>{c.number}</span>
                    </button>
                  );
                }
                return (
                  <div
                    key={c.id}
                    className={cls}
                    title={`共通公開札: ${formatCardJa(c)}`}
                  >
                    {isNew && <span className="mini-new-dot">NEW</span>}
                    <ColorEmblem color={c.color} className="mini-pub-emblem" />
                    <span>{c.number}</span>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="public-detail-btn"
              onClick={() => setActiveModal('remaining')}
            >
              残数
            </button>
          </div>
        </section>

        {/* --- Player 3 Slots + Reserve --- */}
        <section className="seat-zone" aria-label="あなたの盤面">
          <div className="seat-header">
            <span className="seat-name">あなた</span>
            <div className="seat-badges">
              {obs.swapDeclarationsRevealed && obs.ownSwapDeclared !== null && (
                <span
                  className={`swap-badge ${
                    obs.ownSwapDeclared ? 'swap-badge-yes' : 'swap-badge-no'
                  }`}
                >
                  {obs.ownSwapDeclared ? 'すり替え宣言' : '宣言なし'}
                </span>
              )}
              {playerPreview && (
                <span className="hand-eval-tag">
                  合計 {playerPreview.eval.sum}
                  {playerPreview.eval.rank !== 'none'
                    ? `・${playerPreview.eval.labelJa} ×${playerPreview.eval.multiplier}`
                    : ''}
                  {` (色${playerPreview.colorSum})`}
                  {playerPreview.hasStrongest ? ' ★+1pt' : ''}
                </span>
              )}
            </div>
          </div>

          <div className="player-board-wrap">
            <div className="slots-row">
              {([0, 1, 2] as const).map((idx) => {
                const orderText = idx === 2 ? '①右(先)' : idx === 1 ? '②中' : '③左(最後)';
                const card = obs.ownSlots ? obs.ownSlots[idx] : draftSlots[idx];
                const isNextFill = obs.phase === 'set_cards' && nextFillSlotIdx === idx;
                const anim =
                  justRevealedIdx === idx && card !== null
                    ? 'reveal'
                    : idx === 0 && justSwapped
                      ? 'swap'
                      : 'none';

                return (
                  <div key={idx} className="slot-col">
                    <span
                      className={`slot-label ${isNextFill ? 'slot-label-active' : ''}`}
                    >
                      {orderText}
                    </span>
                    {card ? (
                      <ArcanaCard
                        card={card}
                        orderBadge={idx === 2 ? '1st' : idx === 1 ? '2nd' : '3rd'}
                        isStrongest={strongestSet.has(card.color)}
                        animation={anim}
                        onClick={
                          obs.phase === 'set_cards'
                            ? () => handleClearSlot(idx)
                            : undefined
                        }
                      />
                    ) : (
                      <div
                        className={`slot-empty ${isNextFill ? 'slot-empty-next' : ''}`}
                      >
                        <span>{idx === 2 ? '1st' : idx === 1 ? '2nd' : '3rd'}</span>
                        <span>{isNextFill ? '次を選択' : '未セット'}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {obs.ownSlots && obs.ownReserve.length > 0 && (
              <div className="reserve-box" aria-label="あなたの控え2枚">
                <span className="reserve-title">控え（次R持越）</span>
                <div className="reserve-cards">
                  {obs.ownReserve.map((c) => (
                    <ArcanaCard
                      key={c.id}
                      card={c}
                      size="sm"
                      isStrongest={strongestSet.has(c.color)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      </main>

      {/* ===== Bottom Action Dock ===== */}
      <footer className="action-dock" aria-label="操作パネル">
        <div className="guide-bar">
          <span>{guideText}</span>
          <span className="guide-sub">{lastLog}</span>
        </div>

        {/* R3 Mode Selection */}
        {obs.phase === 'mode_select' && obs.modeChooser === 'player' && (
          <>
            <div className="hand-picker-row">
              {obs.ownDealtHand.map((card) => (
                <ArcanaCard
                  key={card.id}
                  card={card}
                  size="sm"
                  isCarried={carriedIdSet.has(card.id)}
                  isStrongest={strongestSet.has(card.color)}
                />
              ))}
            </div>
            <div className="btn-row">
              {getAvailableModesForR3(obs.config).map((m) => (
                <button
                  key={m}
                  type="button"
                  className="action-btn btn-gold"
                  onClick={() => handleChooseMode(m)}
                >
                  {modeLabelJa(m)}
                  {m === 'target' ? `（設定値 ${previewTarget}）` : ''}
                </button>
              ))}
            </div>
          </>
        )}

        {/* Set Cards Phase */}
        {obs.phase === 'set_cards' && (
          <>
            <div className="hand-picker-row" aria-label="手札5枚">
              {obs.ownDealtHand.map((card) => (
                <ArcanaCard
                  key={card.id}
                  card={card}
                  size="sm"
                  selected={draftIdSet.has(card.id)}
                  isCarried={carriedIdSet.has(card.id)}
                  isStrongest={strongestSet.has(card.color)}
                  onClick={() => handleToggleHandCard(card)}
                />
              ))}
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="action-btn btn-secondary"
                onClick={handleAutoPick}
              >
                おすすめ順
              </button>
              <button
                type="button"
                className="action-btn btn-gold"
                disabled={!draftSlots[0] || !draftSlots[1] || !draftSlots[2]}
                onClick={handleConfirmSlots}
              >
                この3枚で決定
              </button>
            </div>
          </>
        )}

        {/* Betting Phase */}
        {(obs.phase === 'bet_1' || obs.phase === 'bet_2' || obs.phase === 'bet_3') &&
          obs.betting?.currentTurn === 'player' && (
            <div className="btn-row">
              {availableBetActions.includes('check') && (
                <button
                  type="button"
                  className="action-btn btn-check"
                  onClick={() => handleBet('check')}
                >
                  チェック
                </button>
              )}
              {availableBetActions.includes('call') && (
                <button
                  type="button"
                  className="action-btn btn-call"
                  onClick={() => handleBet('call')}
                >
                  コール（{obs.currentPot}pt）
                </button>
              )}
              {availableBetActions.includes('raise') && (
                <button
                  type="button"
                  className="action-btn btn-raise"
                  onClick={() => handleBet('raise')}
                >
                  {obs.betting.facingRaise ? 'リレイズ' : 'レイズ'}（+1pt →{' '}
                  {obs.currentPot + 1}pt）
                </button>
              )}
              {availableBetActions.includes('fold') && (
                <button
                  type="button"
                  className="action-btn btn-fold"
                  onClick={() => handleBet('fold')}
                >
                  フォールド
                </button>
              )}
            </div>
          )}

        {/* Swap Declare Phase */}
        {obs.phase === 'swap_declare' && obs.ownSwapDeclared === null && (
          <div className="btn-row">
            <button
              type="button"
              className="action-btn btn-swap"
              onClick={() => handleSwapDeclare(true)}
            >
              すり替えを宣言する（負けると+{obs.config.swapPenalty}pt）
            </button>
            <button
              type="button"
              className="action-btn btn-secondary"
              onClick={() => handleSwapDeclare(false)}
            >
              宣言しない
            </button>
          </div>
        )}

        {/* Swap Execute Phase (Fake / Reserve / Public Swap) */}
        {isPlayerSwapTurn && obs.ownSlots && (
          <div className="swap-exec-dock">
            <div className="swap-candidates-row">
              <div className="swap-group">
                <span className="swap-group-label">元の左札（フリ）</span>
                <ArcanaCard
                  card={obs.ownSlots[0]}
                  size="sm"
                  selected={swapSelectionId === obs.ownSlots[0].id}
                  onClick={() => setSwapSelectionId(obs.ownSlots![0].id)}
                />
              </div>
              <div className="swap-group">
                <span className="swap-group-label">控えと秘密交換</span>
                <div className="swap-group-cards">
                  {obs.ownReserve.map((c) => (
                    <ArcanaCard
                      key={c.id}
                      card={c}
                      size="sm"
                      selected={swapSelectionId === c.id}
                      onClick={() => setSwapSelectionId(c.id)}
                    />
                  ))}
                </div>
              </div>
              <div className="swap-group swap-group-pub-hint">
                <span className="swap-group-label">公開札と交換</span>
                <span className="swap-pub-tip">
                  中央の共通公開札（{obs.publicCards.length}枚）からタップで選択可
                </span>
              </div>
            </div>
            <div className="swap-confirm-row">
              <span className="swap-preview-text">
                {swapPreviewText ?? '交換先（またはフリ）を選んでください'}
              </span>
              <button
                type="button"
                className="action-btn btn-swap"
                disabled={!swapSelectionId}
                onClick={handleSwapConfirm}
              >
                この選択で確定
              </button>
            </div>
          </div>
        )}

        {/* Round End / Match End */}
        {(obs.phase === 'round_end' || obs.phase === 'match_end') && obs.roundResult && (
          <div className="result-banner">
            <div className="result-text-wrap">
              <div className="result-headline">{obs.roundResult.summaryJa}</div>
              <div className="result-breakdown">
                <span>基本 {obs.roundResult.basePot}pt</span>
                {obs.roundResult.roleMultiplier > 1 && (
                  <span>役倍率 ×{obs.roundResult.roleMultiplier}</span>
                )}
                {obs.roundResult.colorBonusPoints > 0 && (
                  <span className="breakdown-bonus">
                    最強色ボーナス +{obs.roundResult.colorBonusPoints}pt
                  </span>
                )}
                {obs.roundResult.swapPenaltyPoints > 0 && (
                  <span className="breakdown-penalty">
                    すり替えペナルティ +{obs.roundResult.swapPenaltyPoints}pt
                  </span>
                )}
              </div>
            </div>
            <div className="btn-row">
              {obs.phase === 'round_end' ? (
                <button
                  type="button"
                  className="action-btn btn-gold"
                  onClick={handleNextRound}
                >
                  {obs.round >= 3 ? 'サドンデスへ進む' : `R${obs.round + 1}へ進む`}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="action-btn btn-gold"
                    onClick={() => startNewMatch()}
                  >
                    もう一度対戦する
                  </button>
                  <button
                    type="button"
                    className="action-btn btn-secondary"
                    onClick={() => setActiveModal('stats')}
                  >
                    試遊記録・統計を見る
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </footer>

      {/* ===== Modals ===== */}
      {activeModal === 'rules' && (
        <RulesModal onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'remaining' && (
        <RemainingModal obs={obs} onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'log' && (
        <LogModal logs={match.logs} onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'settings' && (
        <SettingsModal
          config={config}
          seedInput={config.seed}
          onApply={(partial, seed) => {
            startNewMatch({
              ...config,
              ...partial,
              seed,
            });
          }}
          onClose={() => setActiveModal(null)}
        />
      )}
      {activeModal === 'stats' && (
        <StatsModal
          records={records}
          config={config}
          onClearRecords={() => {
            clearMatchRecords();
            setRecords([]);
          }}
          onClose={() => setActiveModal(null)}
        />
      )}
    </div>
  );
};

export default App;
