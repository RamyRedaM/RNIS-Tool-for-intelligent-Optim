/**
 * 2x Canvas PNG renderer for KMZ ScreenOverlay legend and title block (Section 16.4).
 */

export interface LegendClassItem {
  label: string;
  range: string;
  color: string;
  count: number;
}

export interface LegendSpec {
  title: string;
  subtitle: string;
  kpiName: string;
  thresholdSource: string;
  classes: LegendClassItem[];
  topWorst: { rank: number; cellName: string; value: string; samples: number }[];
  note: string;
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
/** True on the page and in workers that support OffscreenCanvas. */
export function canDraw(): boolean { return typeof document !== 'undefined' || typeof OffscreenCanvas !== 'undefined'; }
function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof document === 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function canvasToPngBytes(canvas: AnyCanvas): Promise<Uint8Array> {
  if (!('toBlob' in canvas)) return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Canvas PNG export failed'));
        return;
      }
      blob.arrayBuffer().then(buf => resolve(new Uint8Array(buf))).catch(reject);
    }, 'image/png');
  });
}

export async function renderLegendPng(spec: LegendSpec): Promise<Uint8Array> {
  const scale = 2;
  const width = 340;
  const topN = spec.topWorst.slice(0, 15);
  const height = 130 + spec.classes.length * 22 + (topN.length > 0 ? 34 + topN.length * 16 : 0) + (spec.topWorst.length > 15 ? 18 : 0);

  const canvas = makeCanvas(width * scale, height * scale);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.scale(scale, scale);

  // Panel background
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(0.5, 0.5, width - 1, height - 1, 6);
  ctx.fill();
  ctx.stroke();

  let y = 20;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
  ctx.fillText(spec.title, 14, y);
  y += 16;

  ctx.fillStyle = '#475569';
  ctx.font = '11px system-ui, -apple-system, sans-serif';
  ctx.fillText(spec.subtitle, 14, y);
  y += 14;
  ctx.fillStyle = '#64748b';
  ctx.font = '10px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Thresholds: ${spec.thresholdSource}`, 14, y);
  y += 12;

  // Divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(12, y);
  ctx.lineTo(width - 12, y);
  ctx.stroke();
  y += 16;

  for (const cls of spec.classes) {
    ctx.fillStyle = cls.color;
    ctx.fillRect(14, y - 9, 14, 12);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 0.5;
    ctx.strokeRect(14, y - 9, 14, 12);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(cls.label, 36, y);

    ctx.fillStyle = '#475569';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(cls.range, 140, y);

    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'right';
    ctx.fillText(cls.count.toLocaleString(), width - 14, y);
    ctx.textAlign = 'left';
    y += 22;
  }

  if (topN.length > 0) {
    y += 6;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(12, y);
    ctx.lineTo(width - 12, y);
    ctx.stroke();
    y += 16;

    ctx.fillStyle = '#991b1b';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.fillText(`Top ${topN.length} worst cells`, 14, y);
    y += 16;

    for (const item of topN) {
      ctx.fillStyle = '#0f172a';
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillText(`${item.rank}. ${item.cellName.slice(0, 22)}`, 14, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#dc2626';
      ctx.fillText(`${item.value} (n=${item.samples})`, width - 14, y);
      ctx.textAlign = 'left';
      y += 16;
    }
    if (spec.topWorst.length > 15) {
      ctx.fillStyle = '#64748b';
      ctx.font = 'italic 10px system-ui, sans-serif';
      ctx.fillText(`+ ${spec.topWorst.length - 15} more in the worst cells folder`, 14, y);
      y += 14;
    }
  }

  y += 8;
  ctx.fillStyle = '#64748b';
  ctx.font = 'italic 10px system-ui, sans-serif';
  ctx.fillText(spec.note.slice(0, 74), 14, height - 10);

  return canvasToPngBytes(canvas);
}

export async function renderTitleBlockPng(projectName: string, subtitle: string): Promise<Uint8Array> {
  const scale = 2;
  const width = 320;
  const height = 56;
  const canvas = makeCanvas(width * scale, height * scale);
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  ctx.scale(scale, scale);

  ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.beginPath();
  ctx.roundRect(0, 0, width, height, 6);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
  ctx.fillText(`RNIS · ${projectName.slice(0, 34)}`, 14, 24);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '11px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle.slice(0, 48), 14, 42);

  return canvasToPngBytes(canvas);
}
