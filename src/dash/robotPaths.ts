// src/dash/robotPaths.ts — where Auto-Scout saw each robot drive. The geometry here is pure; the
// hooks fetch paths only for the match or team on screen, because they are the bulky part of a result.
//
// Paths arrive in field centimeters (x from the blue wall, y from blue's right). Everything below
// works in VIEW meters: the app's field picture, red on the left.
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';

/** [first sample number, [x0, y0, x1, y1, ...]]: one stretch a camera saw without a break. */
type WireRun = [number, number[]];

export interface WireRobot {
  alliance: string;
  runs: WireRun[];
}

export interface PathTiming {
  hz: number;
  field: [number, number];
  auto_s: number;
  teleop_s: number;
  end_s: number;
}

export type MatchPaths = PathTiming & { robots: Record<string, WireRobot> };

export interface Sample {
  t: number;
  x: number;
  y: number;
}

/** One line on the field: a robot in a match, or one of a team's matches. */
export interface Trace {
  id: string;
  label: string;
  color: string;
  runs: Sample[][];
  timing: PathTiming;
}

export type Period = 'auto' | 'teleop' | 'full';

/** Longest break still drawn (dotted) as a straight guess; past it we don't know the route. */
export const MAX_GUESS_S = 4;
const PRE_S = 1;

export function periodWindow(timing: PathTiming, period: Period): [number, number] {
  if (period === 'auto') return [-PRE_S, timing.auto_s];
  if (period === 'teleop') return [timing.teleop_s, timing.end_s];
  return [-PRE_S, timing.end_s];
}

/** `fromBlue` turns a red robot's path around, so a team's matches line up on one side. */
export function toSamples(robot: WireRobot, timing: PathTiming, fromBlue = false): Sample[][] {
  const [length, width] = timing.field;
  const turn = fromBlue && robot.alliance === 'red';
  return robot.runs
    .map(([first, xy]) => {
      const out: Sample[] = [];
      for (let i = 0; i + 1 < xy.length; i += 2) {
        const x = xy[i] / 100;
        const y = xy[i + 1] / 100;
        out.push({ t: (first + i / 2) / timing.hz, x: turn ? x : length - x, y: turn ? width - y : y });
      }
      return out;
    })
    .filter((run) => run.length > 0);
}

export function clipRuns(runs: Sample[][], t0: number, t1: number): Sample[][] {
  return runs.map((run) => run.filter((s) => s.t >= t0 && s.t <= t1)).filter((run) => run.length > 0);
}

/** Straight guesses across the short breaks between runs. */
export function guessedLinks(runs: Sample[][]): [Sample, Sample][] {
  const out: [Sample, Sample][] = [];
  for (let i = 1; i < runs.length; i += 1) {
    const before = runs[i - 1][runs[i - 1].length - 1];
    const after = runs[i][0];
    if (after.t - before.t <= MAX_GUESS_S) out.push([before, after]);
  }
  return out;
}

/** Share of the window a camera saw this robot. */
export function seenShare(trace: Trace, t0: number, t1: number): number {
  const from = Math.max(0, t0);
  const n = clipRuns(trace.runs, from, t1).reduce((sum, run) => sum + run.length, 0);
  return Math.min(1, n / Math.max(1, (t1 - from) * trace.timing.hz));
}

function between(a: Sample, b: Sample, t: number) {
  const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Where a robot was, and whether that was seen. Null until its first sighting. */
export function positionAt(runs: Sample[][], t: number): { x: number; y: number; seen: boolean } | null {
  let last: Sample | null = null;
  for (const run of runs) {
    const first = run[0];
    const end = run[run.length - 1];
    if (t < first.t) {
      if (!last) return null;
      if (first.t - last.t > MAX_GUESS_S) break;
      return { ...between(last, first, t), seen: false };
    }
    if (t <= end.t) {
      const i = run.findIndex((s) => s.t >= t);
      return { ...(i > 0 ? between(run[i - 1], run[i], t) : { x: first.x, y: first.y }), seen: true };
    }
    last = end;
  }
  return last && { x: last.x, y: last.y, seen: false };
}

export interface HeatCell {
  x: number;
  y: number;
  /** 0..1 of the busiest cell, on a square-root scale so one parked robot doesn't hide the rest. */
  heat: number;
}

export const HEAT_CELL_M = 0.35;
const KERNEL = [1, 4, 6, 4, 1];

function blur(grid: number[], cols: number, rows: number, dx: number, dy: number): number[] {
  return grid.map((_, i) => {
    const cx = i % cols;
    const cy = Math.floor(i / cols);
    let sum = 0;
    KERNEL.forEach((weight, k) => {
      const x = cx + dx * (k - 2);
      const y = cy + dy * (k - 2);
      if (x >= 0 && x < cols && y >= 0 && y < rows) sum += (weight * grid[y * cols + x]) / 16;
    });
    return sum;
  });
}

/** Time spent in each patch of carpet, from positions that were really seen. */
export function heatCells(runs: Sample[][], field: [number, number]): HeatCell[] {
  const cols = Math.ceil(field[0] / HEAT_CELL_M);
  const rows = Math.ceil(field[1] / HEAT_CELL_M);
  const at = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(v / HEAT_CELL_M)));
  let grid = new Array<number>(cols * rows).fill(0);
  for (const run of runs) for (const s of run) grid[at(s.y, rows) * cols + at(s.x, cols)] += 1;
  grid = blur(blur(grid, cols, rows, 1, 0), cols, rows, 0, 1);
  const peak = Math.max(...grid);
  if (peak <= 0) return [];
  return grid
    .map((v, i) => ({ x: (i % cols) * HEAT_CELL_M, y: Math.floor(i / cols) * HEAT_CELL_M, heat: Math.sqrt(v / peak) }))
    .filter((c) => c.heat >= 0.15);
}

const RED = ['#fecaca', '#ef4444', '#fb923c'];
const BLUE = ['#bfdbfe', '#3b82f6', '#22d3ee'];
const MATCHES = [
  '#f472b6', '#facc15', '#4ade80', '#22d3ee', '#a78bfa', '#fb923c',
  '#60a5fa', '#f87171', '#a3e635', '#e879f9', '#2dd4bf', '#fde68a',
];

export function matchTraces(paths: MatchPaths): Trace[] {
  return ['red', 'blue'].flatMap((alliance) =>
    Object.entries(paths.robots)
      .filter(([, robot]) => robot.alliance === alliance)
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([key, robot], i) => ({
        id: key,
        label: key.replace(/^frc/, ''),
        color: (alliance === 'red' ? RED : BLUE)[i % 3],
        runs: toSamples(robot, paths),
        timing: paths,
      })),
  );
}

export interface TeamPathRow {
  match_key: string;
  robot: WireRobot;
  timing: PathTiming;
}

export function teamTraces(rows: TeamPathRow[], label: (matchKey: string) => string): Trace[] {
  return [...rows]
    .sort((a, b) => a.match_key.localeCompare(b.match_key, undefined, { numeric: true }))
    .map((row, i) => ({
      id: row.match_key,
      label: label(row.match_key),
      color: MATCHES[i % MATCHES.length],
      runs: toSamples(row.robot, row.timing, true),
      timing: row.timing,
    }));
}

/** `version` is the result's import time, so a recomputed match is fetched again. */
export function useMatchPaths(matchKey: string, version: string | undefined): UseQueryResult<MatchPaths | null> {
  return useQuery({
    queryKey: ['autoscout', 'paths', 'match', matchKey, version],
    enabled: !!version,
    staleTime: Infinity,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('autoscout_result')
        .select('paths:envelope->match->paths')
        .eq('match_key', matchKey)
        .maybeSingle();
      if (error) throw error;
      return (data as unknown as { paths: MatchPaths | null } | null)?.paths ?? null;
    },
  });
}

export function useTeamPaths(eventKey: string, team: number): UseQueryResult<TeamPathRow[]> {
  return useQuery({
    queryKey: ['autoscout', 'paths', 'team', eventKey, team],
    staleTime: 60_000,
    queryFn: async () => {
      const at = 'envelope->match->paths';
      // The robot key starts with letters on purpose: PostgREST reads a bare number as an array index.
      const columns = [
        'match_key',
        `robot:${at}->robots->frc${team}`,
        ...['hz', 'field', 'auto_s', 'teleop_s', 'end_s'].map((name) => `${name}:${at}->${name}`),
      ].join(', ');
      const { data, error } = await supabase
        .from('autoscout_result')
        .select(columns)
        .eq('event_key', eventKey)
        .not(`${at}->robots->frc${team}`, 'is', null);
      if (error) throw error;
      const rows = (data ?? []) as unknown as (PathTiming & { match_key: string; robot: WireRobot | null })[];
      return rows.flatMap(({ match_key, robot, ...timing }) => (robot ? [{ match_key, robot, timing }] : []));
    },
  });
}
