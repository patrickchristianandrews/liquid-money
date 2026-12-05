import React, { useMemo, useState } from 'react';
import { SlidersHorizontal, Sparkles, Home } from 'lucide-react';
import { fmtMoney, type OverviewResponse } from '../types';

interface Props {
  netWorth: OverviewResponse['netWorth'];
  expanded?: boolean;
}

function fmtCompactDollar(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(abs % 1_000_000 === 0 ? 0 : 1)}M`;
  if (abs >= 10_000) return `${sign}$${Math.round(abs / 1000)}k`;
  if (abs >= 1_000) return `${sign}$${(abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function computeNiceScale(minVal: number, maxVal: number, tickCount = 5) {
  let lo = minVal;
  let hi = maxVal;
  if (hi === lo) {
    const pad = Math.max(1000, Math.abs(hi) * 0.15);
    lo -= pad;
    hi += pad;
  } else {
    const pad = (hi - lo) * 0.08;
    lo -= pad;
    hi += pad;
  }
  const rawStep = (hi - lo) / (tickCount - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1, rawStep))));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = niceNorm * mag;
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step * 0.01; v += step) {
    ticks.push(Math.round(v));
  }
  return { niceMin, niceMax, ticks };
}

interface ChartPoint {
  key: string;
  label: string;
  date: string;
  netWorth: number;
  assets?: number;
  liabilities?: number;
  mortgageBalance?: number;
  cumMortgagePrincipal?: number;
  isProjected: boolean;
  isToday?: boolean;
}

export const NetWorthChart: React.FC<Props> = ({ netWorth, expanded = false }) => {
  const proj = netWorth.projection;
  const baseAssump = proj?.assumptions;

  const [horizonMonths, setHorizonMonths] = useState<6 | 12 | 36 | 60>(12);
  const [showAssumptions, setShowAssumptions] = useState(false);
  const [customSavings, setCustomSavings] = useState<string>('');
  const [customInvestPct, setCustomInvestPct] = useState<string>('');
  const [customMortgagePrin, setCustomMortgagePrin] = useState<string>('');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const effectiveSavings =
    customSavings !== '' && Number.isFinite(Number(customSavings))
      ? Number(customSavings)
      : (baseAssump?.estMonthlySavings ?? 0);
  const effectiveInvestPct =
    customInvestPct !== '' && Number.isFinite(Number(customInvestPct))
      ? Math.max(0, Math.min(20, Number(customInvestPct)))
      : (baseAssump?.investAnnualRatePct ?? 7.0);
  const effectiveExtraMortgagePrin =
    customMortgagePrin !== '' && Number.isFinite(Number(customMortgagePrin))
      ? Math.max(0, Number(customMortgagePrin))
      : 0;

  const isCustomized =
    customSavings !== '' || customInvestPct !== '' || customMortgagePrin !== '';

  // Build projected series (use server series directly when not customized, or recalculate client-side live!)
  const projectedSeries = useMemo(() => {
    if (!proj) return [];
    if (!isCustomized) {
      return proj.series;
    }
    // Live interactive recalculation including custom savings, invest return %, and extra mortgage principal/mo
    let simCash = netWorth.liquidCash;
    let simInvest = netWorth.investments;
    let simOther = netWorth.otherAssets ?? 0;
    let simMortgage = baseAssump?.mortgageBalanceNow ?? 0;
    let simOtherDebt = Math.max(0, netWorth.totalLiabilities - simMortgage);

    const mortgagePmt = baseAssump?.monthlyMortgagePayment ?? 0;
    const mortgageApr =
      simMortgage > 0 && baseAssump
        ? ((baseAssump.monthlyMortgageInterestNow * 12) / simMortgage) * 100
        : 6.25;
    const otherDebtApr = baseAssump?.weightedDebtApr ?? 12;
    const otherMinPmt = Math.max(0, (baseAssump?.totalMinPayments ?? 0) - mortgagePmt);
    const cashRate = (baseAssump?.cashAnnualRatePct ?? 3.0) / 100 / 12;
    const otherRate = (baseAssump?.otherAnnualRatePct ?? 2.0) / 100 / 12;
    const investRate = effectiveInvestPct / 100 / 12;

    let cumMortPrin = 0;
    const now = new Date();
    const out = [
      {
        monthOffset: 0,
        snapshot_date: now.toISOString().slice(0, 10),
        label: 'Now',
        net_worth: netWorth.netWorth,
        total_assets: netWorth.totalAssets,
        total_liabilities: netWorth.totalLiabilities,
        liquid_cash: simCash,
        investments: simInvest,
        other_assets: simOther,
        mortgage_balance: simMortgage,
        cum_mortgage_principal_paid: 0,
      },
    ];

    for (let m = 1; m <= 60; m++) {
      simInvest += simInvest * investRate;
      simCash += simCash * cashRate;
      simOther += simOther * otherRate;

      // Mortgage amortization + extra principal paid per month
      if (simMortgage > 0.01) {
        const mInt = simMortgage * (mortgageApr / 100 / 12);
        const totalOwed = simMortgage + mInt;
        const pmt = Math.min(totalOwed, mortgagePmt + effectiveExtraMortgagePrin);
        const prinRed = Math.max(0, pmt - mInt);
        simMortgage = Math.max(0, totalOwed - pmt);
        cumMortPrin += prinRed;
      } else if (effectiveExtraMortgagePrin > 0 && simOtherDebt > 0.01) {
        // If user entered mortgage principal without a mortgage account yet, treat it as direct liability reduction
        const prinRed = Math.min(simOtherDebt, effectiveExtraMortgagePrin);
        simOtherDebt -= prinRed;
        cumMortPrin += prinRed;
      }

      // Other debts
      if (simOtherDebt > 0.01) {
        const oInt = simOtherDebt * (otherDebtApr / 100 / 12);
        const totalOwed = simOtherDebt + oInt;
        const pmt = Math.min(totalOwed, otherMinPmt);
        simOtherDebt = Math.max(0, totalOwed - pmt);
      }

      // Savings allocation
      let rem = effectiveSavings;
      if (rem > 0 && simOtherDebt > 0.01 && otherDebtApr >= 9) {
        const extra = Math.min(simOtherDebt, rem * 0.35);
        simOtherDebt -= extra;
        rem -= extra;
      }
      if (rem >= 0) {
        const toInv = simInvest > 0 ? rem * 0.6 : rem * 0.35;
        simInvest += toInv;
        simCash += rem - toInv;
      } else {
        simCash = Math.max(0, simCash + rem);
      }

      const totA = simCash + simInvest + simOther;
      const totL = simMortgage + simOtherDebt;
      const dt = new Date(now.getFullYear(), now.getMonth() + m, 1);
      const fy = dt.getFullYear();
      const fm = String(dt.getMonth() + 1).padStart(2, '0');

      out.push({
        monthOffset: m,
        snapshot_date: `${fy}-${fm}-01`,
        label: dt.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
        net_worth: Number((totA - totL).toFixed(2)),
        total_assets: Number(totA.toFixed(2)),
        total_liabilities: Number(totL.toFixed(2)),
        liquid_cash: Number(simCash.toFixed(2)),
        investments: Number(simInvest.toFixed(2)),
        other_assets: Number(simOther.toFixed(2)),
        mortgage_balance: Number(simMortgage.toFixed(2)),
        cum_mortgage_principal_paid: Number(cumMortPrin.toFixed(2)),
      });
    }
    return out;
  }, [proj, isCustomized, netWorth, baseAssump, effectiveSavings, effectiveInvestPct, effectiveExtraMortgagePrin]);

  // Combine historical snapshots + "Now" + sampled future projection points for the selected horizon
  const combinedPoints = useMemo<ChartPoint[]>(() => {
    const pts: ChartPoint[] = [];
    const todayYm = new Date().toISOString().slice(0, 7);

    for (const h of netWorth.history) {
      if (h.snapshot_date.slice(0, 7) === todayYm) continue;
      pts.push({
        key: `hist-${h.id}`,
        label: h.snapshot_date.slice(0, 7),
        date: h.snapshot_date,
        netWorth: h.net_worth,
        assets: h.total_assets,
        liabilities: h.total_liabilities,
        isProjected: false,
      });
    }

    // Current "Now" anchor point
    pts.push({
      key: 'now',
      label: 'Now',
      date: new Date().toISOString().slice(0, 10),
      netWorth: netWorth.netWorth,
      assets: netWorth.totalAssets,
      liabilities: netWorth.totalLiabilities,
      mortgageBalance: baseAssump?.mortgageBalanceNow ?? 0,
      cumMortgagePrincipal: 0,
      isProjected: false,
      isToday: true,
    });

    // Future points up to horizonMonths (sample cleanly so chart is smooth & readable)
    const step = horizonMonths <= 12 ? 1 : horizonMonths === 36 ? 3 : 6;
    for (let m = step; m <= horizonMonths; m += step) {
      const p = projectedSeries[m];
      if (!p) continue;
      pts.push({
        key: `proj-${m}`,
        label: p.label,
        date: p.snapshot_date,
        netWorth: p.net_worth,
        assets: p.total_assets,
        liabilities: p.total_liabilities,
        mortgageBalance: p.mortgage_balance,
        cumMortgagePrincipal: p.cum_mortgage_principal_paid,
        isProjected: true,
      });
    }
    return pts;
  }, [netWorth, projectedSeries, horizonMonths, baseAssump]);

  const todayIdx = combinedPoints.findIndex((p) => p.isToday);

  const chart = useMemo(() => {
    if (combinedPoints.length < 2) return null;
    const w = expanded ? 760 : 580;
    const h = expanded ? 260 : 220;
    const padLeft = 64;
    const padRight = 22;
    const padTop = 18;
    const padBottom = 30;
    const plotW = w - padLeft - padRight;
    const plotH = h - padTop - padBottom;

    const vals = combinedPoints.map((p) => p.netWorth);
    const { niceMin, niceMax, ticks } = computeNiceScale(Math.min(...vals), Math.max(...vals), 5);
    const span = Math.max(1, niceMax - niceMin);

    const mapY = (val: number) => padTop + plotH - ((val - niceMin) / span) * plotH;
    const mapX = (idx: number) => padLeft + (idx / (combinedPoints.length - 1)) * plotW;

    const coords = combinedPoints.map((p, idx) => ({
      ...p,
      idx,
      x: mapX(idx),
      y: mapY(p.netWorth),
    }));

    const actualCoords = coords.slice(0, todayIdx + 1);
    const projCoords = coords.slice(Math.max(0, todayIdx));

    const actualLine = actualCoords.map((p) => `${p.x},${p.y}`).join(' ');
    const actualArea =
      actualCoords.length >= 2
        ? `${actualCoords[0].x},${padTop + plotH} ${actualLine} ${actualCoords[actualCoords.length - 1].x},${padTop + plotH}`
        : '';

    const projLine = projCoords.map((p) => `${p.x},${p.y}`).join(' ');
    const projArea =
      projCoords.length >= 2
        ? `${projCoords[0].x},${padTop + plotH} ${projLine} ${projCoords[projCoords.length - 1].x},${padTop + plotH}`
        : '';

    const yTicks = ticks.map((val) => ({
      val,
      label: fmtCompactDollar(val),
      y: mapY(val),
    }));

    const zeroY = niceMin < 0 && niceMax > 0 ? mapY(0) : null;

    // Pick evenly spaced non-overlapping X-axis labels (minimum 54px pixel gap!)
    const xLabelIdxs = new Set<number>();
    const minGapPx = 54;
    const priorityCandidates: number[] = [];
    const maxLabels = expanded ? 7 : 5;
    const xLabelStep = Math.max(1, Math.ceil((coords.length - 1) / (maxLabels - 1)));
    for (let i = 0; i < coords.length; i += xLabelStep) priorityCandidates.push(i);
    if (!priorityCandidates.includes(coords.length - 1)) priorityCandidates.push(coords.length - 1);

    // Always prioritize "Now" (todayIdx), first, and last, then fill remaining without collisions
    const placedX: number[] = [];
    const tryPlace = (idx: number) => {
      if (idx < 0 || idx >= coords.length || xLabelIdxs.has(idx)) return;
      const x = coords[idx].x;
      if (placedX.some((px) => Math.abs(px - x) < minGapPx)) return;
      xLabelIdxs.add(idx);
      placedX.push(x);
    };
    tryPlace(todayIdx);
    tryPlace(0);
    tryPlace(coords.length - 1);
    for (const idx of priorityCandidates) tryPlace(idx);

    return {
      w,
      h,
      padLeft,
      padRight,
      padTop,
      padBottom,
      plotW,
      plotH,
      coords,
      actualCoords,
      projCoords,
      actualLine,
      actualArea,
      projLine,
      projArea,
      yTicks,
      zeroY,
      todayX: coords[todayIdx]?.x ?? padLeft,
      xLabelIdxs,
    };
  }, [combinedPoints, todayIdx, expanded]);

  const activePoint = hoveredIdx !== null ? chart?.coords[hoveredIdx] ?? null : null;
  const endProjPoint = projectedSeries[horizonMonths];
  const deltaOverHorizon = endProjPoint ? endProjPoint.net_worth - netWorth.netWorth : 0;
  const mortPrinHorizon = endProjPoint?.cum_mortgage_principal_paid ?? 0;

  return (
    <div>
      {/* Top Controls: Legend + Horizon Switcher + Assumptions Toggle */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--text-muted)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 14, height: 3, borderRadius: 2, background: '#10b981', display: 'inline-block' }} />
            Actual History
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span
              style={{
                width: 14,
                height: 0,
                borderTop: '2.5px dashed #38bdf8',
                display: 'inline-block',
              }}
            />
            Projected Future (+{horizonMonths >= 12 ? `${horizonMonths / 12}Y` : `${horizonMonths}M`})
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <div className="segmented" title="Select future net worth forecast horizon">
            {([6, 12, 36, 60] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={horizonMonths === m ? 'active' : ''}
                onClick={() => setHorizonMonths(m)}
              >
                {m < 12 ? `+${m}M` : `+${m / 12}Y`}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`btn btn-sm ${showAssumptions || isCustomized ? 'btn-primary' : ''}`}
            onClick={() => setShowAssumptions((s) => !s)}
            title="Adjust forecast savings, investment return, and mortgage principal assumptions"
          >
            <SlidersHorizontal size={13} /> {isCustomized ? 'Custom Model' : 'Assumptions'}
          </button>
        </div>
      </div>

      {/* Expandable Interactive Forecast Assumptions Bar */}
      {showAssumptions && (
        <div
          style={{
            padding: '10px 12px',
            marginBottom: 12,
            borderRadius: 10,
            background: 'var(--bg-subtle)',
            border: '1px solid var(--border)',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 10,
            alignItems: 'end',
          }}
        >
          <div className="field">
            <label style={{ fontSize: 11 }}>Monthly Savings ($/mo)</label>
            <input
              type="number"
              className="input mono"
              placeholder={String(baseAssump?.estMonthlySavings ?? 0)}
              value={customSavings}
              onChange={(e) => setCustomSavings(e.target.value)}
            />
          </div>
          <div className="field">
            <label style={{ fontSize: 11 }}>Investment Return (%/yr)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="20"
              className="input mono"
              placeholder={String(baseAssump?.investAnnualRatePct ?? 7)}
              value={customInvestPct}
              onChange={(e) => setCustomInvestPct(e.target.value)}
            />
          </div>
          <div className="field">
            <label style={{ fontSize: 11 }}>Extra Mortgage Principal ($/mo)</label>
            <input
              type="number"
              min="0"
              className="input mono"
              placeholder="0"
              value={customMortgagePrin}
              onChange={(e) => setCustomMortgagePrin(e.target.value)}
            />
          </div>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setCustomSavings('');
              setCustomInvestPct('');
              setCustomMortgagePrin('');
            }}
          >
            Reset Auto
          </button>
        </div>
      )}

      {/* Hover Detail Banner */}
      <div
        style={{
          minHeight: 28,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 12,
          marginBottom: 6,
          padding: '4px 10px',
          borderRadius: 8,
          background: activePoint ? 'rgba(56, 189, 248, 0.08)' : 'rgba(255,255,255,0.02)',
          border: activePoint ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid transparent',
        }}
      >
        {activePoint ? (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className={`pill ${activePoint.isProjected ? 'pill-fuzzy' : 'pill-credit'}`}>
                {activePoint.isToday ? 'Current' : activePoint.isProjected ? 'Projected' : 'Actual'}
              </span>
              <strong>{activePoint.label}</strong>
              <span className="mono" style={{ fontWeight: 700, color: activePoint.isProjected ? '#38bdf8' : '#34d399' }}>
                {fmtMoney(activePoint.netWorth)}
              </span>
            </span>
            <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
              {activePoint.assets != null && `Assets ${fmtMoney(activePoint.assets)} · Debt ${fmtMoney(activePoint.liabilities ?? 0)}`}
              {(activePoint.cumMortgagePrincipal ?? 0) > 0 &&
                ` · Mortgage Principal Paid +${fmtMoney(activePoint.cumMortgagePrincipal!)}`}
            </span>
          </>
        ) : (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--text-muted)' }}>
              <Sparkles size={13} color="#38bdf8" />
              Projected in {horizonMonths < 12 ? `${horizonMonths} months` : `${horizonMonths / 12} yr${horizonMonths > 12 ? 's' : ''}`}:{' '}
              <strong className="mono" style={{ color: '#38bdf8' }}>
                {endProjPoint ? fmtMoney(endProjPoint.net_worth) : fmtMoney(netWorth.netWorth)}
              </strong>{' '}
              <span className="mono" style={{ color: deltaOverHorizon >= 0 ? '#34d399' : '#fda4af' }}>
                ({deltaOverHorizon >= 0 ? '+' : ''}
                {fmtMoney(deltaOverHorizon)})
              </span>
            </span>
            <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Hover any point for exact breakdown</span>
          </>
        )}
      </div>

      {/* Main Scaled SVG Chart */}
      {chart ? (
        <svg
          viewBox={`0 0 ${chart.w} ${chart.h}`}
          style={{ width: '100%', height: expanded ? 260 : 215, display: 'block', overflow: 'visible' }}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient id="nwActualGrad" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id="nwProjGrad" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal Y-Axis Gridlines + Prominent Dollar Scale Labels on the Left */}
          {chart.yTicks.map((t) => (
            <g key={t.val}>
              <line
                x1={chart.padLeft}
                x2={chart.w - chart.padRight}
                y1={t.y}
                y2={t.y}
                stroke="rgba(148, 163, 184, 0.16)"
                strokeWidth="1"
              />
              <text
                x={chart.padLeft - 8}
                y={t.y + 3.5}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {t.label}
              </text>
            </g>
          ))}

          {/* Vertical Y-axis spine */}
          <line
            x1={chart.padLeft}
            x2={chart.padLeft}
            y1={chart.padTop}
            y2={chart.padTop + chart.plotH}
            stroke="rgba(148, 163, 184, 0.3)"
            strokeWidth="1"
          />

          {/* Zero Reference Line if crossing $0 */}
          {chart.zeroY !== null && (
            <line
              x1={chart.padLeft}
              x2={chart.w - chart.padRight}
              y1={chart.zeroY}
              y2={chart.zeroY}
              stroke="rgba(251, 191, 36, 0.45)"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
          )}

          {/* Vertical "Today" Divider Separating History vs Forecast */}
          <line
            x1={chart.todayX}
            x2={chart.todayX}
            y1={chart.padTop}
            y2={chart.padTop + chart.plotH}
            stroke="rgba(99, 102, 241, 0.55)"
            strokeWidth="1.3"
            strokeDasharray="4 3"
          />
          <text
            x={chart.todayX}
            y={chart.padTop - 5}
            textAnchor="middle"
            fill="#a5b4fc"
            fontSize="9.5"
            fontWeight="600"
          >
            TODAY
          </text>

          {/* Actual Area & Line */}
          {chart.actualArea && <polygon points={chart.actualArea} fill="url(#nwActualGrad)" />}
          {chart.actualCoords.length >= 2 && (
            <polyline
              points={chart.actualLine}
              fill="none"
              stroke="#10b981"
              strokeWidth="2.6"
              strokeLinejoin="round"
            />
          )}

          {/* Projected Area & Dashed Line */}
          {chart.projArea && <polygon points={chart.projArea} fill="url(#nwProjGrad)" />}
          {chart.projCoords.length >= 2 && (
            <polyline
              points={chart.projLine}
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2.4"
              strokeDasharray="6 4"
              strokeLinejoin="round"
            />
          )}

          {/* Data Points, X-Axis Labels, and Hover Hit Targets */}
          {chart.coords.map((p) => {
            const isHov = hoveredIdx === p.idx;
            const showDot = isHov || p.isToday || p.idx === chart.coords.length - 1 || !p.isProjected;
            return (
              <g key={p.key}>
                {isHov && (
                  <line
                    x1={p.x}
                    x2={p.x}
                    y1={chart.padTop}
                    y2={chart.padTop + chart.plotH}
                    stroke="rgba(226, 232, 240, 0.25)"
                    strokeWidth="1"
                  />
                )}
                {showDot && (
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isHov ? 5.5 : p.isToday ? 4.8 : 3.5}
                    fill={p.isProjected ? '#38bdf8' : '#10b981'}
                    stroke="#0b0f17"
                    strokeWidth="2"
                  />
                )}
                {chart.xLabelIdxs.has(p.idx) && (
                  <text
                    x={p.x}
                    y={chart.h - 6}
                    textAnchor={
                      p.idx === 0 ? 'start' : p.idx === chart.coords.length - 1 ? 'end' : 'middle'
                    }
                    fill={p.isToday ? '#a5b4fc' : '#94a3b8'}
                    fontSize="10"
                    fontWeight={p.isToday ? '700' : '400'}
                  >
                    {p.label}
                  </text>
                )}
                {/* Generous invisible hover target */}
                <rect
                  x={p.x - 12}
                  y={chart.padTop}
                  width={24}
                  height={chart.plotH}
                  fill="transparent"
                  style={{ cursor: 'crosshair' }}
                  onMouseEnter={() => setHoveredIdx(p.idx)}
                />
              </g>
            );
          })}
        </svg>
      ) : (
        <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
          Add accounts or record snapshots in Net Worth to generate your trajectory forecast.
        </p>
      )}

      {/* Forecast Milestones + Growth Drivers Breakdown */}
      {proj && (
        <div
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))',
              gap: 8,
              fontSize: 12,
            }}
          >
            <div style={{ padding: '7px 10px', borderRadius: 8, background: 'var(--bg-subtle)' }}>
              <span style={{ color: 'var(--text-dim)', display: 'block', fontSize: 11 }}>+1 Year Est.</span>
              <strong className="mono" style={{ color: '#38bdf8' }}>
                {fmtMoney(projectedSeries[12]?.net_worth ?? netWorth.netWorth)}
              </strong>
            </div>
            <div style={{ padding: '7px 10px', borderRadius: 8, background: 'var(--bg-subtle)' }}>
              <span style={{ color: 'var(--text-dim)', display: 'block', fontSize: 11 }}>+3 Years Est.</span>
              <strong className="mono" style={{ color: '#38bdf8' }}>
                {fmtMoney(projectedSeries[36]?.net_worth ?? netWorth.netWorth)}
              </strong>
            </div>
            <div style={{ padding: '7px 10px', borderRadius: 8, background: 'var(--bg-subtle)' }}>
              <span style={{ color: 'var(--text-dim)', display: 'block', fontSize: 11 }}>+5 Years Est.</span>
              <strong className="mono" style={{ color: '#34d399' }}>
                {fmtMoney(projectedSeries[60]?.net_worth ?? netWorth.netWorth)}
              </strong>
            </div>
            {(baseAssump?.mortgageBalanceNow ?? 0) > 0 || mortPrinHorizon > 0 ? (
              <div style={{ padding: '7px 10px', borderRadius: 8, background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.22)' }}>
                <span style={{ color: '#34d399', display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                  <Home size={11} /> Mortgage Principal
                </span>
                <strong className="mono" style={{ color: '#34d399' }}>
                  +{fmtMoney((baseAssump?.monthlyMortgagePrincipalNow ?? 0) + effectiveExtraMortgagePrin)}/mo
                </strong>
              </div>
            ) : null}
          </div>

          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', display: 'flex', flexWrap: 'wrap', gap: '4px 14px' }}>
            <span>
              Projected Savings: <strong className="mono" style={{ color: '#34d399' }}>{fmtMoney(effectiveSavings)}/mo</strong>
            </span>
            <span>
              Est. Investment Growth ({effectiveInvestPct}%/yr):{' '}
              <strong className="mono" style={{ color: '#38bdf8' }}>
                +{fmtMoney(Number(((netWorth.investments * (effectiveInvestPct / 100)) / 12).toFixed(2)))}/mo
              </strong>
            </span>
            {(baseAssump?.monthlyMortgagePrincipalNow ?? 0) + effectiveExtraMortgagePrin > 0 && (
              <span>
                Mortgage Balance Paydown:{' '}
                <strong className="mono" style={{ color: '#a5b4fc' }}>
                  -{fmtMoney((baseAssump?.monthlyMortgagePrincipalNow ?? 0) + effectiveExtraMortgagePrin)}/mo principal
                </strong>
                {mortPrinHorizon > 0 && ` (${fmtMoney(mortPrinHorizon)} equity over +${horizonMonths >= 12 ? `${horizonMonths / 12}Y` : `${horizonMonths}M`})`}
              </span>
            )}
            {(baseAssump?.monthlyOtherDebtPrincipalNow ?? 0) > 0 && (
              <span>
                Other Debt Principal:{' '}
                <strong className="mono" style={{ color: '#cbd5e1' }}>
                  -{fmtMoney(baseAssump!.monthlyOtherDebtPrincipalNow)}/mo
                </strong>
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
