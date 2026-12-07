import React, { useEffect, useState } from 'react';
import { Calendar as CalendarIcon, Flag, AlertTriangle, FolderKanban, ChevronLeft, ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { Select } from '../../components/ui/Input';
import { StatusBadge } from '../../components/ui/Badge';
import { projectsApi, tasksApi, milestonesApi, getApiErrorMessage } from '../../services/api';
import { formatDate } from '../../utils/design';
import type { Project, Task, Milestone } from '../../types';

interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  kind: 'task' | 'project' | 'milestone';
  status: string;
  projectId: string;
  overdue: boolean;
}

export function CalendarPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [filterProject, setFilterProject] = useState('all');
  const [filterKind, setFilterKind] = useState('all');
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  useEffect(() => {
    Promise.all([
      projectsApi.list({ page_size: 100 }),
      tasksApi.list({ page_size: 200 }),
      milestonesApi.list(),
    ])
      .then(([pRes, tRes, mRes]) => {
        setProjects(pRes.data?.items || []);
        setTasks(tRes.data || []);
        setMilestones(mRes.data || []);
      })
      .catch(err => toast.error(getApiErrorMessage(err, 'Failed to load calendar events')));
  }, []);

  const todayStr = new Date().toISOString().split('T')[0];

  const events: CalendarEvent[] = [
    ...tasks
      .filter(t => t.deadline)
      .map(t => {
        const dStr = String(t.deadline).split('T')[0];
        return {
          id: `t-${t.id}`,
          title: t.name,
          date: dStr,
          kind: 'task' as const,
          status: t.status,
          projectId: t.project_id,
          overdue: dStr < todayStr && t.status !== 'completed',
        };
      }),
    ...projects
      .filter(p => p.deadline)
      .map(p => {
        const dStr = String(p.deadline).split('T')[0];
        return {
          id: `p-${p.id}`,
          title: `Project Due: ${p.name}`,
          date: dStr,
          kind: 'project' as const,
          status: p.status,
          projectId: p.id,
          overdue: dStr < todayStr && p.status !== 'completed',
        };
      }),
    ...milestones.map(m => {
      const dStr = String(m.due_date).split('T')[0];
      return {
        id: `m-${m.id}`,
        title: `Milestone: ${m.title}`,
        date: dStr,
        kind: 'milestone' as const,
        status: m.status,
        projectId: m.project_id,
        overdue: dStr < todayStr && m.status !== 'achieved',
      };
    }),
  ].filter(ev => {
    if (filterProject !== 'all' && ev.projectId !== filterProject) return false;
    if (filterKind === 'overdue') return ev.overdue;
    if (filterKind !== 'all' && ev.kind !== filterKind) return false;
    return true;
  });

  const year = monthCursor.getFullYear();
  const month = monthCursor.getMonth();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();

  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const overdueEvents = events.filter(e => e.overdue);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Schedule & Calendar</h1>
          <p className="text-sm text-slate-500 mt-1">Unified view of task due dates, project deadlines, milestones & overdue items</p>
        </div>
        <div className="flex gap-2.5">
          <Select
            value={filterProject}
            onChange={e => setFilterProject(e.target.value)}
            className="w-48"
            options={[{ value: 'all', label: 'All Projects' }, ...projects.map(p => ({ value: p.id, label: p.name }))]}
          />
          <Select
            value={filterKind}
            onChange={e => setFilterKind(e.target.value)}
            className="w-40"
            options={[
              { value: 'all', label: 'All Events' },
              { value: 'task', label: 'Tasks Only' },
              { value: 'project', label: 'Project Deadlines' },
              { value: 'milestone', label: 'Milestones' },
              { value: 'overdue', label: 'Overdue Only' },
            ]}
          />
        </div>
      </div>

      {overdueEvents.length > 0 && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-3 text-xs text-rose-800 font-medium">
          <AlertTriangle size={16} className="text-rose-600 flex-shrink-0" />
          <span><strong>{overdueEvents.length} overdue item(s)</strong> require attention across your schedule.</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <Card className="lg:col-span-3">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold text-slate-900">
              {monthCursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </h2>
            <div className="flex gap-1.5">
              <button
                onClick={() => setMonthCursor(new Date(year, month - 1, 1))}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                onClick={() => setMonthCursor(new Date(year, month + 1, 1))}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2 text-center text-[11px] font-bold text-slate-500 mb-2">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <div key={d}>{d}</div>)}
          </div>

          <div className="grid grid-cols-7 gap-2">
            {cells.map((day, idx) => {
              if (!day) return <div key={`empty-${idx}`} className="min-h-[86px] rounded-xl bg-slate-50/50" />;
              const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayEvents = events.filter(e => e.date === dateStr);
              const isToday = dateStr === todayStr;

              return (
                <div
                  key={dateStr}
                  className={`min-h-[86px] p-1.5 rounded-xl border text-left ${
                    isToday ? 'border-indigo-500 bg-indigo-50/40' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className={`text-[11px] font-bold mb-1 ${isToday ? 'text-indigo-700' : 'text-slate-600'}`}>{day}</div>
                  <div className="space-y-1">
                    {dayEvents.slice(0, 3).map(ev => (
                      <div
                        key={ev.id}
                        title={ev.title}
                        className={`text-[10px] px-1.5 py-0.5 rounded truncate font-medium ${
                          ev.overdue
                            ? 'bg-rose-100 text-rose-800'
                            : ev.kind === 'milestone'
                              ? 'bg-amber-100 text-amber-800'
                              : ev.kind === 'project'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {ev.title}
                      </div>
                    ))}
                    {dayEvents.length > 3 && (
                      <div className="text-[9px] text-slate-400 font-semibold">+{dayEvents.length - 3} more</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <CardHeader title="Upcoming Deadlines" icon={<CalendarIcon size={16} />} />
          <div className="space-y-2.5 max-h-[520px] overflow-y-auto">
            {events.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-8">No scheduled deadlines match filter.</p>
            ) : (
              [...events]
                .sort((a, b) => a.date.localeCompare(b.date))
                .slice(0, 15)
                .map(ev => (
                  <div key={ev.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-semibold text-slate-900 truncate flex items-center gap-1">
                        {ev.kind === 'milestone' && <Flag size={11} className="text-amber-600" />}
                        {ev.kind === 'project' && <FolderKanban size={11} className="text-indigo-600" />}
                        {ev.title}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className={ev.overdue ? 'text-rose-600 font-bold' : 'text-slate-500'}>
                        {formatDate(ev.date)} {ev.overdue ? '(Overdue)' : ''}
                      </span>
                      <StatusBadge status={ev.status} />
                    </div>
                  </div>
                ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
