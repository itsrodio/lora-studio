export type LoupeMagnification = 2 | 4 | 6;

export interface LoupeImageSource {
  label: string;
  url: string;
}

interface SinglePaneLoupeProps {
  src: string;
  containerWidth: number;
  containerHeight: number;
  anchorX: number;
  anchorY: number;
  imgWidth: number;
  imgHeight: number;
  nx: number;
  ny: number;
  loupeZoom: LoupeMagnification;
  size?: number;
}

/**
 * Circular magnifier lens rendered in untransformed container coordinates over (nx, ny).
 */
export function SinglePaneLoupe({
  src,
  containerWidth,
  containerHeight,
  anchorX,
  anchorY,
  imgWidth,
  imgHeight,
  nx,
  ny,
  loupeZoom,
  size = 168,
}: SinglePaneLoupeProps) {
  const posX = Math.max(12, Math.min(containerWidth - size - 12, anchorX - size / 2));
  const posY = Math.max(12, Math.min(containerHeight - size - 12, anchorY - size / 2));
  const scaledW = imgWidth * loupeZoom;
  const scaledH = imgHeight * loupeZoom;
  const offsetX = size / 2 - nx * scaledW;
  const offsetY = size / 2 - ny * scaledH;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-20 overflow-hidden rounded-full border-2 border-primary/90 bg-zinc-950 shadow-2xl ring-2 ring-black/60"
      style={{
        width: `${size}px`,
        height: `${size}px`,
        left: `${posX}px`,
        top: `${posY}px`,
      }}
    >
      <img
        src={src}
        alt=""
        draggable={false}
        className="pointer-events-none absolute max-w-none select-none"
        style={{
          width: `${scaledW}px`,
          height: `${scaledH}px`,
          left: `${offsetX}px`,
          top: `${offsetY}px`,
        }}
      />
      <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-primary/45" />
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-primary/45" />
      <span className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">
        {loupeZoom}×
      </span>
    </div>
  );
}

interface DualSplitLoupeProps {
  left: LoupeImageSource;
  right: LoupeImageSource;
  containerWidth: number;
  containerHeight: number;
  anchorX: number;
  anchorY: number;
  imgWidth: number;
  imgHeight: number;
  nx: number;
  ny: number;
  loupeZoom: LoupeMagnification;
  lensSize?: number;
}

/**
 * Twin synchronized magnifier lenses comparing Left and Right at the exact same normalized point.
 */
export function DualSplitLoupe({
  left,
  right,
  containerWidth,
  containerHeight,
  anchorX,
  anchorY,
  imgWidth,
  imgHeight,
  nx,
  ny,
  loupeZoom,
  lensSize = 152,
}: DualSplitLoupeProps) {
  const gap = 8;
  const padding = 12;
  const panelWidth = lensSize * 2 + gap + padding;
  const panelHeight = lensSize + padding;

  const placeLeft = anchorX + 24 + panelWidth > containerWidth;
  const posX = Math.max(
    8,
    Math.min(containerWidth - panelWidth - 8, placeLeft ? anchorX - panelWidth - 24 : anchorX + 24),
  );
  const posY = Math.max(8, Math.min(containerHeight - panelHeight - 8, anchorY - panelHeight / 2));

  const scaledW = imgWidth * loupeZoom;
  const scaledH = imgHeight * loupeZoom;
  const offsetX = lensSize / 2 - nx * scaledW;
  const offsetY = lensSize / 2 - ny * scaledH;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-30 flex items-center gap-2 rounded-xl border border-white/20 bg-black/80 p-1.5 shadow-2xl backdrop-blur-sm"
      style={{
        left: `${posX}px`,
        top: `${posY}px`,
      }}
    >
      {[left, right].map((source, idx) => (
        <div
          key={`${idx}-${source.label}`}
          className="relative overflow-hidden rounded-lg border border-white/15 bg-zinc-950"
          style={{ width: `${lensSize}px`, height: `${lensSize}px` }}
        >
          <img
            src={source.url}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none select-none"
            style={{
              width: `${scaledW}px`,
              height: `${scaledH}px`,
              left: `${offsetX}px`,
              top: `${offsetY}px`,
            }}
          />
          <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-primary/45" />
          <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-primary/45" />
          <span className="pointer-events-none absolute top-1.5 left-1.5 max-w-[120px] truncate rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
            {source.label}
          </span>
          <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded bg-black/75 px-1 py-0.5 text-[10px] tabular-nums text-zinc-200">
            {loupeZoom}×
          </span>
        </div>
      ))}
    </div>
  );
}
