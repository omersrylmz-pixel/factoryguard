import { useLang } from "../i18n";

export function OperationalEmpty({ hasDemo, onDemo }: { hasDemo: boolean | undefined; onDemo: () => void }) {
  const { t } = useLang();
  return <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-fg-secondary">
    <p>{t("Seçili kapsamda operasyonel sensör kaydı bulunmuyor.", "No operational sensor records in this scope.")}</p>
    {hasDemo && <button type="button" className="cursor-pointer font-semibold text-fg-accent underline underline-offset-2" onClick={onDemo}>
      {t("Demo verilerini görüntüle", "View demo data")}
    </button>}
  </div>;
}
