import { Compass } from 'lucide-react';
import type { MacroDriverItem, MacroRadarSummary } from '../../shared/idxTypes.ts';
import { formatSignedPct } from '../lib/formatters.ts';

interface MacroRadarStripProps {
  macroRadar: MacroRadarSummary | null;
  compactOvernight?: boolean;
  onSelectSector?: (sector: string) => void;
}

function formatDriverValue(driver: MacroDriverItem): string {
  if (driver.id === 'USDIDR') {
    return `Rp ${driver.lastValue.toLocaleString('id-ID')}`;
  }
  if (driver.id === 'US10Y') {
    return `${driver.lastValue.toFixed(2)}%`;
  }
  if (driver.id === 'GOLD' || driver.id === 'OIL') {
    return `$${driver.lastValue.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return driver.lastValue.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getImpactTextClass(impact: MacroDriverItem['idxImpact']): string {
  if (impact === 'POSITIF') return 'text-emerald-700 dark:text-emerald-400';
  if (impact === 'NEGATIF') return 'text-red-700 dark:text-red-400';
  return 'text-slate-600 dark:text-slate-400';
}

function getImpactLabel(impact: MacroDriverItem['idxImpact']): string {
  if (impact === 'POSITIF') return 'Positif IDX';
  if (impact === 'NEGATIF') return 'Tekanan IDX';
  return 'Netral';
}

function getEnvTextClass(env: MacroRadarSummary['foreignFlowEnvironment']): string {
  if (env === 'MENDUKUNG') return 'text-emerald-700 dark:text-emerald-400';
  if (env === 'TERTEKAN') return 'text-red-700 dark:text-red-400';
  return 'text-slate-700 dark:text-slate-300';
}

function getEnvLabel(env: MacroRadarSummary['foreignFlowEnvironment']): string {
  if (env === 'MENDUKUNG') return 'Mendukung (Risk-On)';
  if (env === 'TERTEKAN') return 'Tertekan (Risk-Off)';
  return 'Netral';
}

export function MacroRadarStrip({
  macroRadar,
  compactOvernight = false,
  onSelectSector,
}: MacroRadarStripProps) {
  if (!macroRadar || macroRadar.drivers.length === 0) {
    return null;
  }

  const displayedDrivers = compactOvernight
    ? macroRadar.drivers.filter((d) => d.id === 'SP500' || d.id === 'USDIDR' || d.id === 'US10Y')
    : macroRadar.drivers;

  return (
    <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Header Strip */}
      <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-3.5 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <Compass className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
              {compactOvernight
                ? 'Radar Risiko Menginap (Overnight BSJP)'
                : 'Radar Penggerak Makro, Komoditas & Aliran Asing'}
            </span>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              ·
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              Iklim Asing:{' '}
              <strong className={`font-semibold ${getEnvTextClass(macroRadar.foreignFlowEnvironment)}`}>
                {getEnvLabel(macroRadar.foreignFlowEnvironment)}
              </strong>
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            {macroRadar.headline}
          </p>
        </div>

        {/* Sector Rotation Summary (Unboxed metadata separated by middle dots) */}
        {!compactOvernight &&
          (macroRadar.favoredSectors.length > 0 || macroRadar.pressuredSectors.length > 0) && (
            <div className="flex flex-col gap-1 text-xs lg:items-end lg:text-right">
              {macroRadar.favoredSectors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    Sektor Didukung:
                  </span>
                  {macroRadar.favoredSectors.map((sec, idx) => (
                    <span key={sec} className="inline-flex items-center gap-1.5">
                      {idx > 0 && <span aria-hidden="true">·</span>}
                      {onSelectSector ? (
                        <button
                          type="button"
                          onClick={() => onSelectSector(sec)}
                          className="font-medium text-slate-800 underline-offset-2 hover:underline dark:text-slate-200"
                        >
                          {sec}
                        </button>
                      ) : (
                        <span className="font-medium text-slate-800 dark:text-slate-200">{sec}</span>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {macroRadar.pressuredSectors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-slate-500 dark:text-slate-400">
                  <span className="font-medium text-red-700 dark:text-red-400">
                    Sektor Tertekan:
                  </span>
                  {macroRadar.pressuredSectors.map((sec, idx) => (
                    <span key={sec} className="inline-flex items-center gap-1.5">
                      {idx > 0 && <span aria-hidden="true">·</span>}
                      {onSelectSector ? (
                        <button
                          type="button"
                          onClick={() => onSelectSector(sec)}
                          className="font-medium text-slate-700 underline-offset-2 hover:underline dark:text-slate-300"
                        >
                          {sec}
                        </button>
                      ) : (
                        <span className="font-medium text-slate-700 dark:text-slate-300">{sec}</span>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
      </div>

      {/* Responsive Driver Grid */}
      <div
        className={`grid grid-cols-1 divide-y divide-slate-200 sm:grid-cols-2 lg:divide-x lg:divide-y-0 dark:divide-slate-800 ${
          compactOvernight ? 'lg:grid-cols-3' : 'lg:grid-cols-5'
        }`}
      >
        {displayedDrivers.map((driver) => {
          const isUp = driver.change1dPct >= 0;
          return (
            <div key={driver.id} className="p-4">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {driver.symbol}
                </span>
                <span className={`font-semibold ${getImpactTextClass(driver.idxImpact)}`}>
                  {getImpactLabel(driver.idxImpact)}
                </span>
              </div>

              <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono tabular-nums">
                <span className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {formatDriverValue(driver)}
                </span>
                <span
                  className={`text-xs font-medium ${
                    isUp
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-red-700 dark:text-red-400'
                  }`}
                >
                  {formatSignedPct(driver.change1dPct)}
                </span>
              </div>

              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="truncate">{driver.name}</span>
                <span className="ml-2 shrink-0 font-mono tabular-nums">
                  5H {formatSignedPct(driver.change5dPct)}
                </span>
              </div>

              <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                {driver.summary}
              </p>
            </div>
          );
        })}
      </div>
    </section>
  );
}
