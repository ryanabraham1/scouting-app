import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import { clockText, RobotPathViewer } from '../RobotPathViewer';
import {
  clipRuns,
  guessedLinks,
  heatCells,
  matchTraces,
  periodWindow,
  positionAt,
  seenShare,
  teamTraces,
  type MatchPaths,
} from '../robotPaths';

// Blue 254 drives out from its wall, vanishes for 2 s, then for 20 s; red 971 sits still.
const paths: MatchPaths = {
  hz: 5,
  field: [16, 8],
  auto_s: 20,
  teleop_s: 23,
  end_s: 163,
  robots: {
    frc254: { alliance: 'blue', runs: [[0, [100, 200, 120, 200, 140, 200]], [12, [200, 200, 220, 200]], [112, [400, 400]]] },
    frc971: { alliance: 'red', runs: [[0, [1500, 600, 1500, 600]]] },
  },
};

describe('robot paths', () => {
  const [red, blue] = matchTraces(paths);

  it('draws red on the left like the field picture', () => {
    expect(red.label).toBe('971');
    expect(red.runs[0][0]).toMatchObject({ x: 1, y: 6 });
    expect(blue.runs[0][0]).toMatchObject({ t: 0, x: 15, y: 2 });
  });

  it('turns red matches onto the blue side for a team', () => {
    const rows = (['frc971', 'frc254'] as const).map((key, i) => ({
      match_key: `2026x_qm${10 - i}`,
      robot: paths.robots[key],
      timing: paths,
    }));
    const [first, second] = teamTraces(rows, (k) => k);
    expect(first.id).toBe('2026x_qm9');
    expect(first.runs[0][0]).toMatchObject({ x: 15, y: 2 });
    expect(second.runs[0][0]).toMatchObject({ x: 15, y: 2 });
  });

  it('says whether a position was seen, guessed or unknown', () => {
    expect(positionAt(blue.runs, -1)).toBeNull();
    expect(positionAt(blue.runs, 0.1)).toMatchObject({ seen: true, x: expect.closeTo(14.9) });
    expect(positionAt(blue.runs, 1.4)).toMatchObject({ seen: false, x: expect.closeTo(14.3) });
    // A long gap holds still rather than inventing a drive.
    expect(positionAt(blue.runs, 15)).toMatchObject({ seen: false, x: expect.closeTo(13.8) });
    expect(positionAt(blue.runs, 99)).toMatchObject({ seen: false, x: 12 });
  });

  it('guesses only across short gaps', () => {
    expect(guessedLinks(blue.runs)).toHaveLength(1);
  });

  it('cuts to a period', () => {
    expect(clipRuns(blue.runs, ...periodWindow(paths, 'auto'))).toHaveLength(2);
    expect(clipRuns(blue.runs, ...periodWindow(paths, 'full'))).toHaveLength(3);
    expect(seenShare(blue, ...periodWindow(paths, 'auto'))).toBeCloseTo(0.05);
  });

  it('puts the hottest heat where the robot stayed', () => {
    const cells = heatCells([red.runs[0], red.runs[0], blue.runs[0].slice(0, 1)], [16, 8]);
    const hottest = cells.reduce((a, b) => (b.heat > a.heat ? b : a));
    expect(hottest.heat).toBe(1);
    expect(hottest.x).toBeLessThan(2);
    expect(heatCells([], [16, 8])).toEqual([]);
  });

  it('reads the match clock', () => {
    expect([-1, 5, 21, 23, 163].map((t) => clockText(t, paths))).toEqual([
      'Pre-match', 'Auto 0:15', 'Between', 'Teleop 2:20', 'Teleop 0:00',
    ]);
  });

  it('switches views and hides robots', () => {
    render(<RobotPathViewer traces={[red, blue]} picture />);
    expect(screen.getByTestId('robot-frc254')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Match time'), { target: { value: '15' } });
    expect(screen.getByTestId('robot-frc254').getAttribute('data-seen')).toBe('false');
    fireEvent.click(screen.getByRole('tab', { name: 'Paths' }));
    expect(screen.getByTestId('path-frc254')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /254/ }));
    expect(screen.queryByTestId('path-frc254')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Heatmap' }));
    expect(screen.getByTestId('path-heat').querySelectorAll('rect').length).toBeGreaterThan(0);
  });
});
