import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { Moon, Sun } from "lucide-react";
import { FactoryGuardBrand } from "../components/FactoryGuardBrand";
import { IconButton } from "../components/foundation";
import { Button, ErrorBox, Field, Input } from "../components/ui";
import { useAuth } from "../hooks/useAuth";
import { useLang } from "../i18n";

export default function LoginPage() {
  const { status, login } = useAuth();
  const { lang, setLang, theme, toggleTheme, t } = useLang();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (status === "authenticated") return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password, totpCode.trim() || undefined);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-fg-bg p-4 sm:p-8">
      <div className="w-full max-w-[58rem] border border-fg-border bg-fg-surface">
        <header className="flex min-h-14 items-center justify-between gap-3 border-b border-fg-border px-5 sm:px-7">
          <FactoryGuardBrand />
          <div className="flex items-center gap-2">
            <IconButton label={theme === "dark" ? t("Açık temaya geç", "Switch to light theme") : t("Koyu temaya geç", "Switch to dark theme")} onClick={toggleTheme}>
              {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
            </IconButton>
            <select aria-label={t("Arayüz dili", "Interface language")} value={lang}
              onChange={event => setLang(event.currentTarget.value === "en" ? "en" : "tr")}
              className="h-8 rounded border border-fg-border bg-fg-elevated px-2 text-xs">
              <option value="tr">TR</option><option value="en">EN</option>
            </select>
          </div>
        </header>
        <div className="grid md:grid-cols-2">
          <section className="flex flex-col justify-between gap-7 border-b border-fg-border bg-fg-sidebar p-6 md:border-r md:border-b-0 md:p-9">
            <div>
              <h2 className="max-w-[18ch] text-[28px] leading-tight font-semibold tracking-tight">
                {t("Endüstriyel ağ görünürlüğü", "Industrial network visibility")}
              </h2>
              <p className="mt-3 max-w-[36ch] text-sm leading-relaxed text-fg-secondary">
                {t("SPAN, Zeek ve PCAP kayıtlarıyla pasif cihaz keşfi ve kanıta dayalı risk analizi.",
                  "Passive device discovery and evidence-based risk analysis from SPAN, Zeek and PCAP records.")}
              </p>
            </div>
            <dl className="grid gap-2 border-t border-fg-border pt-4 text-[13px]">
              <div className="flex flex-wrap justify-between gap-2"><dt className="text-fg-secondary">{t("Çalışma modu", "Operating mode")}</dt>
                <dd className="flex items-center gap-2 font-mono text-fg-success"><span className="size-1.5 rounded-full bg-fg-success" />{t("Pasif", "Passive")}</dd></div>
              <div className="flex flex-wrap justify-between gap-2"><dt className="text-fg-secondary">{t("Çerçeve", "Framework")}</dt>
                <dd className="font-mono">ISA/IEC 62443 · Purdue</dd></div>
            </dl>
          </section>
          <div className="p-6 md:p-9">
            <h1 className="mb-6 text-[28px] leading-tight font-semibold tracking-tight">{t("Konsola giriş", "Sign in to console")}</h1>
          <form onSubmit={submit} className="space-y-4">
            <Field label={t("Kurumsal E-posta Adresi", "Corporate Email Address")}>
              <Input
                type="email"
                autoComplete="username"
                placeholder={t("ad@ornek.com", "name@example.com")}
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <Field label={t("Parola", "Password")}>
              <Input
                type="password"
                autoComplete="current-password"
                placeholder="••••••••••••"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Field label={t("MFA / TOTP Kodu (Etkinse 6 Hane)", "MFA / TOTP Code (6 Digits if Enabled)")}>
              <Input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder={t("Örn: 123456 (MFA kapalıysa boş bırakın)", "e.g. 123456 (leave blank if MFA off)")}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
              />
            </Field>
            <ErrorBox error={error} />
            <Button type="submit" size="lg" className="w-full" disabled={busy}>
              {busy ? t("Oturum Açılıyor…", "Signing In…") : t("Konsola Giriş Yap →", "Sign In to Console →")}
            </Button>

            <div className="flex items-center justify-between border border-fg-border bg-fg-elevated px-3 py-2 text-[12px] text-fg-secondary">
              <span>{t("Demo hesabı", "Demo account")}</span>
              <button
                type="button"
                onClick={() => {
                  setEmail("admin@factoryguard.com");
                  setPassword("FactoryGuard2026!");
                }}
                className="cursor-pointer font-medium text-fg-accent hover:underline"
              >
                {t("Demo Bilgilerini Doldur", "Fill Demo Credentials")}
              </button>
            </div>
          </form>
          </div>
        </div>
      </div>
    </div>
  );
}
