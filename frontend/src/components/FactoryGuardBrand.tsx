export function FactoryGuardBrand({ className = "" }: { className?: string }) {
  return <span className={`inline-flex shrink-0 items-center gap-2.5 ${className}`}>
    <img src={`${import.meta.env.BASE_URL}factoryguard.svg`} alt="" width="27" height="27" />
    <span className="text-[17px] font-semibold tracking-tight">FactoryGuard</span>
  </span>;
}
