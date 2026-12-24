import gsap from "gsap";
import {
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from "react";

const SPOTLIGHT_COLORS: Record<
  "teal" | "emerald" | "amber" | "red" | "navy" | "slate",
  string
> = {
  teal: "rgba(37, 99, 235, 0.18)",
  emerald: "rgba(16, 185, 129, 0.18)",
  amber: "rgba(245, 158, 11, 0.18)",
  red: "rgba(225, 29, 72, 0.18)",
  navy: "rgba(56, 189, 248, 0.16)",
  slate: "rgba(148, 163, 184, 0.15)",
};

/** React Bits SpotlightCard: Fareyi takip eden radyal spot ışığı */
export function SpotlightCard({
  children,
  tone = "teal",
  className = "",
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  tone?: "teal" | "emerald" | "amber" | "red" | "navy" | "slate";
  children: ReactNode;
}) {
  const divRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [opacity, setOpacity] = useState(0);

  function handleMouseMove(e: MouseEvent<HTMLDivElement>) {
    if (!divRef.current) return;
    const rect = divRef.current.getBoundingClientRect();
    setPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  }

  return (
    <div
      ref={divRef}
      onMouseMove={handleMouseMove}
      onMouseEnter={() => setOpacity(1)}
      onMouseLeave={() => setOpacity(0)}
      className={`relative overflow-hidden ${className}`}
      {...props}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
        style={{
          opacity,
          background: `radial-gradient(380px circle at ${pos.x}px ${pos.y}px, ${SPOTLIGHT_COLORS[tone]}, transparent 75%)`,
        }}
      />
      {children}
    </div>
  );
}

export function MetricValue({ value }: { value: string | number }) {
  const span = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!span.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tween = gsap.fromTo(span.current, { opacity: 0.75 }, {
      opacity: 1,
      duration: 0.15,
      clearProps: "opacity",
    });
    return () => { tween.kill(); };
  }, [value]);

  return <span ref={span}>{value}</span>;
}

export function TechnicalValue({ text, className = "" }: { text: string; className?: string }) {
  return <span className={`font-mono tabular-nums ${className}`}>{text}</span>;
}

/**
 * React Bits InteractiveDotGrid:
 * Giriş ekranı ve koyu donanım şasisi için fareyi takip eden siber güvenlik nokta ızgarası.
 */
export function InteractiveDotGrid({
  className = "",
  dotColor = "rgba(20, 184, 166, 0.22)",
}: {
  className?: string;
  dotColor?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 ${className}`}
      style={{
        backgroundImage: `radial-gradient(${dotColor} 1.25px, transparent 1.25px)`,
        backgroundSize: "18px 18px",
      }}
    />
  );
}
