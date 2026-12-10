// src/dash/RobotPathCards.tsx — the robot path viewer on the Match page (all six robots) and the
// Team page (one robot, every match). Both render nothing until Auto-Scout has paths to show.
import { useMemo, type ReactNode } from 'react';
import { Route } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatMatchKeyRaw } from '@/lib/formatMatch';
import { cn } from '@/lib/utils';
import { useAutoScoutResults, type AutoScoutResultRow } from '@/dash/autoScoutClient';
import { toTeamMatch } from '@/dash/autoScoutStats';
import { RobotPathViewer } from '@/dash/RobotPathViewer';
import { matchTraces, teamTraces, useMatchPaths, useTeamPaths } from '@/dash/robotPaths';

const CARD = 'border-0 bg-transparent shadow-none sm:border sm:border-zinc-800 sm:bg-zinc-950';

function Shell({ note, className, testid, children }: {
  note: string;
  className?: string;
  testid: string;
  children: ReactNode;
}) {
  return (
    <Card className={cn(CARD, className)} data-testid={testid}>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 px-0 sm:px-6">
        <CardTitle className="flex items-center gap-2 text-zinc-100">
          <Route className="size-5 text-brand" />
          Robot paths
        </CardTitle>
        <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{note}</span>
      </CardHeader>
      <CardContent className="px-0 sm:px-6">{children}</CardContent>
    </Card>
  );
}

const has2026Field = (eventKey: string) => eventKey.startsWith('2026');

export function MatchPathsCard({ eventKey, matchKey }: { eventKey: string; matchKey: string }) {
  const { data: results } = useAutoScoutResults(eventKey);
  const { data: paths } = useMatchPaths(matchKey, results?.find((r) => r.match_key === matchKey)?.imported_at);
  const traces = useMemo(() => (paths ? matchTraces(paths) : []), [paths]);
  if (!traces.length) return null;
  return (
    <Shell note="Video estimate" className="sm:border-border sm:bg-card" testid="match-paths">
      <RobotPathViewer key={matchKey} traces={traces} picture={has2026Field(eventKey)} />
    </Shell>
  );
}

export function TeamPathsCard({ eventKey, teamNumber }: { eventKey: string | null; teamNumber: number }) {
  const { data: results } = useAutoScoutResults(eventKey);
  const played = results?.filter((r) => r.teams?.[teamNumber]);
  if (!eventKey || !played?.length) return null;
  return <TeamPaths eventKey={eventKey} teamNumber={teamNumber} results={played} />;
}

function TeamPaths({ eventKey, teamNumber, results }: {
  eventKey: string;
  teamNumber: number;
  results: AutoScoutResultRow[];
}) {
  const { data: rows } = useTeamPaths(eventKey, teamNumber);
  // A guessed identity may be another robot's driving.
  const unsure = results.filter((r) => toTeamMatch(r, r.teams[teamNumber]).lowConfidence).map((r) => r.match_key).join();
  const traces = useMemo(
    () => teamTraces((rows ?? []).filter((r) => !unsure.split(',').includes(r.match_key)), formatMatchKeyRaw),
    [rows, unsure],
  );
  if (!traces.length) return null;
  return (
    <Shell note="All matches turned to the blue side" testid="team-paths">
      <RobotPathViewer
        key={`${eventKey}-${teamNumber}`}
        traces={traces}
        picture={has2026Field(eventKey)}
        initialView="paths"
        initialPeriod="auto"
      />
    </Shell>
  );
}
