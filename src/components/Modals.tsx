import React, { useMemo, useState } from 'react';
import {
  CARD_COLORS,
  CARD_NUMBERS,
  COLOR_LABELS_JA,
  HAND_RANK_INFO,
  aggregateRecords,
  calculateRemainingCounts,
  calculateTargetValue,
  exportRecordsToCsv,
  simulateCpuMatches,
  type AggregatedStats,
  type BattleLogEntry,
  type CpuDifficulty,
  type GameConfig,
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
    <ModalFrame title="ルール・役一覧" onClose={onClose}>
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
                      {info.isAbsolute ? `絶対勝利 ×${info.multiplier}` : `×${info.multiplier}`}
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
        <h3 className="section-title">基本ルール</h3>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>カードは数字0〜9 × 5色（赤・青・緑・黄・白）の全50枚。毎ラウンド新規シャッフル。</li>
          <li>各プレイヤーに5枚ずつ、どちらの手札にもない公開札10枚を配ります（公開札は除外情報のみ）。</li>
          <li>5枚から3枚を左・中・右にセットし、<strong>右① → 中② → 左③</strong>の順で同時公開。残り2枚は秘密裏に保持。</li>
          <li>全3ラウンドの合計pt勝負（2連勝でもR3を実施）。同点なら決着までサドンデス（設定値勝負・最低2pt）。</li>
        </ul>
      </div>

      <div>
        <h3 className="section-title">ラウンド勝利条件と優先順位</h3>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li><strong>R1</strong>：3枚の合計が大きい方（同合計は最大札比較）。</li>
          <li><strong>R2</strong>：設定値（公開10枚の合計÷3の四捨五入）に近い方（同差は設定値以下優先 → 最大札比較）。</li>
          <li><strong>R3</strong>：R2終了時に負けている側が手札を見て「合計勝負／設定値勝負」を選択（同点ならランダム）。</li>
          <li>絶対勝利同士はストレートフラッシュ＞スリーカード、同種は合計が大きい方。完全同点は両者0pt（設定で半分可）。</li>
        </ul>
      </div>

      <div>
        <h3 className="section-title">ベットと「すり替えタイム」</h3>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          <li>勝負pt ＝ 公開済み枚数 ＋ 提示・成立レイズ累計（各+1）。R3以降は最低2pt保証。</li>
          <li>1枚目公開→ベット → 2枚目公開→ベット → <strong>すり替えタイム</strong> → 最終ベット → 3枚目公開。</li>
          <li>すり替え宣言は両者同時に決定・公開。宣言側は「左の伏せ札＋控え2枚」の3枚から1枚を秘密裏に伏せ直します（元の札を選ぶ<strong>フリ</strong>も可能）。</li>
          <li><strong>すり替えコスト</strong>：宣言側が敗北またはフォールドした場合、勝者の獲得ptに倍率適用後 +1pt（引き分け時はなし）。</li>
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
    const list = [...obs.publicCards];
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
  const pubSum = useMemo(
    () => obs.publicCards.reduce((a, c) => a + c.number, 0),
    [obs.publicCards],
  );
  const targetVal = useMemo(
    () => calculateTargetValue(obs.publicCards),
    [obs.publicCards],
  );

  return (
    <ModalFrame title="公開札10枚 ＆ 残り枚数カウンタ" onClose={onClose}>
      <div>
        <h3 className="section-title">
          公開札10枚（合計 {pubSum} ／ 設定値 {targetVal}）
        </h3>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
          {obs.publicCards.map((card) => (
            <ArcanaCard key={card.id} card={card} size="sm" />
          ))}
        </div>
      </div>

      <div>
        <h3 className="section-title">
          色別の残り枚数（未確認計 {counts.totalRemaining}枚 ※相手伏せ札・控え含む）
        </h3>
        <div className="counts-grid">
          {CARD_COLORS.map((color) => (
            <div key={color} className="count-chip">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <ColorEmblem color={color} />
                {COLOR_LABELS_JA[color]}
              </span>
              <span>{counts.byColor[color]}枚</span>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h3 className="section-title">数字別の残り枚数（0〜9）</h3>
        <div className="counts-grid">
          {CARD_NUMBERS.map((num) => (
            <div key={num} className="count-chip">
              <span>数字 {num}</span>
              <span>{counts.byNumber[num]} / 5</span>
            </div>
          ))}
        </div>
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
      <div className="log-list">
        {[...logs].reverse().map((entry) => (
          <div key={entry.id} className={`log-item log-${entry.kind}`}>
            <strong>[R{entry.round}]</strong> {entry.text}
          </div>
        ))}
      </div>
    </ModalFrame>
  );
};

export const SettingsModal: React.FC<{
  config: GameConfig;
  onApply: (next: GameConfig) => void;
  onClose: () => void;
}> = ({ config, onApply, onClose }) => {
  const [draft, setDraft] = useState<GameConfig>({ ...config });

  return (
    <ModalFrame title="対戦設定・実験オプション" onClose={onClose}>
      <div className="form-grid">
        <label className="form-field">
          CPU難易度
          <select
            className="form-select"
            value={draft.cpuDifficulty}
            onChange={(e) =>
              setDraft({ ...draft, cpuDifficulty: e.target.value as CpuDifficulty })
            }
          >
            <option value="easy">よわい</option>
            <option value="normal">ふつう</option>
            <option value="hard">つよい</option>
          </select>
        </label>

        <label className="form-field">
          乱数シード（空欄で自動生成）
          <input
            className="form-input"
            type="text"
            placeholder="例: test-seed-01"
            value={draft.seed}
            onChange={(e) => setDraft({ ...draft, seed: e.target.value })}
          />
        </label>

        <label className="form-field">
          各段階の最大レイズ回数（両者合計）
          <input
            className="form-input"
            type="number"
            min={1}
            max={6}
            value={draft.maxRaisesPerStage}
            onChange={(e) =>
              setDraft({
                ...draft,
                maxRaisesPerStage: Math.max(1, Number(e.target.value) || 2),
              })
            }
          />
        </label>

        <label className="form-field">
          すり替え宣言 敗北/フォールド時コスト (+pt)
          <input
            className="form-input"
            type="number"
            min={0}
            max={5}
            step={0.5}
            value={draft.swapPenalty}
            onChange={(e) =>
              setDraft({
                ...draft,
                swapPenalty: Math.max(0, Number(e.target.value) || 0),
              })
            }
          />
        </label>

        <label className="form-field">
          完全同点時の配点方式
          <select
            className="form-select"
            value={draft.tiePayoutMode}
            onChange={(e) =>
              setDraft({ ...draft, tiePayoutMode: e.target.value as TiePayoutMode })
            }
          >
            <option value="zero">両者 0pt（標準）</option>
            <option value="half">元の勝負ptの半分ずつ（実験）</option>
          </select>
        </label>

        <label className="form-field">
          R3「合計が小さい方」モード（実験用）
          <select
            className="form-select"
            value={draft.enableR3LowSumMode ? 'on' : 'off'}
            onChange={(e) =>
              setDraft({ ...draft, enableR3LowSumMode: e.target.value === 'on' })
            }
          >
            <option value="off">OFF（初期版2モード）</option>
            <option value="on">ON（3モードに拡張）</option>
          </select>
        </label>
      </div>

      <div className="btn-row" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="action-btn btn-gold"
          onClick={() => {
            onApply(draft);
            onClose();
          }}
        >
          この設定で新規対局を開始
        </button>
      </div>
    </ModalFrame>
  );
};

function StatsBreakdownTable({
  stats,
  seatALabel,
  seatBLabel,
}: {
  stats: AggregatedStats;
  seatALabel: string;
  seatBLabel: string;
}) {
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const buckets: RoundBucketKey[] = ['R1', 'R2', 'R3', 'SD', 'ALL'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="counts-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
        <div className="count-chip">
          <span>総試合数</span>
          <span>{stats.totalMatches}戦</span>
        </div>
        <div className="count-chip">
          <span>{seatALabel} 勝率</span>
          <span>{pct(stats.playerWinRate)}</span>
        </div>
        <div className="count-chip">
          <span>平均pt</span>
          <span>
            {stats.avgPlayerScore.toFixed(1)} - {stats.avgCpuScore.toFixed(1)}
          </span>
        </div>
        <div className="count-chip">
          <span>サドンデス率</span>
          <span>{pct(stats.suddenDeathRate)}</span>
        </div>
        <div className="count-chip">
          <span>平均レイズ/R</span>
          <span>{stats.avgRaisesPerRound.toFixed(2)}</span>
        </div>
      </div>

      {(
        [
          ['player', seatALabel],
          ['cpu', seatBLabel],
        ] as const
      ).map(([seat, label]) => (
        <div key={seat}>
          <h4 className="section-title">{label} ラウンド別集計</h4>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>R</th>
                  <th>回数</th>
                  <th>勝数</th>
                  <th>平均pt</th>
                  <th>宣言率(宣言/機会)</th>
                  <th>実交換率</th>
                  <th>フリ率</th>
                  <th>直後フォールド率</th>
                </tr>
              </thead>
              <tbody>
                {buckets.map((k) => {
                  const b = stats.bySeatAndRound[seat][k];
                  return (
                    <tr key={k}>
                      <td><strong>{k}</strong></td>
                      <td>{b.roundsPlayed}</td>
                      <td>{b.wins}</td>
                      <td>{b.avgPoints.toFixed(2)}</td>
                      <td>
                        {pct(b.swapDeclareRate)} ({b.swapDeclarations}/{b.swapOpportunities})
                      </td>
                      <td>{pct(b.actualSwapRate)}</td>
                      <td>{pct(b.fakeSwapRate)}</td>
                      <td>{pct(b.postSwapFoldRate)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

export const StatsModal: React.FC<{
  records: readonly MatchRecord[];
  onClearRecords: () => void;
  onClose: () => void;
}> = ({ records, onClearRecords, onClose }) => {
  const [tab, setTab] = useState<'playtest' | 'sim'>('playtest');
  const [simCount, setSimCount] = useState(1000);
  const [simDiffA, setSimDiffA] = useState<CpuDifficulty>('normal');
  const [simDiffB, setSimDiffB] = useState<CpuDifficulty>('normal');
  const [simSeed, setSimSeed] = useState('sim-2026-v1');
  const [simReport, setSimReport] = useState<SimulationReport | null>(null);

  const playtestStats = useMemo(() => aggregateRecords(records), [records]);

  const runSim = () => {
    const report = simulateCpuMatches({
      count: simCount,
      baseSeed: simSeed || 'sim-default',
      playerDifficulty: simDiffA,
      cpuDifficulty: simDiffB,
    });
    setSimReport(report);
  };

  return (
    <ModalFrame title="試遊記録 ＆ CPU1000戦シミュレータ" onClose={onClose}>
      <div className="tab-row">
        <button
          type="button"
          className={`tab-btn ${tab === 'playtest' ? 'tab-btn-active' : ''}`}
          onClick={() => setTab('playtest')}
        >
          試遊記録 ({records.length}戦)
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'sim' ? 'tab-btn-active' : ''}`}
          onClick={() => setTab('sim')}
        >
          CPU同士シミュレータ
        </button>
      </div>

      {tab === 'playtest' ? (
        records.length === 0 ? (
          <p style={{ color: 'var(--text-muted)' }}>
            まだ完了した対戦記録がありません。1試合終えると自動でローカル保存され、ここに集計とCSV出力が表示されます。
          </p>
        ) : (
          <>
            <StatsBreakdownTable
              stats={playtestStats}
              seatALabel="あなた"
              seatBLabel="CPU"
            />
            <div className="btn-row">
              <button
                type="button"
                className="action-btn btn-gold"
                onClick={() =>
                  downloadCsv(
                    `playtest-records-${records.length}.csv`,
                    exportRecordsToCsv(records),
                  )
                }
              >
                CSVをダウンロード
              </button>
              <button
                type="button"
                className="action-btn btn-fold"
                onClick={onClearRecords}
              >
                記録をクリア
              </button>
            </div>
          </>
        )
      ) : (
        <>
          <div className="form-grid">
            <label className="form-field">
              対戦数
              <select
                className="form-select"
                value={simCount}
                onChange={(e) => setSimCount(Number(e.target.value))}
              >
                <option value={100}>100戦</option>
                <option value={500}>500戦</option>
                <option value={1000}>1000戦</option>
              </select>
            </label>
            <label className="form-field">
              CPU-A（先攻側）難易度
              <select
                className="form-select"
                value={simDiffA}
                onChange={(e) => setSimDiffA(e.target.value as CpuDifficulty)}
              >
                <option value="easy">よわい</option>
                <option value="normal">ふつう</option>
                <option value="hard">つよい</option>
              </select>
            </label>
            <label className="form-field">
              CPU-B（後攻側）難易度
              <select
                className="form-select"
                value={simDiffB}
                onChange={(e) => setSimDiffB(e.target.value as CpuDifficulty)}
              >
                <option value="easy">よわい</option>
                <option value="normal">ふつう</option>
                <option value="hard">つよい</option>
              </select>
            </label>
            <label className="form-field">
              シード値
              <input
                className="form-input"
                value={simSeed}
                onChange={(e) => setSimSeed(e.target.value)}
              />
            </label>
          </div>

          <div className="btn-row">
            <button type="button" className="action-btn btn-gold" onClick={runSim}>
              {simCount}戦シミュレーション実行
            </button>
            {simReport && (
              <button
                type="button"
                className="action-btn btn-secondary"
                onClick={() =>
                  downloadCsv(
                    `cpu-sim-${simReport.options.count}-${simReport.options.baseSeed}.csv`,
                    exportRecordsToCsv(simReport.records),
                  )
                }
              >
                結果をCSV出力
              </button>
            )}
          </div>

          {simReport && (
            <>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                完了時間: {simReport.elapsedMs}ms（シード: {simReport.options.baseSeed}）
              </div>
              <StatsBreakdownTable
                stats={simReport.stats}
                seatALabel={`CPU-A(${simDiffA})`}
                seatBLabel={`CPU-B(${simDiffB})`}
              />
            </>
          )}
        </>
      )}
    </ModalFrame>
  );
};
