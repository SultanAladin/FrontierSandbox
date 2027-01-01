import * as THREE from "three";
import { rand } from "./utils";

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}
function tex(c: HTMLCanvasElement, color = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** u = around the tube, v = along it */
export function barkTexture() {
  const [c, g] = canvas(256, 512);
  g.fillStyle = "#c8c0c4";
  g.fillRect(0, 0, 256, 512);
  for (let i = 0; i < 900; i++) {
    const x = rand(0, 256), y = rand(0, 512), l = rand(20, 120);
    const s = Math.random() < 0.55 ? 60 : 245;
    g.strokeStyle = `rgba(${s},${s * 0.9},${s},${rand(0.12, 0.45)})`;
    g.lineWidth = rand(0.5, 3.5);
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + rand(-7, 7), y + l * 0.3, x + rand(-7, 7), y + l * 0.6, x + rand(-5, 5), y + l);
    g.stroke();
  }
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? "40,10,30" : "255,230,240"},${rand(0.15, 0.5)})`;
    g.beginPath();
    g.arc(rand(0, 256), rand(0, 512), rand(0.6, 3), 0, 7);
    g.fill();
  }
  return tex(c);
}

/** u = across petal, v = base -> tip */
export function petalTexture(stops: [number, string][], vein: string, speckle: string) {
  const [c, g] = canvas(512, 512);
  const gr = g.createLinearGradient(0, 512, 0, 0);
  stops.forEach(([p, col]) => gr.addColorStop(p, col));
  g.fillStyle = gr;
  g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 380; i++) {
    const x = rand(0, 512), y = rand(0, 512), r = rand(3, 18);
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, speckle);
    rg.addColorStop(1, "rgba(255,255,255,0)");
    g.globalAlpha = rand(0.1, 0.5);
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.strokeStyle = vein;
  for (let i = -6; i <= 6; i++) {
    g.globalAlpha = i === 0 ? 0.8 : 0.35;
    g.lineWidth = i === 0 ? 7 : 2;
    g.beginPath();
    g.moveTo(256 + i * 5, 512);
    g.quadraticCurveTo(256 + i * 55, 260, 256 + i * 14, 20);
    g.stroke();
    g.globalAlpha = 0.18;
    g.lineWidth = 1.2;
    for (let k = 1; k < 8; k++) {
      const y = 512 - k * 60;
      g.beginPath();
      g.moveTo(256 + i * 28, y);
      g.lineTo(256 + i * 28 + rand(20, 45), y - rand(25, 50));
      g.stroke();
    }
  }
  // dark inked rim like the concept art
  g.globalAlpha = 0.45;
  g.strokeStyle = "#3a0022";
  g.lineWidth = 16;
  g.strokeRect(0, -10, 512, 540);
  g.globalAlpha = 1;
  return tex(c);
}

export function groundTexture() {
  const [c, g] = canvas(1024, 1024);
  g.fillStyle = "#5b5055";
  g.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 14000; i++) {
    const s = rand(35, 130);
    g.fillStyle = `rgba(${s * 1.08},${s * 0.94},${s},${rand(0.1, 0.5)})`;
    g.beginPath();
    g.ellipse(rand(0, 1024), rand(0, 1024), rand(1, 9), rand(1, 5), rand(0, 3), 0, 7);
    g.fill();
  }
  g.strokeStyle = "rgba(25,15,22,0.55)";
  for (let i = 0; i < 90; i++) {
    let x = rand(0, 1024), y = rand(0, 1024), a = rand(0, 7);
    g.lineWidth = rand(0.6, 2.4);
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 9; k++) {
      a += rand(-0.8, 0.8);
      x += Math.cos(a) * 14;
      y += Math.sin(a) * 14;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const t = tex(c);
  t.repeat.set(9, 9);
  return t;
}

export function softSprite() {
  const [c, g] = canvas(64, 64);
  const rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  rg.addColorStop(0, "rgba(255,255,255,1)");
  rg.addColorStop(0.45, "rgba(255,255,255,0.5)");
  rg.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = rg;
  g.fillRect(0, 0, 64, 64);
  return tex(c);
}
