import { useEffect, useRef } from "react";
import { KIND_INFO, VOL_MIN, VOL_SIZE } from "../terrain/defaults";
import { resample } from "../terrain/math";
import type { Spline, SplinePoint } from "../terrain/types";

interface Props {
  background: HTMLCanvasElement | null;
  splines: Spline[];
  selectedId: string;
  selectedPoint: number;
  onSelect: (id: string, point: number) => void;
  onChange: (id: string, points: SplinePoint[]) => void;
}

const SIZE = 304;
const toPx = (x: number, z: number): [number, number] => [
  ((x - VOL_MIN[0]) / VOL_SIZE[0]) * SIZE,
  ((z - VOL_MIN[2]) / VOL_SIZE[2]) * SIZE,
];
const toWorld = (px: number, py: number): [number, number] => [
  Math.max(-47, Math.min(47, VOL_MIN[0] + (px / SIZE) * VOL_SIZE[0])),
  Math.max(-47, Math.min(47, VOL_MIN[2] + (py / SIZE) * VOL_SIZE[2])),
];

const CONNECTED = new Set(["gorge", "cliff", "tunnel", "cave", "scatter", "arch"]);

/** Insert a point into the segment closest to it (or extend an end). */
export function insertPoint(points: SplinePoint[], x: number, z: number): { points: SplinePoint[]; index: number } {
  if (points.length === 0) return { points: [{ x, y: 12, z, r: 3 }], index: 0 };
  let best = Infinity;
  let index = points.length;
  let template = points[points.length - 1];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const t = ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1);
    const ct = Math.max(0, Math.min(1, t));
    const d = Math.hypot(x - a.x - abx * ct, z - a.z - abz * ct);
    if (d < best) {
      best = d;
      // beyond either end of the curve we extend instead of inserting
      if (i === 0 && t < 0) {
        index = 0;
        template = a;
      } else if (i === points.length - 2 && t > 1) {
        index = points.length;
        template = b;
      } else {
        index = i + 1;
        template = { x, z, y: a.y + (b.y - a.y) * ct, r: a.r + (b.r - a.r) * ct };
      }
    }
  }
  const next = points.slice();
  next.splice(index, 0, { x, z, y: template.y, r: template.r });
  return { points: next, index };
}

export function SplineMap({ background, splines, selectedId, selectedPoint, onSelect, onChange }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ id: string; index: number } | null>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = SIZE * dpr;
    canvas.height = SIZE * dpr;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#111318";
    ctx.fillRect(0, 0, SIZE, SIZE);
    if (background) {
      ctx.globalAlpha = 0.85;
      ctx.drawImage(background, 0, 0, SIZE, SIZE);
      ctx.globalAlpha = 1;
    }

    const ordered = [...splines].sort((a, b) => Number(a.id === selectedId) - Number(b.id === selectedId));
    for (const s of ordered) {
      const selected = s.id === selectedId;
      const color = KIND_INFO[s.kind].color;
      ctx.globalAlpha = !s.enabled ? 0.18 : selected ? 1 : 0.55;

      if (s.kind === "mesa" || s.kind === "basalt" || s.kind === "hoodoo" || s.kind === "stack") {
        for (const p of s.points) {
          const [x, y] = toPx(p.x, p.z);
          ctx.beginPath();
          ctx.arc(x, y, (p.r / VOL_SIZE[0]) * SIZE, 0, Math.PI * 2);
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      if (CONNECTED.has(s.kind) && s.points.length > 1) {
        const samples = resample(s.points, 2);
        ctx.beginPath();
        samples.forEach((q, i) => {
          const [x, y] = toPx(q.x, q.z);
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        });
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(0,0,0,.65)";
        ctx.lineWidth = selected ? 5 : 3.5;
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = selected ? 2.5 : 1.5;
        ctx.stroke();
      }

      s.points.forEach((p, i) => {
        const [x, y] = toPx(p.x, p.z);
        const active = selected && i === selectedPoint;
        ctx.beginPath();
        ctx.arc(x, y, active ? 6 : selected ? 4.5 : 2.5, 0, Math.PI * 2);
        ctx.fillStyle = active ? "#fff" : color;
        ctx.fill();
        if (selected) {
          ctx.strokeStyle = "#000";
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      });
    }
    ctx.globalAlpha = 1;
  }, [background, splines, selectedId, selectedPoint]);

  const local = (e: React.MouseEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * SIZE, ((e.clientY - r.top) / r.height) * SIZE];
  };

  /** nearest control point; the selected spline gets priority */
  const pick = (px: number, py: number) => {
    let best: { id: string; index: number } | null = null;
    let bestD = 11;
    for (const s of splines) {
      s.points.forEach((p, index) => {
        const [x, y] = toPx(p.x, p.z);
        const d = Math.hypot(x - px, y - py) - (s.id === selectedId ? 5 : 0);
        if (d < bestD) {
          bestD = d;
          best = { id: s.id, index };
        }
      });
    }
    return best as { id: string; index: number } | null;
  };

  return (
    <canvas
      ref={ref}
      className="aspect-square w-full cursor-crosshair touch-none rounded-lg ring-1 ring-white/10"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const hit = pick(...local(e));
        if (hit) {
          drag.current = hit;
          onSelect(hit.id, hit.index);
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const s = splines.find((q) => q.id === d.id);
        if (!s) return;
        const [x, z] = toWorld(...local(e));
        const points = s.points.map((p, i) => (i === d.index ? { ...p, x, z } : p));
        onChange(s.id, points);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={(e) => {
        const s = splines.find((q) => q.id === selectedId);
        const [px, py] = local(e);
        if (!s || pick(px, py)) return;
        const res = insertPoint(s.points, ...toWorld(px, py));
        onChange(s.id, res.points);
        onSelect(s.id, res.index);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const hit = pick(...local(e));
        const s = hit && splines.find((q) => q.id === hit.id);
        if (!hit || !s || s.points.length <= 1) return;
        onChange(s.id, s.points.filter((_, i) => i !== hit.index));
        onSelect(s.id, Math.max(0, hit.index - 1));
      }}
    />
  );
}
