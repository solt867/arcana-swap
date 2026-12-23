import React, { useMemo, useState } from 'react';
import {
  CARD_COLORS,
  CARD_NUMBERS,
  COLOR_LABELS_JA,
  HAND_RANK_INFO,
  aggregateRecords,
  calculateRemainingCounts,
  exportRecordsToCsv,
  simulateCpuMatches,
  type AggregatedStats,
  type BattleLogEntry,
  type CpuDifficulty,
  type GameConfig,
  type InitialPublicCount,
  type MatchRecord,
  type RoundBucketKey,
  type SeatObservation,
  type SimulationReport,
  type TiePayoutMode,
} from '../engine';
import { ArcanaCard, ColorEmblem } from './ArcanaCard';

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close" onClick={onClose}>
            閉じる
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function downloadCsv(filename: string, csvText: string) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const RulesModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  return (
    <ModalFrame title="ルール・役一覧（30枚版）" onClose={onClose}>
      <div>
        <h3 className="section-title">役一覧（3枚で判定）</h3>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>役</th>
                <th>倍率</th>
                <th>条件</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  'straight_flush',
                  'three_of_a_kind',
                  'flush',
                  'straight',
                  'none',
                ] as const
              ).map((rank) => {
                const info = HAND_RANK_INFO[rank];
                return (
                  <tr key={rank}>
                    <td>
                      <strong>{info.labelJa}</strong>
                    </td>
                    <td>
                      {info.isAbsolute
                        ? `絶対勝利 ×${info.multiplier}`
                        : `×${info.multiplier}`}
                    </td>
                    <td>{info.descriptionJa}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h3 className="section-title">30枚デッキと無色 0・8</h3>
        <ul className="rule-list">
          <li>
            <strong>全30枚構成</strong>：赤・青・緑・黄の各1〜7（28枚）＋<strong>無色の0と8</strong>（各1枚）。
          </li>
          <li>
            無色（0・8）は<strong>通常合計</strong>と<strong>連続ストレート</strong>（0-1-2、6-7-8を含む）には使えますが、フラッシュ・色の強さ・最強色ボーナスには寄与しません。スリーカードは1〜7で成立します。
          </li>
        </ul>
      </div>

      <div>
        <h3 className="section-title">段階的公開札と持ち越し・使用済み札</h3>
        <ul className="rule-list">
          <li>
            <strong>段階的公開札</strong>：ラウンド開始時に共通公開札を既定5枚（設定で3/4/5枚）出し、右→中→左の同時公開ごとに共通山札から<strong>1枚追加</strong>されます（5→6→7→8枚）。
          </li>
          <li>
            <strong>手札の温存と使用済み札</strong>：ラウンド終了時、セットした3枚は両者分とも試合内の<strong>使用済み札</strong>として除外（途中フォールドの未公開札も非公開のまま除外）。使わなかった<strong>控え2枚は次ラウンドへ持ち越し</strong>、3枚だけ補充します。
          </li>
          <li>
            <strong>サドンデス</strong>：3ラウンド終了時に同点なら突入。使用済み札を山札へ戻してリセットし、控え2枚ずつは温存したまま設定値勝負（最低2pt）を行います。
          </li>
        </ul>
      </div>

      <div>
        <h3 className="section-title">色の強さ・最強色ボーナス・設定値</h3>
        <ul className="rule-list">
          <li>
            <strong>色の強さ</strong>：現在の共通公開札に出ている各色の枚数＝その色の強さ（無色は常に0）。公開札が増える・公開交換されるたびにリアルタイム更新されます。
          </li>
          <li>
            <strong>最強色ボーナス（+1pt）</strong>：ショーダウン時、最強色（同率含む）を1枚以上持つ勝者に<strong>役倍率適用後 +1pt</strong>（最大1点・フォールド勝ちでは加算なし）。
          </li>
          <li>
            <strong>同点時の優先順位</strong>：通常合計勝負で同合計、設定値勝負で同距離かつ超過/非超過も同じ、または同種絶対役・同合計のときは、<strong>3枚の色の強さ合計が大きい方</strong>を優先（次に最大札比較、まだ同じなら引き分け）。
          </li>
          <li>
            <strong>設定値（R2・設定値モード）</strong>：ラウンド開始時の初期公開札から <code>round(合計×3÷初期公開枚数)</code> で決定・固定され、後から増える公開札では変化しません。
          </li>
        </ul>
      </div>

      <div>
        <h3 className="section-title">すり替え（控え交換・フリ・公開札交換）</h3>
        <ul className="rule-list">
          <li>
            2枚目公開後のベット終了後、両者は秘密裏に「宣言する／しない」を確定し同時公開。宣言側が敗北・フォールドすると相手に<strong>倍率後 +1pt</strong>。
          </li>
          <li>
            宣言者は左の伏せ札について①<strong>元の左札（フリ）</strong>、②<strong>控え2枚との秘密交換</strong>（相手には非公開・控え2枚維持）、③<strong>共通公開札1枚との公開交換</strong>（旧左を公開札へ置き、移動カードと色強さ変化を双方に公開）から選べます。
          </li>
          <li>
            両者が宣言した場合はラウンド先手→後手の順で実行し、カード重複は発生しません。
          </li>
        </ul>
      </div>
    </ModalFrame>
  );
};

export const RemainingModal: React.FC<{
  obs: SeatObservation;
  onClose: () => void;
}> = ({ obs, onClose }) => {
  const knownCards = useMemo(() => {
    const list = [...obs.publicCards, ...obs.visibleUsedCards];
    if (obs.ownSlots) {
      list.push(...obs.ownSlots, ...obs.ownReserve);
    } else {
      list.push(...obs.ownDealtHand);
    }
    for (const c of obs.opponentVisibleSlots) {
      if (c) list.push(c);
    }
    return list;
  }, [obs]);

  const counts = useMemo(() => calculateRemainingCounts(knownCards), [knownCards]);

  return (
    <ModalFrame title="残り札・公開札・使用済み札（全30枚）" onClose={onClose}>
      <p className="hint-text">
        共通公開札（{obs.publicCards.length}枚）・自分の手札（5枚）・相手の公開済み札・観測可能な使用済み札（{obs.visibleUsedCards.length}枚）を除いた未確認札の残り枚数です。
        {obs.hiddenUsedCardCount > 0 && (
          <>
            {' '}
            ※この中に相手が途中フォールドで非公開除外した使用済み札（<strong>{obs.hiddenUsedCardCount}枚</strong>）が含まれます。
          </>
        )}
      </p>

      <div>
        <h3 className="section-title">
          色別の残り枚数（未確認 計{counts.totalRemaining}枚 ／ 共通山札 {obs.drawPileCount}枚）
        </h3>
        <div className="color-count-row">
          {CARD_COLORS.map((color) => (
            <div key={color} className={`count-chip chip-${color}`}>
              <ColorEmblem color={color} className="chip-emblem" />
              <span>{COLOR_LABELS_JA[color]}</span>
              <strong>{counts.byColor[color]}</strong>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h3 className="section-title">数字別の残り枚数（0・8は各1枚、1〜7は各4枚）</h3>
        <div className="count-grid">
          {CARD_NUMBERS.map((n) => (
            <div key={n} className="count-cell">
              <div className="count-cell-label">{n}</div>
              <div className="count-cell-value">{counts.byNumber[n]}</div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h3 className="section-title">
          現在の共通公開札（{obs.publicCards.length}枚
          {obs.target !== null ? ` ／ 初期設定値 ${obs.target}` : ''}）
        </h3>
        <div className="public-modal-grid">
          {obs.publicCards.map((c) => (
            <ArcanaCard
              key={c.id}
              card={c}
              size="sm"
              isNew={c.id === obs.lastAddedPublicCardId}
            />
          ))}
        </div>
      </div>

      <div>
        <h3 className="section-title">
          使用済み札（公開済み＋自分の過去使用：{obs.visibleUsedCards.length}枚
          {obs.hiddenUsedCardCount > 0 ? ` ／ 相手非公開 ${obs.hiddenUsedCardCount}枚` : ''}）
        </h3>
        {obs.visibleUsedCards.length === 0 && obs.hiddenUsedCardCount === 0 ? (
          <p className="hint-text">まだ使用済み札はありません（R1終了後に記録されます）。</p>
        ) : (
          <div className="public-modal-grid">
            {obs.visibleUsedCards.map((c) => (
              <ArcanaCard key={c.id} card={c} size="sm" />
            ))}
            {Array.from({ length: obs.hiddenUsedCardCount }).map((_, idx) => (
              <ArcanaCard key={`hidden-used-${idx}`} card={null} size="sm" />
            ))}
          </div>
        )}
      </div>
    </ModalFrame>
  );
};

export const LogModal: React.FC<{
  logs: readonly BattleLogEntry[];
  onClose: () => void;
}> = ({ logs, onClose }) => {
  return (
    <ModalFrame title="対戦ログ" onClose={onClose}>
      <p className="hint-text">
        公開情報のみ記録されます（相手の伏せ札・控え2枚・控え交換/フリの区別は記録しません）。
      </p>
      <div className="log-list">
        {[...logs].reverse().map((entry) => (
          <div key={entry.id} className={`log-item kind-${entry.kind}`}>
            <span className="log-round">R{entry.round}</span>
            <span>{entry.text}</span>
          </div>
        ))}
      </div>
    </ModalFrame>
  );
};

export const SettingsModal: React.FC<{
  config: GameConfig;
  seedInput: string;
  onApply: (next: Partial<GameConfig>, seed: string) => void;
  onClose: () => void;
}> = ({ config, seedInput, onApply, onClose }) => {
  const [cpuDifficulty, setCpuDifficulty] = useState<CpuDifficulty>(
    config.cpuDifficulty,
  );
  const [initialPublicCount, setInitialPublicCount] = useState<InitialPublicCount>(
    config.initialPublicCount,
  );
  const [maxRaises, setMaxRaises] = useState(config.maxRaisesPerStage);
  const [swapPenalty, setSwapPenalty] = useState(config.swapPenalty);
  const [tiePayoutMode, setTiePayoutMode] = useState<TiePayoutMode>(
    config.tiePayoutMode,
  );
  const [enableR3LowSum, setEnableR3LowSum] = useState(config.enableR3LowSumMode);
  const [seed, setSeed] = useState(seedInput);

  return (
    <ModalFrame title="設定（新しい試合に反映）" onClose={onClose}>
      <div className="form-grid">
        <label className="form-row">
          <span>CPU難易度</span>
          <select
            className="select-input"
            value={cpuDifficulty}
            onChange={(e) => setCpuDifficulty(e.target.value as CpuDifficulty)}
          >
            <option value="easy">よわい</option>
            <option value="normal">ふつう</option>
            <option value="hard">つよい</option>
          </select>
        </label>

        <label className="form-row">
          <span>初期共通公開札（実験用）</span>
          <select
            className="select-input"
            value={initialPublicCount}
            onChange={(e) =>
              setInitialPublicCount(Number(e.target.value) as InitialPublicCount)
            }
          >
            <option value={5}>5枚（既定：5→6→7→8）</option>
            <option value={4}>4枚（実験：4→5→6→7）</option>
            <option value={3}>3枚（実験：3→4→5→6）</option>
          </select>
        </label>

        <label className="form-row">
          <span>各段階の最大レイズ回数</span>
          <select
            className="select-input"
            value={maxRaises}
            onChange={(e) => setMaxRaises(Number(e.target.value))}
          >
            <option value={1}>1回</option>
            <option value={2}>2回（標準）</option>
            <option value={3}>3回</option>
          </select>
        </label>

        <label className="form-row">
          <span>すり替え敗北ペナルティ</span>
          <select
            className="select-input"
            value={swapPenalty}
            onChange={(e) => setSwapPenalty(Number(e.target.value))}
          >
            <option value={0}>なし（0pt）</option>
            <option value={1}>+1pt（標準）</option>
            <option value={2}>+2pt</option>
          </select>
        </label>

        <label className="form-row">
          <span>完全同点時の配点</span>
          <select
            className="select-input"
            value={tiePayoutMode}
            onChange={(e) => setTiePayoutMode(e.target.value as TiePayoutMode)}
          >
            <option value="zero">両者 0pt（標準）</option>
            <option value="half">元ptの半分ずつ（実験用）</option>
          </select>
        </label>

        <label className="form-row">
          <span>R3「合計が小さい方」モード</span>
          <input
            type="checkbox"
            checked={enableR3LowSum}
            onChange={(e) => setEnableR3LowSum(e.target.checked)}
          />
        </label>

        <label className="form-row">
          <span>乱数シード（空欄で自動）</span>
          <input
            type="text"
            className="text-input"
            placeholder="例: test-seed-1"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
          />
        </label>
      </div>

      <div className="btn-row">
        <button
          type="button"
          className="action-btn btn-primary"
          onClick={() => {
            onApply(
              {
                cpuDifficulty,
                initialPublicCount,
                maxRaisesPerStage: maxRaises,
                swapPenalty,
                tiePayoutMode,
                enableR3LowSumMode: enableR3LowSum,
              },
              seed.trim(),
            );
            onClose();
          }}
        >
          この設定で新規対戦を開始
        </button>
      </div>
    </ModalFrame>
  );
};

function pct(v: number): string {
  return `${(v * 100).toFixed(1)}%`;
}

function StatsSummaryTable({
  stats,
  seatLabels,
}: {
  stats: AggregatedStats;
  seatLabels: [string, string];
}) {
  const keys: RoundBucketKey[] = ['R1', 'R2', 'R3', 'SD', 'ALL'];
  return (
    <>
      <div className="stats-summary-cards">
        <div className="stat-box">
          <div className="stat-box-label">試合数</div>
          <div className="stat-box-val">{stats.totalMatches}</div>
        </div>
        <div className="stat-box">
          <div className="stat-box-label">{seatLabels[0]}勝率</div>
          <div className="stat-box-val">{pct(stats.playerWinRate)}</div>
        </div>
        <div className="stat-box">
          <div className="stat-box-label">平均スコア</div>
          <div className="stat-box-val">
            {stats.avgPlayerScore.toFixed(1)} - {stats.avgCpuScore.toFixed(1)}
          </div>
        </div>
        <div className="stat-box">
          <div className="stat-box-label">サドンデス率</div>
          <div className="stat-box-val">{pct(stats.suddenDeathRate)}</div>
        </div>
      </div>

      {(['player', 'cpu'] as const).map((seat, idx) => (
        <div key={seat}>
          <h4 className="section-title">{seatLabels[idx]} ラウンド別集計</h4>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>R</th>
                  <th>勝/数</th>
                  <th>平均pt</th>
                  <th>宣言率</th>
                  <th>控え交換</th>
                  <th>公開交換</th>
                  <th>フリ率</th>
                  <th>直後Fold</th>
                  <th>色ボーナス</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const b = stats.bySeatAndRound[seat][k];
                  return (
                    <tr key={k}>
                      <td>
                        <strong>{k}</strong>
                      </td>
                      <td>
                        {b.wins}/{b.roundsPlayed}
                      </td>
                      <td>{b.avgPoints.toFixed(2)}</td>
                      <td>{pct(b.swapDeclareRate)}</td>
                      <td>{pct(b.reserveSwapRate)}</td>
                      <td>{pct(b.publicSwapRate)}</td>
                      <td>{pct(b.fakeSwapRate)}</td>
                      <td>{pct(b.postSwapFoldRate)}</td>
                      <td>{pct(b.colorBonusRate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </>
  );
}

export const StatsModal: React.FC<{
  records: readonly MatchRecord[];
  config: GameConfig;
  onClearRecords: () => void;
  onClose: () => void;
}> = ({ records, config, onClearRecords, onClose }) => {
  const [tab, setTab] = useState<'playtest' | 'sim'>('playtest');
  const [simReport, setSimReport] = useState<SimulationReport | null>(null);
  const [simSeed, setSimSeed] = useState('sim30-2026-v2');
  const [simRunning, setSimRunning] = useState(false);

  const playtestStats = useMemo(() => aggregateRecords(records), [records]);

  const runSimulation = () => {
    setSimRunning(true);
    setTimeout(() => {
      const report = simulateCpuMatches({
        count: 1000,
        baseSeed: simSeed.trim() || 'sim30-2026-v2',
        playerDifficulty: config.cpuDifficulty,
        cpuDifficulty: config.cpuDifficulty,
        configOverrides: {
          initialPublicCount: config.initialPublicCount,
          maxRaisesPerStage: config.maxRaisesPerStage,
          swapPenalty: config.swapPenalty,
          tiePayoutMode: config.tiePayoutMode,
          enableR3LowSumMode: config.enableR3LowSumMode,
        },
      });
      setSimReport(report);
      setSimRunning(false);
    }, 20);
  };

  return (
    <ModalFrame title="試遊記録・1000戦シミュレーション（30枚版）" onClose={onClose}>
      <div className="tab-row">
        <button
          type="button"
          className={`tab-btn ${tab === 'playtest' ? 'active' : ''}`}
          onClick={() => setTab('playtest')}
        >
          試遊記録（{records.length}戦）
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'sim' ? 'active' : ''}`}
          onClick={() => setTab('sim')}
        >
          CPU同士 1000戦検証
        </button>
      </div>

      {tab === 'playtest' ? (
        records.length === 0 ? (
          <p className="hint-text">
            まだ対戦終了済みの試遊記録がありません。1試合完了すると自動でローカル保存されます。
          </p>
        ) : (
          <>
            <StatsSummaryTable stats={playtestStats} seatLabels={['あなた', 'CPU']} />
            <div className="btn-row">
              <button
                type="button"
                className="action-btn btn-primary"
                onClick={() =>
                  downloadCsv(
                    'arcana-swap-30card-playtest.csv',
                    exportRecordsToCsv(records),
                  )
                }
              >
                試遊記録をCSV出力
              </button>
              <button
                type="button"
                className="action-btn btn-danger"
                onClick={onClearRecords}
              >
                記録を消去
              </button>
            </div>
          </>
        )
      ) : (
        <>
          <div className="form-row">
            <span>シード（初期公開札 {config.initialPublicCount}枚）</span>
            <input
              type="text"
              className="text-input"
              value={simSeed}
              onChange={(e) => setSimSeed(e.target.value)}
            />
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="action-btn btn-primary"
              disabled={simRunning}
              onClick={runSimulation}
            >
              {simRunning ? '1000戦シミュレーション実行中…' : 'CPU同士 1000戦を実行'}
            </button>
            {simReport && (
              <button
                type="button"
                className="action-btn btn-neutral"
                onClick={() =>
                  downloadCsv(
                    `arcana-swap-30card-sim-${simReport.options.baseSeed}.csv`,
                    exportRecordsToCsv(simReport.records),
                  )
                }
              >
                1000戦結果をCSV出力
              </button>
            )}
          </div>
          {simReport && (
            <>
              <p className="hint-text">
                完了時間：{simReport.elapsedMs}ms ／ 1ラウンド平均レイズ：
                {simReport.stats.avgRaisesPerRound.toFixed(2)}回（総ラウンド：
                {simReport.stats.totalRounds}）
              </p>
              <StatsSummaryTable
                stats={simReport.stats}
                seatLabels={['CPU-A（先手側）', 'CPU-B（後手側）']}
              />
            </>
          )}
        </>
      )}
    </ModalFrame>
  );
};
