import { simulateCpuMatches } from '../src/engine/simulator';
import type { CpuDifficulty, InitialPublicCount } from '../src/engine/types';

const count = Number(process.argv[2] ?? 1000);
const pDiff = (process.argv[3] ?? 'normal') as CpuDifficulty;
const cDiff = (process.argv[4] ?? 'normal') as CpuDifficulty;
const seed = process.argv[5] ?? 'sim30-2026-v2';
const initPub = Number(process.argv[6] ?? 5) as InitialPublicCount;

const report = simulateCpuMatches({
  count,
  baseSeed: seed,
  playerDifficulty: pDiff,
  cpuDifficulty: cDiff,
  configOverrides: { initialPublicCount: initPub },
});

const s = report.stats;
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

console.log(
  `=== CPU vs CPU 30-Card Simulation (${count} matches, ${pDiff} vs ${cDiff}, initPub=${initPub}, seed=${seed}) ===`,
);
console.log(`Elapsed: ${report.elapsedMs}ms`);
console.log(
  `Win Rate: P1(CPU-A) ${s.playerWins} (${pct(s.playerWinRate)}) vs P2(CPU-B) ${s.cpuWins} (${pct(1 - s.playerWinRate)})`,
);
console.log(
  `Avg Score: P1 ${s.avgPlayerScore.toFixed(2)}pt vs P2 ${s.avgCpuScore.toFixed(2)}pt`,
);
console.log(
  `Sudden Death: ${s.suddenDeathMatches}/${s.totalMatches} (${pct(s.suddenDeathRate)})`,
);
console.log(
  `Avg Raises/Round: ${s.avgRaisesPerRound.toFixed(2)} (Total Rounds: ${s.totalRounds})`,
);
console.log('');

for (const seat of ['player', 'cpu'] as const) {
  console.log(`--- ${seat === 'player' ? 'Seat A (Player side)' : 'Seat B (CPU side)'} ---`);
  for (const key of ['R1', 'R2', 'R3', 'SD', 'ALL'] as const) {
    const b = s.bySeatAndRound[seat][key];
    console.log(
      `[${key.padEnd(3)}] rounds=${String(b.roundsPlayed).padStart(4)} wins=${String(b.wins).padStart(4)} avgPt=${b.avgPoints.toFixed(2)} ` +
        `swapDecl=${pct(b.swapDeclareRate)} (${b.swapDeclarations}/${b.swapOpportunities}) ` +
        `resSwap=${pct(b.reserveSwapRate)} pubSwap=${pct(b.publicSwapRate)} fake=${pct(b.fakeSwapRate)} ` +
        `postFold=${pct(b.postSwapFoldRate)} colorBonus=${pct(b.colorBonusRate)}`,
    );
  }
}
