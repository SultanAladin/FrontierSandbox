import { useState, type ReactNode } from "react";
import { cn } from "../utils/cn";

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  hint?: string;
}

export function Slider({ label, value, min, max, step = 0.01, unit = "", onChange, hint }: SliderProps) {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="block py-1.5" title={hint}>
      <span className="flex items-baseline justify-between text-[11px]">
        <span className="text-zinc-400">{label}</span>
        <span className="font-mono tabular-nums text-amber-200/90">
          {value.toFixed(digits)}
          {unit}
        </span>
      </span>
      <input
        type="range"
        className="slider mt-1.5 w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ ["--pct" as string]: `${Math.max(0, Math.min(100, pct))}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="flex w-full items-center justify-between py-1.5 text-[11px] text-zinc-400 hover:text-zinc-200"
    >
      <span>{label}</span>
      <span className={cn("relative h-4 w-7 rounded-full transition-colors", value ? "bg-amber-500" : "bg-zinc-700")}>
        <span className={cn("absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all", value ? "left-3.5" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-0.5 rounded-lg bg-black/40 p-0.5">
      {options.map((o) => (
        <button
          type="button"
          key={String(o.value)}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex-1 rounded-md px-1.5 py-1 text-[11px] transition-colors",
            value === o.value ? "bg-zinc-700 text-white shadow" : "text-zinc-500 hover:text-zinc-200",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, children, defaultOpen = true }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-white/5 px-4 py-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-300"
      >
        {title}
        <span className={cn("text-zinc-600 transition-transform", open && "rotate-90")}>▸</span>
      </button>
      {open && <div className="pb-1">{children}</div>}
    </section>
  );
}

export function Button({
  children,
  onClick,
  variant = "ghost",
  title,
  disabled,
  className,
}: {
  children: ReactNode;
  onClick: () => void;
  variant?: "ghost" | "primary" | "danger";
  title?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-40",
        variant === "ghost" && "bg-white/5 text-zinc-300 hover:bg-white/10 hover:text-white",
        variant === "primary" && "bg-amber-500 text-black hover:bg-amber-400",
        variant === "danger" && "bg-red-500/10 text-red-300 hover:bg-red-500/25",
        className,
      )}
    >
      {children}
    </button>
  );
}
