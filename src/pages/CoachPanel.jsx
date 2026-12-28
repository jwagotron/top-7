import React, { useCallback, useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { useRole } from '@/lib/RoleContext';
import TopBar from '@/components/layout/TopBar';
import TeamInviteCard from '@/components/coach/TeamInviteCard';
import TeamMembershipList from '@/components/coach/TeamMembershipList';
import TrainingMonthGrid from '@/components/workouts/TrainingMonthGrid';
import DayWorkoutList from '@/components/coach/DayWorkoutList';
import AssignWorkoutForm from '@/components/coach/AssignWorkoutForm';
import CompletionOverview from '@/components/coach/CompletionOverview';
import CreateTeamModal from '@/components/coach/CreateTeamModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import AthleteGroupManager from '@/components/coach/AthleteGroupManager';
import AthleteFeedbackList from '@/components/coach/AthleteFeedbackList';
import SyncedWearablesPanel from '@/components/coach/SyncedWearablesPanel';
import CoachHomeOverview from '@/components/coach/CoachHomeOverview';
import AiCoachAssistant from '@/components/coach/AiCoachAssistant';
import { Plus, Users, Calendar, CheckCircle2, TrendingUp, MessageSquare, Watch, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { useUnits } from '@/hooks/useUnits';
import usePullToRefresh from '@/hooks/usePullToRefresh';
import PullToRefreshIndicator from '@/components/ui/PullToRefreshIndicator';

import { format, isSameDay, addMonths, subMonths, startOfMonth, endOfMonth } from 'date-fns';
import { parseDateOnly } from '@/lib/dateUtils';

export default function CoachPanel() {
  const { user } = useAuth();
  const { role } = useRole();
  const qc = useQueryClient();
  const { toDisplay, label } = useUnits();

  const [selectedTeamId, setSelectedTeamId] = useState(null);
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [showForm, setShowForm] = useState(false);
  const [editingWorkout, setEditingWorkout] = useState(null);
  const [athleteFilter, setAthleteFilter] = useState('all');
  const [showCreateTeam, setShowCreateTeam] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const location = useLocation();
  const wantsAiCoach = () => location.pathname.startsWith('/coach/ai') || new URLSearchParams(location.search).get('tab') === 'ai';
  const [activeTab, setActiveTab] = useState(() => (wantsAiCoach() ? 'ai' : 'workouts'));
  useEffect(() => {
    if (wantsAiCoach()) setActiveTab('ai');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  // Fetch coach's teams — always fresh, no stale cache
  // RLS on Team entity allows reads where coach_email == user.email
  const { data: myTeams = [], isLoading: isLoadingTeams, refetch: refetchTeams } = useQuery({
    queryKey: ['my-teams', user?.email],
    queryFn: async () => {
      const teams = await base44.entities.Team.filter({ coach_email: user?.email });
      return teams.filter(t => t.status !== 'archived');
    },
    enabled: !!user?.email,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });

  const selectedTeam = myTeams.find(t => t.id === selectedTeamId) || myTeams[0] || null;
  const effectiveTeamId = selectedTeam?.id;

  const handleRefresh = useCallback(async () => {
    await Promise.all([
      refetchTeams(),
      qc.invalidateQueries({ queryKey: ['team-roster'], exact: false }),
      qc.invalidateQueries({ queryKey: ['planned-workouts'], exact: false }),
      qc.invalidateQueries({ queryKey: ['coach-completions'], exact: false }),
      qc.invalidateQueries({ queryKey: ['team-feedback'], exact: false }),
      qc.invalidateQueries({ queryKey: ['team-synced-activities'], exact: false }),
      qc.invalidateQueries({ queryKey: ['athlete-synced-wellness'], exact: false }),
    ]);
  }, [qc, refetchTeams]);
  const ptr = usePullToRefresh(handleRefresh, { path: '/coach' });

  // Fetch ALL members via backend function (service role) to bypass RLS gaps on old records
  const { data: rosterData = {}, isLoading: isLoadingMembers } = useQuery({
    queryKey: ['team-roster', effectiveTeamId],
    queryFn: async () => {
      const res = await base44.functions.invoke('getTeamRoster', { team_id: effectiveTeamId });
      const memberships = res.data?.memberships || [];
      return { memberships };
    },
    enabled: !!effectiveTeamId,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
  const members = rosterData.memberships || [];

  // Exclude the coach themselves — support athlete_email, email, or athlete_id fields on older records
  const resolveEmail = (m) => m.athlete_email || m.email || null;
  const nonCoachMembers = members.filter(m => resolveEmail(m) !== user?.email);
  // Only active members are used for workout assignment
  const activeMembers = nonCoachMembers.filter(m => m.status === 'active');
  const athleteEmails = activeMembers.map(resolveEmail).filter(Boolean);
  const normalizedAthletes = activeMembers.map(m => ({
    email: resolveEmail(m),
    full_name: m.athlete_name || m.full_name || resolveEmail(m),
  }));
  const selectedAthleteEmail = athleteFilter !== 'all' ? athleteFilter : null;
  // Emails to fetch completions for: single athlete or all team athletes
  const targetEmails = selectedAthleteEmail ? [selectedAthleteEmail] : athleteEmails;

  // Real-time: re-fetch when any PlannedWorkout or WorkoutCompletion changes
  useEffect(() => {
    const unsubPW = base44.entities.PlannedWorkout.subscribe(() => {
      qc.invalidateQueries({ queryKey: ['planned-workouts'] });
      qc.invalidateQueries({ queryKey: ['coach-completions'] });
    });
    const unsubWC = base44.entities.WorkoutCompletion.subscribe(() => {
      qc.invalidateQueries({ queryKey: ['coach-completions'] });
    });
    return () => { unsubPW(); unsubWC(); };
  }, [qc]);  

  // Only fetch planned workouts for athletes on THIS team — prevents cross-team data leakage
  const { data: plannedWorkouts = [], isLoading } = useQuery({
    queryKey: ['planned-workouts', effectiveTeamId, athleteEmails],
    queryFn: async () => {
      if (athleteEmails.length === 0) return [];
      // Filter by team_id to prevent cross-team data leakage.
      // Also fetch legacy records (no team_id) scoped by athlete email, then discard any
      // that have a team_id belonging to a different team.
      const results = await Promise.all(
        athleteEmails.map(email => base44.entities.PlannedWorkout.filter({ assigned_to: email, team_id: effectiveTeamId }, 'scheduled_date', 500))
      );
      const seen = new Set();
      const merged = [];
      for (const arr of results) {
        for (const w of arr) {
          if (!seen.has(w.id)) { seen.add(w.id); merged.push(w); }
        }
      }
      return merged.sort((a, b) => a.scheduled_date > b.scheduled_date ? 1 : -1);
    },
    enabled: !!effectiveTeamId,
    staleTime: 5000,
  });

  // Fetch completions via service-role backend function — scoped to this team's planned workout IDs
  const { data: coachCompletions = [], isLoading: isLoadingCompletions } = useQuery({
    queryKey: ['coach-completions', effectiveTeamId, targetEmails.join(','), plannedWorkouts.map(w => w.id).join(',')],
    queryFn: async () => {
      if (!targetEmails.length) return [];
      const res = await base44.functions.invoke('getTeamCompletions', {
        athlete_emails: targetEmails,
        planned_workout_ids: plannedWorkouts.map(w => w.id),
      });
      return res.data?.completions || [];
    },
    enabled: !!effectiveTeamId && targetEmails.length > 0 && !isLoading,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const invalidatePlanned = () => {
    qc.invalidateQueries({ queryKey: ['planned-workouts'] });
    qc.invalidateQueries({ queryKey: ['assigned-plan-workouts'], exact: false });
    qc.invalidateQueries({ queryKey: ['direct-assigned-workouts'], exact: false });
  };

  const createMut = useMutation({
    mutationFn: (d) => Array.isArray(d)
      ? base44.entities.PlannedWorkout.bulkCreate(d)
      : base44.entities.PlannedWorkout.create(d),
    onSuccess: () => {
      invalidatePlanned();
      setShowForm(false);
      toast.success('Workout assigned!');
    },
    onError: () => toast.error('Could not assign workout. Try again.'),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, data }) => base44.entities.PlannedWorkout.update(id, data),
    onSuccess: () => {
      invalidatePlanned();
      setEditingWorkout(null);
      toast.success('Workout updated!');
    },
    onError: () => toast.error('Could not update workout. Try again.'),
  });

  const deleteMut = useMutation({
    mutationFn: (id) => base44.entities.PlannedWorkout.delete(id),
    onSuccess: () => { invalidatePlanned(); toast.success('Assigned workout deleted'); },
    onError: (error) => toast.error(error?.message || 'Could not delete assigned workout. Please try again.'),
  });

  const handleMonthChange = (dir) => {
    if (dir === 0) { setCurrentMonth(new Date()); setSelectedDate(new Date()); }
    else setCurrentMonth(p => dir === 1 ? addMonths(p, 1) : subMonths(p, 1));
  };

  const filteredWorkouts = athleteFilter === 'all'
    ? plannedWorkouts
    : plannedWorkouts.filter(w => w.assigned_to === athleteFilter);

  const dayWorkouts = filteredWorkouts.filter(w => isSameDay(parseDateOnly(w.scheduled_date), selectedDate));

  const mStart = startOfMonth(currentMonth);
  const mEnd = endOfMonth(currentMonth);
  const monthWorkouts = filteredWorkouts.filter(w => {
    const d = parseDateOnly(w.scheduled_date);
    return d >= mStart && d <= mEnd;
  });
  // Only count completions for workouts that belong to THIS team
  const teamWorkoutIds = new Set(plannedWorkouts.map(w => w.id));
  const teamCompletions = coachCompletions.filter(c =>
    c.planned_workout_id && teamWorkoutIds.has(c.planned_workout_id)
  );
  const coachCompletedIds = new Set(
    teamCompletions
      .filter(c => c.status === 'completed')
      .map(c => c.planned_workout_id)
  );
  const monthAssignmentIds = monthWorkouts.map(w => w.id);
  const matchedCompletedIds = monthAssignmentIds.filter(id => coachCompletedIds.has(id));

  const stats = {
    assigned: monthWorkouts.length,
    completed: matchedCompletedIds.length,
    remaining: monthWorkouts.length - matchedCompletedIds.length,
    rate: monthWorkouts.length > 0 ? Math.round((matchedCompletedIds.length / monthWorkouts.length) * 100) : 0,
  };

  const isStatsLoading = isLoading || isLoadingCompletions;



  return (
      <div className="min-h-screen bg-background">
        <PullToRefreshIndicator {...ptr} />
        <TopBar title="Coach Panel">
          {/* Team selector */}
          {myTeams.length > 1 && (
            <Select value={effectiveTeamId || ''} onValueChange={setSelectedTeamId}>
              <SelectTrigger className="w-36 h-8 text-xs">
                <SelectValue placeholder="Select team" />
              </SelectTrigger>
              <SelectContent>
                {myTeams.map(t => (
                  <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button size="sm" className="h-8 px-2 gap-1" onClick={() => setShowForm(true)}>
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Assign</span>
          </Button>
        </TopBar>

        <div className="p-4 lg:p-6 max-w-7xl mx-auto space-y-5 pb-24 lg:pb-8">

          {/* No teams yet */}
          {isLoadingTeams ? (
            <div className="flex justify-center py-24">
              <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
            </div>
          ) : myTeams.length === 0 ? (
            <div className="text-center py-16">
              <div className="w-16 h-16 rounded-2xl bg-secondary/10 flex items-center justify-center mx-auto mb-4">
                <Users className="w-8 h-8 text-secondary" />
              </div>
              <h2 className="text-xl font-bold mb-2">No teams yet</h2>
              <p className="text-muted-foreground text-sm mb-6 max-w-xs mx-auto">
                Create your first team to start adding athletes and assigning workouts.
              </p>
              <Button onClick={() => setShowCreateTeam(true)}>
                <Plus className="w-4 h-4 mr-2" /> Create Your First Team
              </Button>
            </div>
          ) : !isLoadingTeams && (
            <>
              {/* Team header + Invite card */}
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-3">
                  {selectedTeam?.logo_url && (
                    <img src={selectedTeam.logo_url} alt="logo" className="w-8 h-8 rounded-lg object-cover" />
                  )}
                  <div>
                    <h2 className="font-bold text-base">{selectedTeam?.name}</h2>
                    {selectedTeam?.school_club && <p className="text-xs text-muted-foreground">{selectedTeam.school_club}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => setShowCreateTeam(true)}>
                    <Plus className="w-3 h-3" /> New Team
                  </Button>
                </div>
              </div>

              {/* Invite button */}
              {selectedTeam && (
                <Button onClick={() => setShowInvite(true)} className="mb-5 gap-2">
                  <Plus className="w-4 h-4" /> Invite Athlete
                </Button>
              )}

              <CoachHomeOverview
                teamId={effectiveTeamId}
                athletes={normalizedAthletes}
                plannedWorkouts={plannedWorkouts}
                completions={teamCompletions}
                onAssign={() => setShowForm(true)}
                onViewDate={(d) => {
                  setSelectedDate(d);
                  setCurrentMonth(d);
                  setActiveTab('workouts');
                  document.getElementById('coach-calendar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                onEditWorkout={(w) => setEditingWorkout(w)}
                onOpenAiCoach={() => {
                  setActiveTab('ai');
                  setTimeout(() => document.getElementById('coach-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
                }}
              />

              <Tabs value={activeTab} onValueChange={setActiveTab} id="coach-tabs">
                <TabsList className="flex w-full sm:w-auto justify-start overflow-x-auto h-auto flex-nowrap">
                  <TabsTrigger value="ai" className="text-xs px-3 gap-1 data-[state=active]:text-primary">
                    <Sparkles className="w-3.5 h-3.5" /> AI Coach
                  </TabsTrigger>
                  <TabsTrigger value="workouts" className="text-xs px-3">Workouts</TabsTrigger>
                  <TabsTrigger value="athletes" className="text-xs px-3">
                    Athletes {nonCoachMembers.filter(m => m.status === 'pending').length > 0 && <Badge className="ml-1 h-4 px-1 text-[10px]">{nonCoachMembers.filter(m => m.status === 'pending').length}</Badge>}
                  </TabsTrigger>
                  <TabsTrigger value="feedback" className="text-xs px-3 gap-1">
                    <MessageSquare className="w-3.5 h-3.5" /> Feedback
                  </TabsTrigger>
                  <TabsTrigger value="synced" className="text-xs px-3 gap-1">
                    <Watch className="w-3.5 h-3.5" /> Synced Data
                  </TabsTrigger>
                </TabsList>

              {/* AI COACH TAB */}
              <TabsContent value="ai" className="mt-0">
                <AiCoachAssistant
                  teamId={effectiveTeamId}
                  athletes={normalizedAthletes}
                  plannedWorkouts={plannedWorkouts}
                />
              </TabsContent>

              {/* WORKOUTS TAB */}
              <TabsContent value="workouts" className="space-y-4 mt-0">
                {/* Stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {isStatsLoading ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="bg-card border border-border rounded-xl p-3 flex items-center gap-2 animate-pulse">
                        <div className="w-8 h-8 rounded-lg bg-muted shrink-0" />
                        <div className="space-y-1.5">
                          <div className="h-5 w-8 bg-muted rounded" />
                          <div className="h-2.5 w-14 bg-muted rounded" />
                        </div>
                      </div>
                    ))
                  ) : [
                    { icon: Calendar, color: 'text-primary', bg: 'bg-primary/10', value: stats.assigned, label: 'Assigned (month)' },
                    { icon: CheckCircle2, color: 'text-secondary', bg: 'bg-secondary/10', value: stats.completed, label: 'Completed (month)' },
                    { icon: Users, color: 'text-muted-foreground', bg: 'bg-muted', value: stats.remaining, label: 'Not completed (month)' },
                    { icon: TrendingUp, color: 'text-accent', bg: 'bg-accent/10', value: `${stats.rate}%`, label: 'Month rate' },
                  ].map(({ icon: Icon, color, bg, value, label: lbl }) => (
                    <div key={lbl} className="bg-card border border-border rounded-xl p-3 flex items-center gap-2">
                      <div className={`w-8 h-8 rounded-lg ${bg} flex items-center justify-center shrink-0`}>
                        <Icon className={`w-4 h-4 ${color}`} />
                      </div>
                      <div>
                        <p className="text-lg font-bold leading-none">{value}</p>
                        <p className="text-[10px] text-muted-foreground">{lbl}</p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Athlete filter */}
                <Select value={athleteFilter} onValueChange={setAthleteFilter}>
                  <SelectTrigger className="w-44 text-sm h-8">
                    <Users className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Athletes</SelectItem>
                    {activeMembers.map(m => (
                      <SelectItem key={m.athlete_email} value={m.athlete_email}>
                        {m.athlete_name || m.athlete_email}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <CompletionOverview plannedWorkouts={filteredWorkouts} completions={teamCompletions} athleteFilter={athleteFilter} mStart={mStart} mEnd={mEnd} />

                <div className="grid lg:grid-cols-3 gap-4">
                  <div id="coach-calendar" className="lg:col-span-2">
                    {isLoading ? (
                      <div className="flex justify-center py-20 bg-card border border-border rounded-2xl">
                        <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
                      </div>
                    ) : (
                      <TrainingMonthGrid
                        currentMonth={currentMonth}
                        onMonthChange={handleMonthChange}
                        plannedWorkouts={filteredWorkouts}
                        completions={teamCompletions}
                        selectedDate={selectedDate}
                        onSelectDate={setSelectedDate}
                        permissions={{ canAssign: true, canComplete: false }}
                        onAddClick={(day) => { setSelectedDate(day); setShowForm(true); }}
                      />
                    )}
                  </div>
                  <DayWorkoutList
                    date={selectedDate}
                    workouts={dayWorkouts}
                    completions={teamCompletions}
                    onEdit={setEditingWorkout}
                    onDelete={(id) => {
                      const workoutToDelete = plannedWorkouts.find(w => w.id === id);
                      if (window.confirm(`Delete "${workoutToDelete?.title || 'this assigned workout'}"? This cannot be undone.`)) {
                        deleteMut.mutate(id);
                      }
                    }}
                  />
                </div>
              </TabsContent>

              {/* FEEDBACK TAB */}
              <TabsContent value="feedback" className="mt-0">
                <AthleteFeedbackList
                  teamId={effectiveTeamId}
                  plannedWorkouts={plannedWorkouts}
                  athleteEmail={selectedAthleteEmail}
                />
              </TabsContent>

              {/* SYNCED WEARABLES TAB */}
              <TabsContent value="synced" className="mt-0">
                <SyncedWearablesPanel
                  teamId={effectiveTeamId}
                  athletes={normalizedAthletes}
                  selectedAthleteEmail={selectedAthleteEmail}
                />
              </TabsContent>

              {/* ATHLETES TAB */}
              <TabsContent value="athletes" className="mt-0 space-y-6">
                <TeamMembershipList teamId={effectiveTeamId} coachEmail={user?.email} members={members} />
                <div className="border-t border-border pt-5">
                  <AthleteGroupManager teamId={effectiveTeamId} coachEmail={user?.email} members={members} />
                </div>
              </TabsContent>
              </Tabs>
              </>
              )}
        </div>

        {/* Assign workout form */}
        <AssignWorkoutForm
          open={showForm}
          onClose={() => setShowForm(false)}
          onSubmit={(d) => createMut.mutate(d)}
          isSubmitting={createMut.isPending}
          defaultDate={format(selectedDate, 'yyyy-MM-dd')}
          athletes={normalizedAthletes}
          athleteFilter={athleteFilter}
          teamId={effectiveTeamId}
        />
        {editingWorkout && (
          <AssignWorkoutForm
            open={!!editingWorkout}
            onClose={() => setEditingWorkout(null)}
            onSubmit={(d) => updateMut.mutate({ id: editingWorkout.id, data: d })}
            isSubmitting={updateMut.isPending}
            workout={editingWorkout}
            athletes={normalizedAthletes}
            athleteFilter={athleteFilter}
            teamId={effectiveTeamId}
          />
        )}

        <CreateTeamModal
          open={showCreateTeam}
          onClose={() => setShowCreateTeam(false)}
          onCreated={() => { refetchTeams(); setShowCreateTeam(false); }}
          coachEmail={user?.email}
        />

        {/* Invite modal */}
        {showInvite && selectedTeam && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-card rounded-2xl shadow-xl max-w-md w-full">
              <div className="flex items-center justify-between p-6 border-b border-border">
                <h2 className="text-lg font-bold">Invite Athlete</h2>
                <button
                  onClick={() => setShowInvite(false)}
                  aria-label="Close invite modal"
                  className="text-muted-foreground hover:text-foreground w-8 h-8 flex items-center justify-center rounded-md hover:bg-muted transition-colors"
                >
                  ✕
                </button>
              </div>
              <div className="p-6">
                <TeamInviteCard team={selectedTeam} onTeamUpdated={() => { refetchTeams(); setShowInvite(false); }} />
              </div>
            </div>
          </div>
        )}
      </div>
  );
}