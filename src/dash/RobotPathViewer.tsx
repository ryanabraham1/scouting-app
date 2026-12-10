// src/dash/RobotPathViewer.tsx — robots from above: replay, drawn paths, or a heatmap.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pause, Play } from 'lucide-react';
import { rampColor } from '@/components/HeatmapLayer';
import { Button } from '@/components/ui/button';
import { SegmentedToggle } from '@/components/ui/SegmentedToggle';
import { cn } from '@/lib/utils';
import {
  clipRuns,
  guessedLinks,
  HEAT_CELL_M,
  heatCells,
  periodWindow,
  positionAt,
  seenShare,
  type PathTiming,
  type Period,
  type Sample,
  type Trace,
} from '@/dash/robotPaths';

export type PathView = 'replay' | 'paths' | 'heatmap';

const VIEWS: { value: PathView; label: string }[] = [
  { value: 'replay', label: 'Replay' },
  { value: 'paths', label: 'Paths' },
  { value: 'heatmap', label: 'Heatmap' },
];
const PERIODS: { value: Period; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'teleop', label: 'Teleop' },
  { value: 'full', label: 'Full match' },
];
const SPEEDS = [1, 2, 4, 8];
const ROBOT_M = 0.85;
const TRAIL_S = 5;
const BORDER_M = 0.6;

// Where the carpet sits in field.webp, as shares of the picture.
const IMAGE = { left: 345 / 2576, top: 62 / 1046, width: 1886 / 2576, height: 923 / 1046 };

function line(samples: Sample[]): string {
  return samples.map((s) => `${s.x.toFixed(2)},${s.y.toFixed(2)}`).join(' ');
}

export function clockText(t: number, timing: PathTiming): string {
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  if (t < 0) return 'Pre-match';
  if (t <= timing.auto_s) return `Auto ${mmss(Math.ceil(timing.auto_s - t))}`;
  if (t < timing.teleop_s) return 'Between';
  return `Teleop ${mmss(Math.ceil(Math.max(0, timing.end_s - t)))}`;
}

function Field({ timing, picture, children }: { timing: PathTiming; picture: boolean; children: ReactNode }) {
  const [length, width] = timing.field;
  return (
    <svg
      viewBox={`${-BORDER_M} ${-BORDER_M} ${length + 2 * BORDER_M} ${width + 2 * BORDER_M}`}
      className="block w-full rounded-lg bg-zinc-900"
      role="img"
      aria-label="Robots on the field, seen from above"
    >
      {picture ? (
        <image
          href="/assets/field/field.webp"
          x={(-IMAGE.left / IMAGE.width) * length}
          y={(-IMAGE.top / IMAGE.height) * width}
          width={length / IMAGE.width}
          height={width / IMAGE.height}
          preserveAspectRatio="none"
          opacity={0.5}
        />
      ) : (
        <>
          <rect width={length} height={width} fill="#3f3f46" />
          <path d={`M0 0V${width}`} stroke="#ef4444" strokeWidth={0.15} />
          <path d={`M${length} 0V${width}`} stroke="#3b82f6" strokeWidth={0.15} />
          <path d={`M${length / 2} 0V${width}`} stroke="#a1a1aa" strokeWidth={0.06} />
        </>
      )}
      {children}
    </svg>
  );
}

/** A dark edge under every line keeps it readable over the red and blue field parts. */
function Line({ samples, color, dotted = false, opacity = 1 }: {
  samples: Sample[];
  color: string;
  dotted?: boolean;
  opacity?: number;
}) {
  const common = {
    points: line(samples),
    fill: 'none',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeDasharray: dotted ? '0.02 0.28' : undefined,
  };
  return (
    <g opacity={opacity}>
      <polyline {...common} stroke="#09090b" strokeWidth={dotted ? 0.16 : 0.22} />
      <polyline {...common} stroke={color} strokeWidth={dotted ? 0.1 : 0.12} />
    </g>
  );
}

function PathLayer({ traces, period }: { traces: Trace[]; period: Period }) {
  return (
    <>
      {traces.map((trace) => {
        const runs = clipRuns(trace.runs, ...periodWindow(trace.timing, period));
        if (!runs.length) return null;
        const start = runs[0][0];
        const last = runs[runs.length - 1];
        const end = last[last.length - 1];
        return (
          <g key={trace.id} data-testid={`path-${trace.id}`}>
            <title>{trace.label}</title>
            {guessedLinks(runs).map((link, i) => (
              <Line key={`g${i}`} samples={link} color={trace.color} dotted opacity={0.8} />
            ))}
            {runs.map((run, i) => (
              <Line key={i} samples={run} color={trace.color} />
            ))}
            <rect
              x={start.x - 0.25}
              y={start.y - 0.25}
              width={0.5}
              height={0.5}
              rx={0.08}
              fill={trace.color}
              stroke="#fff"
              strokeWidth={0.06}
            />
            <circle cx={end.x} cy={end.y} r={0.2} fill={trace.color} stroke="#09090b" strokeWidth={0.08} />
          </g>
        );
      })}
    </>
  );
}

function HeatLayer({ traces, period }: { traces: Trace[]; period: Period }) {
  const blurId = `${useId()}-heat`;
  const cells = useMemo(
    () =>
      traces.length
        ? heatCells(traces.flatMap((t) => clipRuns(t.runs, ...periodWindow(t.timing, period))), traces[0].timing.field)
        : [],
    [traces, period],
  );
  return (
    <g filter={`url(#${blurId})`} data-testid="path-heat">
      <filter id={blurId}>
        <feGaussianBlur stdDeviation={HEAT_CELL_M * 0.6} />
      </filter>
      {cells.map((c) => (
        <rect
          key={`${c.x},${c.y}`}
          x={c.x}
          y={c.y}
          width={HEAT_CELL_M * 1.05}
          height={HEAT_CELL_M * 1.05}
          fill={rampColor(c.heat)}
          fillOpacity={0.25 + 0.65 * c.heat}
        />
      ))}
    </g>
  );
}

function ReplayLayer({ traces, t }: { traces: Trace[]; t: number }) {
  return (
    <>
      {traces.map((trace) => {
        const at = positionAt(trace.runs, t);
        if (!at) return null;
        return (
          <g key={trace.id} data-testid={`robot-${trace.id}`} data-seen={at.seen}>
            {clipRuns(trace.runs, t - TRAIL_S, t).map((run, i) => (
              <Line key={i} samples={run} color={trace.color} opacity={0.6} />
            ))}
            <g transform={`translate(${at.x} ${at.y})`} opacity={at.seen ? 1 : 0.45}>
              <rect
                x={-ROBOT_M / 2}
                y={-ROBOT_M / 2}
                width={ROBOT_M}
                height={ROBOT_M}
                rx={0.12}
                fill={trace.color}
                stroke="#fff"
                strokeWidth={0.07}
                strokeDasharray={at.seen ? undefined : '0.15 0.12'}
              />
              <text
                y={-ROBOT_M / 2 - 0.12}
                textAnchor="middle"
                fontSize={0.52}
                fontWeight={700}
                fill="#fff"
                stroke="#09090b"
                strokeWidth={0.14}
                paintOrder="stroke"
              >
                {trace.label}
              </text>
            </g>
          </g>
        );
      })}
    </>
  );
}

const HINTS: Record<PathView, string> = {
  replay: 'Faded = hidden from the camera, so its position is a guess. A robot appears once it is first seen.',
  paths: 'Square = first seen, dot = last seen. Solid = seen on video, dotted = a guess across a short gap. Longer gaps are left blank.',
  heatmap: 'Blue is a little time, red is the most. Only counts where a camera saw the robot.',
};

export interface RobotPathViewerProps {
  /** At least one. */
  traces: Trace[];
  /** Draw the 2026 field picture; other seasons get a plain field. */
  picture: boolean;
  initialView?: PathView;
  initialPeriod?: Period;
}

export function RobotPathViewer({
  traces,
  picture,
  initialView = 'replay',
  initialPeriod = 'full',
}: RobotPathViewerProps) {
  const [view, setView] = useState<PathView>(initialView);
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [time, setTime] = useState(0);

  const timing = traces[0].timing;
  const [from, to] = periodWindow(timing, period);
  const t = Math.min(to, Math.max(from, time));
  const atEnd = t >= to;
  const shown = useMemo(() => traces.filter((trace) => !hidden.has(trace.id)), [traces, hidden]);

  const speedRef = useRef(speed);
  speedRef.current = speed;
  useEffect(() => {
    if (!playing || view !== 'replay') return;
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const dt = (Math.max(0, now - last) / 1000) * speedRef.current;
      last = now;
      setTime((prev) => Math.min(to, Math.max(from, prev) + dt));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, view, from, to]);

  useEffect(() => {
    if (atEnd) setPlaying(false);
  }, [atEnd]);

  function toggle(id: string) {
    setHidden((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function only(id: string) {
    setHidden(new Set(traces.filter((trace) => trace.id !== id).map((trace) => trace.id)));
  }

  return (
    <div className="flex flex-col gap-3" data-testid="robot-path-viewer">
      <div className="grid gap-2 sm:grid-cols-2">
        <SegmentedToggle size="default" ariaLabel="View" options={VIEWS} value={view} onChange={setView} />
        <SegmentedToggle size="default" ariaLabel="Part of the match" options={PERIODS} value={period} onChange={setPeriod} />
      </div>

      <Field timing={timing} picture={picture}>
        {view === 'heatmap' && <HeatLayer traces={shown} period={period} />}
        {view === 'paths' && <PathLayer traces={shown} period={period} />}
        {view === 'replay' && <ReplayLayer traces={shown} t={t} />}
      </Field>

      {view === 'replay' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={playing ? 'Pause' : 'Play'}
            onClick={() => {
              if (!playing && atEnd) setTime(from);
              setPlaying(!playing);
            }}
          >
            {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
          </Button>
          <input
            type="range"
            aria-label="Match time"
            aria-valuetext={clockText(t, timing)}
            className="order-last h-11 min-w-0 basis-full accent-brand sm:order-none sm:flex-1 sm:basis-0"
            min={from}
            max={to}
            step={0.1}
            value={t}
            onChange={(e) => {
              setPlaying(false);
              setTime(Number(e.target.value));
            }}
          />
          <span className="flex-1 text-right font-mono sm:w-24 sm:flex-none text-sm tabular-nums">{clockText(t, timing)}</span>
          <div className="flex gap-1" role="group" aria-label="Speed">
            {SPEEDS.map((s) => (
              <Button
                key={s}
                type="button"
                size="sm"
                variant={s === speed ? 'default' : 'ghost'}
                aria-pressed={s === speed}
                onClick={() => setSpeed(s)}
              >
                {s}x
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {traces.map((trace) => {
          const on = !hidden.has(trace.id);
          const seen = Math.round(seenShare(trace, ...periodWindow(trace.timing, period)) * 100);
          return (
            <button
              key={trace.id}
              type="button"
              aria-pressed={on}
              title="Click to show or hide, double-click to show only this one"
              onClick={() => toggle(trace.id)}
              onDoubleClick={() => only(trace.id)}
              className={cn(
                'inline-flex min-h-[40px] select-none items-center gap-2 rounded-full border px-3 text-sm',
                on ? 'border-border bg-muted/60' : 'border-transparent bg-muted/20 text-muted-foreground opacity-60',
              )}
            >
              <span className="size-3 rounded-sm" style={{ background: trace.color }} />
              <span className="font-mono font-semibold">{trace.label}</span>
              <span className="text-xs text-muted-foreground">{seen}% seen</span>
            </button>
          );
        })}
        {hidden.size > 0 ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setHidden(new Set())}>
            Show all
          </Button>
        ) : (
          <Button type="button" size="sm" variant="ghost" onClick={() => setHidden(new Set(traces.map((x) => x.id)))}>
            Hide all
          </Button>
        )}
      </div>

      <p className="text-xs text-muted-foreground">{HINTS[view]}</p>
    </div>
  );
}
