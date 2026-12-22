import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Globe,
  RefreshCw,
  Square,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import { computeRestaurantTranslationCoverage } from '../../services/translationHelpers';
import {
  BackfillProgress,
  backfillRestaurantTranslations,
  fetchTranslationEngineStatus,
  loadTranslationsForRestaurant,
  readCachedTranslationsMap,
  TranslationEngineStatus,
} from '../../services/translationService';
import { Category, MenuItem, Restaurant, TranslationEntryMap } from '../../types/menu';

interface TranslationBackfillPanelProps {
  restaurants: Restaurant[];
  categories: Category[];
  menuItems: MenuItem[];
  isSuperAdmin: boolean;
  defaultCollapsed?: boolean;
  onTranslationsUpdated?: (restaurantId: string, mergedMap: TranslationEntryMap) => void;
}

interface VenueCoverageSummary {
  restaurantId: string;
  restaurantName: string;
  percent: number;
  translatedPairs: number;
  totalPairs: number;
  missingFieldCount: number;
  schemaMissing: boolean;
}

export const TranslationBackfillPanel: React.FC<TranslationBackfillPanelProps> = ({
  restaurants,
  categories,
  menuItems,
  isSuperAdmin,
  defaultCollapsed = false,
  onTranslationsUpdated,
}) => {
  const { language } = useLanguage();
  const { showToast } = useToast();
  const isFr = language === 'fr';

  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [status, setStatus] = useState<TranslationEngineStatus | null>(null);
  const [summaries, setSummaries] = useState<VenueCoverageSummary[]>([]);
  const [loadingCoverage, setLoadingCoverage] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BackfillProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [schemaMissingWarning, setSchemaMissingWarning] = useState(false);
  const stopRef = useRef(false);

  const computeLocalSummaries = useCallback((): VenueCoverageSummary[] => {
    return restaurants.map((rest) => {
      const cached = readCachedTranslationsMap(rest.id);
      const cov = computeRestaurantTranslationCoverage(rest, categories, menuItems, cached);
      return {
        restaurantId: rest.id,
        restaurantName: rest.name,
        percent: cov.percent,
        translatedPairs: cov.translatedPairs,
        totalPairs: cov.totalPairs,
        missingFieldCount: cov.missingFields.length,
        schemaMissing: false,
      };
    });
  }, [restaurants, categories, menuItems]);

  const refreshCoverage = useCallback(async () => {
    setLoadingCoverage(true);
    try {
      const engine = await fetchTranslationEngineStatus(true);
      setStatus(engine);

      const nextSummaries: VenueCoverageSummary[] = [];
      let anyMissingSchema = false;

      for (const rest of restaurants) {
        const loaded = await loadTranslationsForRestaurant(rest.id);
        if (loaded.schemaMissing) anyMissingSchema = true;
        const cov = computeRestaurantTranslationCoverage(
          rest,
          categories,
          menuItems,
          loaded.entries
        );
        nextSummaries.push({
          restaurantId: rest.id,
          restaurantName: rest.name,
          percent: cov.percent,
          translatedPairs: cov.translatedPairs,
          totalPairs: cov.totalPairs,
          missingFieldCount: cov.missingFields.length,
          schemaMissing: loaded.schemaMissing,
        });
      }

      setSchemaMissingWarning(anyMissingSchema);
      setSummaries(nextSummaries);
    } finally {
      setLoadingCoverage(false);
    }
  }, [restaurants, categories, menuItems]);

  useEffect(() => {
    setSummaries(computeLocalSummaries());
  }, [computeLocalSummaries]);

  useEffect(() => {
    if (!collapsed) {
      void refreshCoverage();
    }
  }, [collapsed, refreshCoverage]);

  const runBackfillFor = async (targets: Restaurant[]) => {
    if (running || targets.length === 0) return;
    stopRef.current = false;
    setRunning(true);
    setErrorMsg(null);
    setProgress(null);

    let totalNewRecords = 0;
    let lastErr: string | null = null;
    let sawSchemaMissing = false;

    try {
      for (const rest of targets) {
        if (stopRef.current) break;

        const res = await backfillRestaurantTranslations({
          restaurant: rest,
          categories,
          menuItems,
          shouldStop: () => stopRef.current,
          onProgress: (p) => setProgress(p),
          onUpdated: (restId, mergedMap) => {
            onTranslationsUpdated?.(restId, mergedMap);
            const cov = computeRestaurantTranslationCoverage(rest, categories, menuItems, mergedMap);
            setSummaries((prev) =>
              prev.map((s) =>
                s.restaurantId === restId
                  ? {
                      ...s,
                      percent: cov.percent,
                      translatedPairs: cov.translatedPairs,
                      totalPairs: cov.totalPairs,
                      missingFieldCount: cov.missingFields.length,
                    }
                  : s
              )
            );
          },
        });

        totalNewRecords += res.translatedRecords;
        if (res.schemaMissing) sawSchemaMissing = true;
        if (res.lastError) {
          lastErr = res.lastError;
          break;
        }
      }

      if (sawSchemaMissing) {
        setSchemaMissingWarning(true);
      }
      if (lastErr) {
        setErrorMsg(lastErr);
        showToast(lastErr, 'error');
      } else if (stopRef.current) {
        showToast(
          isFr
            ? `Traduction mise en pause (${totalNewRecords} traductions enregistrées).`
            : `Translation paused (${totalNewRecords} translations saved).`,
          'info'
        );
      } else if (totalNewRecords > 0) {
        showToast(
          isFr
            ? `${totalNewRecords} traductions enregistrées dans les 15 langues.`
            : `${totalNewRecords} translations saved across 15 languages.`
        );
      } else {
        showToast(
          isFr ? 'Tous les contenus sont déjà traduits.' : 'All menu contents are already translated.',
          'info'
        );
      }
    } finally {
      setRunning(false);
    }
  };

  const totalMissingFields = summaries.reduce((sum, s) => sum + s.missingFieldCount, 0);
  const progressPct =
    progress && progress.totalFields > 0
      ? Math.min(100, Math.round((progress.completedFields / progress.totalFields) * 100))
      : 0;

  return (
    <div className="rounded-2xl bg-[#141418] border border-zinc-800 overflow-hidden">
      <button
        type="button"
        onClick={() => setCollapsed((prev) => !prev)}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-start hover:bg-zinc-900/60 transition cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Globe className="w-4 h-4 text-orange-400 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">
              {isFr
                ? 'Traduction automatique des menus (15 langues)'
                : 'Automatic menu translation (15 languages)'}
            </p>
            <p className="text-xs text-zinc-400 truncate">
              {isFr
                ? 'Vous continuez à saisir uniquement en FR / EN. Les 13 autres langues sont traduites côté serveur.'
                : 'Keep editing in FR / EN only. The other 13 languages are translated server-side.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`text-xs font-mono tabular-nums ${
              totalMissingFields === 0 ? 'text-emerald-400' : 'text-orange-300'
            }`}
          >
            {totalMissingFields === 0
              ? isFr
                ? 'À jour'
                : 'Up to date'
              : isFr
              ? `${totalMissingFields} à traduire`
              : `${totalMissingFields} pending`}
          </span>
          {collapsed ? (
            <ChevronDown className="w-4 h-4 text-zinc-400" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-4 h-4 text-zinc-400" aria-hidden="true" />
          )}
        </div>
      </button>

      {!collapsed && (
        <div className="px-5 pb-5 pt-2 border-t border-zinc-800 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <span>
              {status
                ? status.externalCallsDisabled || status.provider === 'disabled'
                  ? isFr
                    ? 'Traduction externe désactivée (0 $ garanti). Les traductions déjà enregistrées restent affichées ; sinon FR / EN.'
                    : 'External translation disabled ($0 guaranteed). Existing saved translations remain visible; otherwise FR / EN.'
                  : status.configured
                  ? isFr
                    ? `Moteur actif : ${status.model}`
                    : `Engine ready: ${status.model}`
                  : isFr
                  ? 'Aucun moteur de traduction externe configuré.'
                  : 'No external translation engine configured.'
                : isFr
                ? 'Vérification du moteur serveur…'
                : 'Checking server translation engine…'}
            </span>

            <button
              type="button"
              onClick={() => void refreshCoverage()}
              disabled={loadingCoverage || running}
              className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs text-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingCoverage ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isFr ? 'Actualiser' : 'Refresh'}</span>
            </button>
          </div>

          {schemaMissingWarning && (
            <div className="rounded-xl bg-amber-950/40 border border-amber-600/40 p-3 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" aria-hidden="true" />
              <p>
                {isFr
                  ? 'La table Supabase content_translations n’est pas encore installée. Exécutez la migration supabase/migrations/20261222_content_translations.sql dans SQL Editor pour partager les traductions avec tous vos clients.'
                  : 'The Supabase content_translations table is not installed yet. Run supabase/migrations/20261222_content_translations.sql in SQL Editor to share translations across all customers.'}
              </p>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-red-950/50 border border-red-700/50 p-3 flex items-start gap-2.5 text-xs text-red-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
              <p>{errorMsg}</p>
            </div>
          )}

          {progress && (
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-white truncate">{progress.restaurantName}</span>
                <span className="font-mono text-orange-300 tabular-nums shrink-0">
                  {progress.completedFields}/{progress.totalFields} ({progressPct}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-red-600 to-orange-500 transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <p className="text-[11px] text-zinc-400 tabular-nums">
                {isFr
                  ? `${progress.translatedRecords} traductions créées · ${progress.callsMade} appel(s)`
                  : `${progress.translatedRecords} translations created · ${progress.callsMade} call(s)`}
                {progress.failedFields > 0
                  ? isFr
                    ? ` · ${progress.failedFields} échec(s)`
                    : ` · ${progress.failedFields} failed`
                  : ''}
              </p>
            </div>
          )}

          <div className="space-y-2.5">
            {summaries.map((summary) => {
              const targetRest = restaurants.find((r) => r.id === summary.restaurantId);
              return (
                <div
                  key={summary.restaurantId}
                  className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {summary.restaurantName}
                      </span>
                      <span className="text-xs font-mono tabular-nums text-zinc-300 shrink-0">
                        {summary.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          summary.percent >= 100 ? 'bg-emerald-500' : 'bg-orange-500'
                        }`}
                        style={{ width: `${summary.percent}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400 tabular-nums flex items-center gap-1.5">
                      {summary.missingFieldCount === 0 ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                          <span>
                            {isFr
                              ? `${summary.translatedPairs}/${summary.totalPairs} traductions prêtes`
                              : `${summary.translatedPairs}/${summary.totalPairs} translations ready`}
                          </span>
                        </>
                      ) : (
                        <span>
                          {isFr
                            ? `${summary.translatedPairs}/${summary.totalPairs} prêtes · ${summary.missingFieldCount} champ(s) manquant(s)`
                            : `${summary.translatedPairs}/${summary.totalPairs} ready · ${summary.missingFieldCount} field(s) missing`}
                        </span>
                      )}
                    </p>
                  </div>

                  {targetRest && (
                    <button
                      type="button"
                      disabled={running || !status?.configured || summary.missingFieldCount === 0}
                      onClick={() => void runBackfillFor([targetRest])}
                      className="min-h-[38px] px-3.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:bg-zinc-800 disabled:text-zinc-500 text-xs font-semibold text-white shrink-0 cursor-pointer transition"
                    >
                      {summary.missingFieldCount === 0
                        ? isFr
                          ? 'Complet'
                          : 'Complete'
                        : isFr
                        ? 'Traduire'
                        : 'Translate'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-zinc-500">
              {isFr
                ? 'Les prix, numéros de téléphone, marques officielles et noms de rues sont préservés.'
                : 'Prices, phone numbers, official brand names, and street names are preserved.'}
            </p>

            <div className="flex items-center gap-2">
              {running ? (
                <button
                  type="button"
                  onClick={() => {
                    stopRef.current = true;
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-xs font-semibold text-white cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isFr ? 'Arrêter' : 'Stop'}</span>
                </button>
              ) : (
                isSuperAdmin &&
                restaurants.length > 1 && (
                  <button
                    type="button"
                    disabled={!status?.configured || totalMissingFields === 0}
                    onClick={() => void runBackfillFor(restaurants)}
                    className="min-h-[38px] px-4 rounded-lg bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-500 hover:to-orange-500 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer transition"
                  >
                    {isFr ? 'Traduire tous les restaurants' : 'Translate all restaurants'}
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
