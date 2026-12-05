import React, { useEffect, useState, useCallback } from 'react';
import {
  FileSpreadsheet,
  Download,
  Tag,
  Banknote,
  Calculator,
  AlertTriangle,
  CalendarClock,
  SlidersHorizontal,
  Plus,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import { api, downloadTaxCsv } from '../api';
import { fmtMoney } from '../types';

interface Props {
  onDataChanged?: () => void;
}

interface StateCatalogItem {
  code: string;
  name: string;
  type: 'none' | 'flat' | 'progressive';
  estRatePct: number;
  topRatePct: number;
  payrollTaxPct: number;
  payrollLabel: string | null;
  note: string;
}

interface TaxObligationsData {
  taxYear: string;
  rulesMeta?: {
    rulesVersion: string;
    taxYear: number;
    updatedAt: string;
    releaseNotes: string;
  };
  statesCatalog?: StateCatalogItem[];
  localPresets?: Array<{ id: string; label: string; ratePct: number }>;
  selectedStateRule?: StateCatalogItem | null;
  disclaimer: string;
  settings: {
    filingStatus: 'single' | 'married_joint' | 'head_of_household';
    filingMode: 'w2_tipped' | 'self_employed';
    stateCode: string;
    stateRatePct: number;
    effectiveStateRatePct: number;
    statePayrollRatePct: number;
    statePayrollLabel: string | null;
    localRatePct: number;
    w2WithheldOverride: number | null;
    annualCapitalGains: number;
    annualPropertyTax: number;
    marginalFederalRatePct: number;
    effectiveTotalRatePct: number;
    ficaOrSeRatePct: number;
  };
  w2PayrollIncome: number;
  cashTipsTotal: number;
  cashTipsCount: number;
  cashTipsThisMonth: number;
  avgTipPerShift: number;
  sideIncomeTotal: number;
  totalUntaxedIncome: number;
  totalGrossIncomeLogged: number;
  monthsTracked: number;
  estAnnualGrossIncome: number;
  annualTotalTaxLiability: number;
  annualIncomeAndPayrollTax: number;
  annualOtherTaxesTotal: number;
  annualLtcgTax: number;
  annualNiitTax: number;
  annualPropertyTax: number;
  deductionApplied: number;
  deductionMethod: 'standard' | 'itemized';
  estAnnualMortgageInterest: number;
  deductibleExpensesTotal: number;
  hsaMedicalTotal: number;
  ytdFedTax: number;
  ytdStateTax: number;
  ytdLocalTax: number;
  ytdStatePayrollTax: number;
  ytdFicaSeTax: number;
  ytdAdditionalMedicare: number;
  ytdInvestTax: number;
  totalEstimatedTaxOwed: number;
  estW2WithheldUsed: number;
  w2WithheldIsAuto: boolean;
  estimatedTaxPaid: number;
  remainingTaxObligation: number;
  setAsidePer100: number;
  nextQuarterlyDeadline: {
    quarter: string;
    label: string;
    date: string;
    daysUntil: number;
  };
  monthlyTipsBreakdown: Array<{
    month: string;
    w2Income: number;
    cashTips: number;
    sideIncome: number;
    totalUntaxed: number;
    shiftCount: number;
    estTaxSetAside: number;
  }>;
}

interface TaxReportPayload {
  summaryByTag: Array<{ tag: string; count: number; total: number; kind?: string }>;
  grandTotal: number;
  transactions: Array<{
    id: string;
    date: string;
    amount: number;
    direction: 'debit' | 'credit';
    store_name: string;
    category: string;
    tax_tag: string;
    notes: string | null;
    account_name: string;
    account_mask: string | null;
    account_color: string;
  }>;
  taxObligations?: TaxObligationsData;
}

export const TaxReportsView: React.FC<Props> = ({ onDataChanged }) => {
  const [selectedTag, setSelectedTag] = useState('');
  const [data, setData] = useState<TaxReportPayload | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);

  // Tax Estimator Settings Form
  const [showSettings, setShowSettings] = useState(false);
  const [filingStatus, setFilingStatus] = useState<'single' | 'married_joint' | 'head_of_household'>('single');
  const [filingMode, setFilingMode] = useState<'w2_tipped' | 'self_employed'>('w2_tipped');
  const [stateCode, setStateCode] = useState('');
  const [stateRatePct, setStateRatePct] = useState('5');
  const [localRatePct, setLocalRatePct] = useState('0');
  const [w2WithheldOverride, setW2WithheldOverride] = useState('');
  const [annualCapitalGains, setAnnualCapitalGains] = useState('0');
  const [annualPropertyTax, setAnnualPropertyTax] = useState('0');

  // Quick Cash Tips / Tax Payment Modal
  const [quickMode, setQuickMode] = useState<'tips' | 'tax_payment' | null>(null);
  const [quickDate, setQuickDate] = useState(new Date().toISOString().slice(0, 10));
  const [quickAmount, setQuickAmount] = useState('');
  const [quickLabel, setQuickLabel] = useState('');
  const [quickNotes, setQuickNotes] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);

  const load = useCallback(async () => {
    const qs = selectedTag ? `?tag=${encodeURIComponent(selectedTag)}` : '';
    const res = await api<TaxReportPayload>(`/tax-report${qs}`);
    setData(res);
    if (res.taxObligations) {
      const s = res.taxObligations.settings;
      setFilingStatus(s.filingStatus);
      setFilingMode(s.filingMode);
      setStateCode(s.stateCode || '');
      setStateRatePct(String(s.effectiveStateRatePct ?? s.stateRatePct));
      setLocalRatePct(String(s.localRatePct ?? 0));
      setW2WithheldOverride(s.w2WithheldOverride !== null ? String(s.w2WithheldOverride) : '');
      setAnnualCapitalGains(String(s.annualCapitalGains ?? 0));
      setAnnualPropertyTax(String(s.annualPropertyTax ?? 0));
    }
  }, [selectedTag]);

  useEffect(() => {
    load();
  }, [load]);

  const downloadCsv = () => {
    downloadTaxCsv(selectedTag);
  };

  // Super easy 1-click state switcher — auto-fills state rate + state payroll tax immediately!
  const handleQuickStateChange = async (nextCode: string) => {
    setStateCode(nextCode);
    await api('/tax-report/settings', {
      method: 'PUT',
      body: JSON.stringify({ stateCode: nextCode }),
    });
    const matched = data?.taxObligations?.statesCatalog?.find((s) => s.code === nextCode);
    setNotice(
      matched
        ? `Updated tax estimate for ${matched.name} (${matched.estRatePct}% state income${matched.payrollLabel ? ` + ${matched.payrollLabel}` : ''}).`
        : 'Switched to custom state tax rate.'
    );
    await load();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await api('/tax-report/settings', {
      method: 'PUT',
      body: JSON.stringify({
        filingStatus,
        filingMode,
        stateCode,
        stateRatePct: Number(stateRatePct || 0),
        localRatePct: Number(localRatePct || 0),
        w2WithheldOverride: w2WithheldOverride.trim() === '' ? null : Number(w2WithheldOverride),
        annualCapitalGains: Number(annualCapitalGains || 0),
        annualPropertyTax: Number(annualPropertyTax || 0),
      }),
    });
    setShowSettings(false);
    setNotice('Saved your tax profile and recalculated all applicable taxes.');
    await load();
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await api<{ rulesVersion: string; taxYear: number; updatedAt: string }>('/tax-report/check-updates', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(`Tax rules are up to date — v${res.rulesVersion} (Tax Year ${res.taxYear}, updated ${res.updatedAt}).`);
      await load();
    } finally {
      setCheckingUpdates(false);
    }
  };

  const openQuickModal = (mode: 'tips' | 'tax_payment') => {
    setQuickMode(mode);
    setQuickDate(new Date().toISOString().slice(0, 10));
    setQuickAmount('');
    setQuickLabel(mode === 'tips' ? 'Cash Tips — Shift' : 'IRS / State Estimated Tax Payment');
    setQuickNotes(mode === 'tips' ? '' : 'Quarterly estimated payment');
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickMode) return;
    setQuickSaving(true);
    try {
      const isTips = quickMode === 'tips';
      await api('/transactions', {
        method: 'POST',
        body: JSON.stringify({
          account_id: '__cash__',
          update_source_balance: true,
          date: quickDate,
          raw_name: quickLabel.trim() || (isTips ? 'Cash Tips — Shift' : 'Estimated Tax Payment'),
          amount: Math.abs(Number(quickAmount)),
          direction: isTips ? 'credit' : 'debit',
          category: isTips ? 'Income' : 'Taxes',
          tax_tag: isTips ? 'Cash Tips (Taxable)' : 'Estimated Tax Payment',
          notes: quickNotes.trim() || null,
        }),
      });
      setQuickMode(null);
      setNotice(
        isTips
          ? `Logged ${fmtMoney(Number(quickAmount))} in Cash Tips (synced to Cash on Hand & Tax Estimator).`
          : `Logged ${fmtMoney(Number(quickAmount))} Estimated Tax Payment.`
      );
      await load();
      onDataChanged?.();
    } finally {
      setQuickSaving(false);
    }
  };

  if (!data) return <div style={{ color: 'var(--text-muted)' }}>Calculating tax liability &amp; tip report...</div>;

  const ob = data.taxObligations;
  const statesCatalog = ob?.statesCatalog || [];
  const localPresets = ob?.localPresets || [];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Tax Obligations, State Taxes &amp; Cash Tips</h1>
          <p className="page-subtitle">
            Pick your state, log cash tips or side income, and get a plain-English estimate of
            Federal, State, State Payroll/PFML, Local/City, FICA/SE, Capital Gains, and Property Taxes.
          </p>
        </div>
        <div className="toolbar">
          <button
            type="button"
            className="btn btn-emerald btn-sm"
            onClick={() => openQuickModal('tips')}
          >
            <Banknote size={14} /> + Log Cash Tips
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => openQuickModal('tax_payment')}
          >
            <Plus size={14} /> Log Tax Payment
          </button>
          <button
            type="button"
            className={`btn btn-sm ${showSettings ? 'btn-primary' : ''}`}
            onClick={() => setShowSettings((s) => !s)}
          >
            <SlidersHorizontal size={14} /> All Tax Settings
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={downloadCsv}>
            <Download size={14} /> Export CSV
          </button>
        </div>
      </div>

      {notice && <div className="alert-banner alert-success">{notice}</div>}

      {/* Prominent Estimate-Only Disclaimer */}
      {ob && (
        <div
          className="alert-banner alert-violet"
          style={{ marginBottom: 14, alignItems: 'flex-start', lineHeight: 1.45 }}
        >
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span style={{ fontSize: 12.5 }}>
            <strong>Estimate Only (Planning Guide):</strong> {ob.disclaimer}
          </span>
        </div>
      )}

      {/* Super-Easy 1-Click State Picker + Rules Version Bar */}
      {ob && (
        <div
          className="card"
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            borderColor: 'rgba(16, 185, 129, 0.3)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: '1 1 320px' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
              <MapPin size={15} color="#10b981" /> Your State:
            </span>
            <select
              className="select"
              style={{ minWidth: 230 }}
              value={stateCode}
              onChange={(e) => handleQuickStateChange(e.target.value)}
              aria-label="Select your U.S. State for State Tax Calculation"
            >
              <option value="">General Estimate (Custom {ob.settings.effectiveStateRatePct}%)</option>
              {statesCatalog.map((st) => (
                <option key={st.code} value={st.code}>
                  {st.name} ({st.code}) —{' '}
                  {st.type === 'none'
                    ? '0% No Income Tax'
                    : st.type === 'flat'
                      ? `${st.estRatePct}% Flat`
                      : `~${st.estRatePct}% Est. (up to ${st.topRatePct}%)`}
                  {st.payrollTaxPct > 0 ? ` + ${st.payrollLabel}` : ''}
                </option>
              ))}
            </select>
            {ob.selectedStateRule && (
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {ob.selectedStateRule.note}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {ob.rulesMeta && (
              <span className="pill pill-fuzzy" title={ob.rulesMeta.releaseNotes}>
                Tax Rules v{ob.rulesMeta.rulesVersion} ({ob.rulesMeta.taxYear})
              </span>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={checkingUpdates}
              onClick={handleCheckUpdates}
              title="Check for updated IRS brackets, state tax rates, and FICA caps"
            >
              <RefreshCw size={13} /> {checkingUpdates ? 'Checking...' : 'Check Tax Updates'}
            </button>
          </div>
        </div>
      )}

      {/* Configurable Full Tax Profile Bar (Filing Status, State, Local, Capital Gains, Property Tax) */}
      {showSettings && ob && (
        <form
          onSubmit={handleSaveSettings}
          className="card"
          style={{ marginBottom: 16, borderColor: 'rgba(99, 102, 241, 0.45)' }}
        >
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div className="card-title">
              <Calculator size={15} color="#818cf8" /> Complete Tax Profile (Federal, State, Local &amp; Other Taxes)
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: 12, alignItems: 'end' }}>
            <div className="field">
              <label>Filing Status</label>
              <select
                className="select"
                value={filingStatus}
                onChange={(e) => setFilingStatus(e.target.value as 'single' | 'married_joint' | 'head_of_household')}
              >
                <option value="single">Single (Std Ded. $15,000)</option>
                <option value="married_joint">Married Filing Jointly ($30,000)</option>
                <option value="head_of_household">Head of Household ($22,500)</option>
              </select>
            </div>
            <div className="field">
              <label>Job / Tip Type</label>
              <select
                className="select"
                value={filingMode}
                onChange={(e) => setFilingMode(e.target.value as 'w2_tipped' | 'self_employed')}
              >
                <option value="w2_tipped">W-2 / Tipped Employee (7.65% FICA)</option>
                <option value="self_employed">1099 / Self-Employed (15.3% SE Tax)</option>
              </select>
            </div>
            <div className="field">
              <label>State Income Tax Rate (%)</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="15"
                className="input mono"
                value={stateRatePct}
                onChange={(e) => setStateRatePct(e.target.value)}
              />
            </div>
            <div className="field">
              <label>City / Local Income Tax Preset</label>
              <select
                className="select"
                value=""
                onChange={(e) => {
                  if (e.target.value !== '') setLocalRatePct(e.target.value);
                }}
              >
                <option value="">Quick pick a city/county...</option>
                {localPresets.map((lp) => (
                  <option key={lp.id} value={String(lp.ratePct)}>
                    {lp.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Local / City Tax Rate (%)</label>
              <input
                type="number"
                step="0.05"
                min="0"
                max="10"
                className="input mono"
                value={localRatePct}
                onChange={(e) => setLocalRatePct(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Est. Annual Capital Gains ($)</label>
              <input
                type="number"
                step="100"
                min="0"
                className="input mono"
                value={annualCapitalGains}
                onChange={(e) => setAnnualCapitalGains(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Annual Property Tax ($, optional)</label>
              <input
                type="number"
                step="100"
                min="0"
                className="input mono"
                value={annualPropertyTax}
                onChange={(e) => setAnnualPropertyTax(e.target.value)}
              />
            </div>
            <div className="field">
              <label>W-2 Tax Already Withheld ($, optional)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                className="input mono"
                placeholder={`Auto: ${ob.estW2WithheldUsed}`}
                value={w2WithheldOverride}
                onChange={(e) => setW2WithheldOverride(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Save &amp; Recalculate
            </button>
          </div>
        </form>
      )}

      {/* Comprehensive Estimated Tax Liability & Cash Tips KPIs */}
      {ob && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card">
              <div className="kpi-label">
                <span>All Income Inspected</span>
                <Banknote size={15} color="#10b981" />
              </div>
              <div className="kpi-value mono" style={{ color: '#34d399' }}>
                {fmtMoney(ob.totalGrossIncomeLogged)}
              </div>
              <div className="kpi-sub">
                W-2 {fmtMoney(ob.w2PayrollIncome)} · Cash Tips {fmtMoney(ob.cashTipsTotal)}
                {ob.sideIncomeTotal > 0 && ` · 1099 ${fmtMoney(ob.sideIncomeTotal)}`}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                Est. annualized pace: {fmtMoney(ob.estAnnualGrossIncome)}/yr ({ob.monthsTracked} mo tracked)
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">
                <span>Est. Tax Liability (Logged Period)</span>
                <Calculator size={15} color="#f59e0b" />
              </div>
              <div className="kpi-value mono" style={{ color: '#fbbf24' }}>
                {fmtMoney(ob.totalEstimatedTaxOwed)}
              </div>
              <div className="kpi-sub">
                Fed {fmtMoney(ob.ytdFedTax)} · State {fmtMoney(ob.ytdStateTax)} · FICA/SE{' '}
                {fmtMoney(ob.ytdFicaSeTax)}
                {ob.ytdLocalTax + ob.ytdStatePayrollTax > 0 &&
                  ` · Other ${fmtMoney(ob.ytdLocalTax + ob.ytdStatePayrollTax)}`}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>
                ~{ob.settings.effectiveTotalRatePct}% effective ({ob.settings.marginalFederalRatePct}% fed ·{' '}
                {ob.selectedStateRule ? `${ob.selectedStateRule.code} ${ob.settings.effectiveStateRatePct}%` : `${ob.settings.effectiveStateRatePct}% state`})
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">
                <span>Est. Tax Reserve Needed</span>
                <AlertTriangle size={15} color={ob.remainingTaxObligation > 0 ? '#fb7185' : '#10b981'} />
              </div>
              <div
                className="kpi-value mono"
                style={{ color: ob.remainingTaxObligation > 0 ? '#fda4af' : '#34d399' }}
              >
                {fmtMoney(ob.remainingTaxObligation)}
              </div>
              <div className="kpi-sub">
                After {fmtMoney(ob.estW2WithheldUsed)} {ob.w2WithheldIsAuto ? 'est. ' : ''}W-2 withheld
                {ob.estimatedTaxPaid > 0 && ` & ${fmtMoney(ob.estimatedTaxPaid)} paid`}
              </div>
              <div style={{ fontSize: 11, color: '#a5b4fc', marginTop: 2, display: 'flex', alignItems: 'center', gap: 4 }}>
                <CalendarClock size={11} /> Next IRS {ob.nextQuarterlyDeadline.quarter} est. deadline:{' '}
                {ob.nextQuarterlyDeadline.label} ({ob.nextQuarterlyDeadline.daysUntil}d)
              </div>
            </div>

            <div className="kpi-card">
              <div className="kpi-label">
                <span>Cash Tips &amp; Set-Aside Rule</span>
                <Banknote size={15} color="#38bdf8" />
              </div>
              <div className="kpi-value mono" style={{ color: '#38bdf8' }}>
                {fmtMoney(ob.cashTipsTotal)}
              </div>
              <div className="kpi-sub">
                {ob.cashTipsCount} shift{ob.cashTipsCount === 1 ? '' : 's'} · Avg{' '}
                {fmtMoney(ob.avgTipPerShift)}/shift · This mo {fmtMoney(ob.cashTipsThisMonth)}
              </div>
              <div style={{ fontSize: 11.5, color: '#34d399', marginTop: 2, fontWeight: 600 }}>
                Tip rule of thumb: set aside ~{fmtMoney(ob.setAsidePer100)} per $100 in cash tips
              </div>
            </div>
          </div>

          {/* Full Breakdown Card: Every Applicable Tax Line */}
          <div className="dashboard-grid" style={{ marginBottom: 16 }}>
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <Calculator size={16} color="#fbbf24" /> Every Applicable Tax (Estimate Breakdown)
                </div>
                <span className="pill pill-fuzzy">Estimate Only</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    Federal Income Tax ({ob.settings.marginalFederalRatePct}% top bracket ·{' '}
                    {ob.deductionMethod === 'itemized' ? 'Itemized' : 'Standard'} {fmtMoney(ob.deductionApplied)})
                  </span>
                  <strong className="mono">{fmtMoney(ob.ytdFedTax)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    State Income Tax (
                    {ob.selectedStateRule ? `${ob.selectedStateRule.name}` : 'Custom'} ·{' '}
                    {ob.settings.effectiveStateRatePct}%)
                  </span>
                  <strong className="mono">{fmtMoney(ob.ytdStateTax)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-muted)' }}>
                    FICA / Self-Employment Tax ({ob.settings.filingMode === 'self_employed' ? '15.3% SE' : '7.65% SS + Med'})
                    {ob.ytdAdditionalMedicare > 0 && ` incl. +0.9% Add'l Med`}
                  </span>
                  <strong className="mono">{fmtMoney(ob.ytdFicaSeTax)}</strong>
                </div>
                {ob.settings.statePayrollRatePct > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>
                      State Payroll / Disability / Paid Leave ({ob.settings.statePayrollLabel})
                    </span>
                    <strong className="mono">{fmtMoney(ob.ytdStatePayrollTax)}</strong>
                  </div>
                )}
                {ob.settings.localRatePct > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>
                      Local / City / County Income Tax ({ob.settings.localRatePct}%)
                    </span>
                    <strong className="mono">{fmtMoney(ob.ytdLocalTax)}</strong>
                  </div>
                )}
                {(ob.annualLtcgTax > 0 || ob.annualNiitTax > 0) && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>
                      Capital Gains (LTCG){ob.annualNiitTax > 0 ? ' + 3.8% NIIT Surtax' : ''}
                    </span>
                    <strong className="mono">{fmtMoney(ob.ytdInvestTax)}</strong>
                  </div>
                )}
                {ob.annualPropertyTax > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--text-muted)' }}>Annual Property Tax (incl. in SALT check)</span>
                    <strong className="mono">{fmtMoney(ob.annualPropertyTax)}/yr</strong>
                  </div>
                )}

                <div style={{ fontSize: 11.5, color: 'var(--text-dim)', paddingTop: 4, borderTop: '1px solid var(--border)' }}>
                  Deductions inspected: Tax-Deductible expenses ({fmtMoney(ob.deductibleExpensesTotal)}), HSA/Medical (
                  {fmtMoney(ob.hsaMedicalTotal)})
                  {ob.estAnnualMortgageInterest > 0 &&
                    `, Mortgage Interest (~${fmtMoney(ob.estAnnualMortgageInterest)}/yr)`}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 4 }}>
                  <span style={{ color: 'var(--text-muted)' }}>Est. Annualized Total Tax Burden</span>
                  <strong className="mono" style={{ color: '#fbbf24' }}>~{fmtMoney(ob.annualTotalTaxLiability)}/yr</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontWeight: 600 }}>Est. Remaining Tax Reserve to Set Aside Now</span>
                  <strong className="mono" style={{ color: ob.remainingTaxObligation > 0 ? '#fda4af' : '#34d399', fontSize: 15 }}>
                    {fmtMoney(ob.remainingTaxObligation)}
                  </strong>
                </div>
              </div>
            </div>

            {/* Monthly Cash Tips & Set-Aside Ledger */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">
                  <Banknote size={16} color="#10b981" /> Monthly Income, Cash Tips &amp; Tax Set-Aside
                </div>
              </div>
              {ob.monthlyTipsBreakdown.length > 0 ? (
                <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th style={{ textAlign: 'right' }}>W-2 Pay</th>
                        <th style={{ textAlign: 'right' }}>Cash Tips</th>
                        <th style={{ textAlign: 'right' }}>Est. Set-Aside</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ob.monthlyTipsBreakdown.map((m) => (
                        <tr key={m.month}>
                          <td className="mono">
                            <strong>{m.month}</strong>
                            {m.shiftCount > 0 && (
                              <span style={{ fontSize: 11, color: 'var(--text-dim)', marginLeft: 6 }}>
                                ({m.shiftCount} shift{m.shiftCount === 1 ? '' : 's'})
                              </span>
                            )}
                          </td>
                          <td className="mono" style={{ textAlign: 'right', color: 'var(--text-muted)' }}>
                            {fmtMoney(m.w2Income)}
                          </td>
                          <td className="mono" style={{ textAlign: 'right', color: '#34d399', fontWeight: 600 }}>
                            {fmtMoney(m.cashTips + m.sideIncome)}
                          </td>
                          <td className="mono" style={{ textAlign: 'right', color: '#fbbf24', fontWeight: 600 }}>
                            {fmtMoney(m.estTaxSetAside)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ padding: '18px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                  Click <strong>+ Log Cash Tips</strong> above after a shift to track your cash tips
                  and automatically see how much to set aside for taxes each month.
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Tag Filter Cards */}
      <div className="kpi-grid">
        <div
          className="kpi-card"
          style={{
            cursor: 'pointer',
            borderColor: !selectedTag ? 'var(--accent)' : undefined,
          }}
          onClick={() => setSelectedTag('')}
        >
          <div className="kpi-label">
            <span>All Tagged Tax / Tip Entries</span>
            <FileSpreadsheet size={15} color="#818cf8" />
          </div>
          <div className="kpi-value mono">{fmtMoney(data.grandTotal)}</div>
          <div className="kpi-sub">{data.transactions.length} tagged transaction(s)</div>
        </div>

        {data.summaryByTag.map((s) => (
          <div
            key={s.tag}
            className="kpi-card"
            style={{
              cursor: 'pointer',
              borderColor: selectedTag === s.tag ? '#10b981' : undefined,
            }}
            onClick={() => setSelectedTag(selectedTag === s.tag ? '' : s.tag)}
          >
            <div className="kpi-label">
              <span>{s.tag}</span>
              <Tag size={14} color={s.kind === 'income' ? '#38bdf8' : '#10b981'} />
            </div>
            <div className="kpi-value mono" style={{ color: s.kind === 'income' ? '#38bdf8' : '#34d399' }}>
              {fmtMoney(s.total)}
            </div>
            <div className="kpi-sub">{s.count} entry(ies) — click to filter</div>
          </div>
        ))}
      </div>

      {/* Tagged Transactions Table */}
      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Tag</th>
                <th>Description &amp; Notes</th>
                <th>Account / Source</th>
                <th>Category</th>
                <th style={{ textAlign: 'right' }}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {data.transactions.map((t) => (
                <tr key={t.id}>
                  <td className="mono" style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                    {t.date}
                  </td>
                  <td>
                    <span className="pill pill-credit">{t.tax_tag}</span>
                  </td>
                  <td>
                    <strong>{t.store_name}</strong>
                    {t.notes && (
                      <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>{t.notes}</div>
                    )}
                  </td>
                  <td>
                    <span className="account-tag">
                      <span className="account-dot" style={{ background: t.account_color }} />
                      {t.account_name} {t.account_mask ? `••${t.account_mask}` : ''}
                    </span>
                  </td>
                  <td>{t.category}</td>
                  <td
                    className="mono"
                    style={{
                      textAlign: 'right',
                      fontWeight: 600,
                      color: t.direction === 'credit' ? '#34d399' : undefined,
                    }}
                  >
                    {t.direction === 'credit' ? '+' : ''}
                    {fmtMoney(t.amount)}
                  </td>
                </tr>
              ))}
              {data.transactions.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', padding: 26, color: 'var(--text-muted)' }}>
                    No tagged tax or tip entries yet. Log cash tips above or tag any transaction in the Ledger.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Quick Log Cash Tips / Estimated Tax Payment Modal */}
      {quickMode && (
        <div className="modal-backdrop" onClick={() => setQuickMode(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>
              {quickMode === 'tips' ? '💵 Log Cash Tips (Shift Entry)' : '🧾 Log Estimated Tax Payment'}
            </h3>
            <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 14 }}>
              {quickMode === 'tips'
                ? 'Adds directly to your Cash on Hand balance, counts toward your income & cycle projections, and updates your estimated tax reserve automatically.'
                : 'Records a quarterly federal or state estimated tax payment and subtracts it from your remaining estimated tax reserve.'}
            </p>
            <form onSubmit={handleQuickSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div className="form-grid">
                <div className="field">
                  <label>Date</label>
                  <input
                    type="date"
                    className="input"
                    value={quickDate}
                    onChange={(e) => setQuickDate(e.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label>Amount ($)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    className="input mono"
                    placeholder={quickMode === 'tips' ? 'e.g., 185.00' : 'e.g., 450.00'}
                    value={quickAmount}
                    onChange={(e) => setQuickAmount(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
              </div>

              <div className="field">
                <label>Description</label>
                <input
                  className="input"
                  value={quickLabel}
                  onChange={(e) => setQuickLabel(e.target.value)}
                  placeholder={quickMode === 'tips' ? 'e.g., Friday Dinner Shift Tips' : 'IRS Q1 Estimated Tax'}
                  required
                />
              </div>

              <div className="field">
                <label>Shift / Payment Notes (optional)</label>
                <input
                  className="input"
                  value={quickNotes}
                  onChange={(e) => setQuickNotes(e.target.value)}
                  placeholder={quickMode === 'tips' ? 'e.g., 6 hrs · patio section · $25 tip-out' : 'Confirmation #'}
                />
              </div>

              {quickMode === 'tips' && ob && Number(quickAmount) > 0 && (
                <div
                  style={{
                    padding: '9px 12px',
                    borderRadius: 9,
                    background: 'rgba(16, 185, 129, 0.1)',
                    border: '1px solid rgba(16, 185, 129, 0.3)',
                    fontSize: 12.5,
                  }}
                >
                  Est. tax set-aside for this shift (~{ob.setAsidePer100}% incl. Federal, State
                  {ob.settings.localRatePct > 0 ? ', Local' : ''} &amp; FICA):{' '}
                  <strong className="mono" style={{ color: '#34d399' }}>
                    {fmtMoney(Number(quickAmount) * (ob.setAsidePer100 / 100))}
                  </strong>{' '}
                  <span style={{ color: 'var(--text-muted)' }}>(estimate only)</span>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
                <button type="button" className="btn" onClick={() => setQuickMode(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={quickSaving}>
                  {quickSaving ? 'Saving...' : quickMode === 'tips' ? 'Save Cash Tips' : 'Save Tax Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
