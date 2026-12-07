import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, LayoutGrid, GanttChart, GitBranch, AlertTriangle, Brain, Flag, Plus, GripVertical, MessageSquare, Paperclip, Megaphone } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { StatusBadge, PriorityBadge } from '../../components/ui/Badge';
import { ProgressBar } from '../../components/ui/Progress';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { projectsApi, tasksApi, predictionsApi, milestonesApi, collaborationApi, getApiErrorMessage } from '../../services/api';
import { formatDate } from '../../utils/design';
import type { Project, Task, Milestone } from '../../types';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

const tabs = [
  { key: 'overview', label: 'Overview', icon: LayoutGrid },
  { key: 'tasks', label: 'Kanban Board', icon: LayoutGrid },
  { key: 'gantt', label: 'Gantt Timeline', icon: GanttChart },
  { key: 'milestones', label: 'Milestones', icon: Flag },
  { key: 'collaboration', label: 'Collaboration', icon: MessageSquare },
  { key: 'dependencies', label: 'Dependencies', icon: GitBranch },
  { key: 'risk', label: 'Risk Summary', icon: AlertTriangle },
  { key: 'ai', label: 'AI Predictions', icon: Brain },
];

const KANBAN_COLS: { key: Task['status']; label: string; color: string }[] = [
  { key: 'not_started', label: 'To Do', color: '#64748B' },
  { key: 'in_progress', label: 'In Progress', color: '#0284C7' },
  { key: 'in_review', label: 'In Review', color: '#4F46E5' },
  { key: 'blocked', label: 'Blocked', color: '#DC2626' },
  { key: 'completed', label: 'Completed', color: '#059669' },
];

export function ProjectWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [forecast, setForecast] = useState<any>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [ganttFilter, setGanttFilter] = useState<'all' | 'critical' | 'incomplete'>('all');
  const [milestoneModal, setMilestoneModal] = useState(false);
  const [mForm, setMForm] = useState({ title: '', description: '', due_date: '', status: 'upcoming' });
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [annForm, setAnnForm] = useState({ title: '', message: '' });
  const [selectedTaskId, setSelectedTaskId] = useState<string>('');
  const [comments, setComments] = useState<any[]>([]);
  const [commentText, setCommentText] = useState('');
  const [attachments, setAttachments] = useState<any[]>([]);

  const loadWorkspace = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [projRes, tasksRes, fcRes, msRes, annRes] = await Promise.all([
        projectsApi.get(id),
        tasksApi.list({ project_id: id, page_size: 200 }),
        predictionsApi.projectCompletion(id).catch(() => ({ data: null })),
        milestonesApi.list(id).catch(() => ({ data: [] })),
        collaborationApi.announcements(id).catch(() => ({ data: [] })),
      ]);
      setProject(projRes.data);
      const tList = tasksRes.data || [];
      setTasks(tList);
      setForecast(fcRes.data);
      setMilestones(msRes.data || []);
      setAnnouncements(annRes.data || []);
      if (tList[0] && !selectedTaskId) {
        setSelectedTaskId(tList[0].id);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load project workspace'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
  }, [id]);

  useEffect(() => {
    if (!selectedTaskId) return;
    Promise.all([
      collaborationApi.comments(selectedTaskId).catch(() => ({ data: [] })),
      collaborationApi.attachments(selectedTaskId).catch(() => ({ data: [] })),
    ]).then(([cRes, aRes]) => {
      setComments(cRes.data || []);
      setAttachments(aRes.data || []);
    });
  }, [selectedTaskId]);

  const handleKanbanDrop = async (taskId: string, newStatus: Task['status']) => {
    try {
      await tasksApi.update(taskId, {
        status: newStatus,
        ...(newStatus === 'completed' ? { completion_percentage: 100 } : {}),
      });
      toast.success('Status updated & synchronized across views');
      await loadWorkspace();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to move task'));
    }
  };

  const handleCreateMilestone = async () => {
    if (!id || !mForm.title.trim() || !mForm.due_date) {
      toast.error('Title and due date are required');
      return;
    }
    try {
      await milestonesApi.create({ project_id: id, ...mForm });
      toast.success('Milestone added!');
      setMilestoneModal(false);
      setMForm({ title: '', description: '', due_date: '', status: 'upcoming' });
      await loadWorkspace();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to create milestone'));
    }
  };

  const handleDurationAdjust = async (task: Task, newDur: number) => {
    try {
      await tasksApi.update(task.id, { estimated_duration: Math.max(1, newDur) });
      toast.success('Timeline updated & CPM recalculated');
      await loadWorkspace();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update schedule'));
    }
  };

  if (loading) {
    return <div className="py-20 text-center text-sm text-slate-500">Loading live project workspace...</div>;
  }

  if (!project) {
    return (
      <div className="py-20 text-center">
        <p className="text-slate-700 font-medium mb-4">Project not found</p>
        <Link to="/projects"><Button>Back to Projects</Button></Link>
      </div>
    );
  }

  const criticalIds = new Set<string>(forecast?.critical_path_tasks || []);
  const cpmSchedule: Record<string, { es: number; ef: number; duration?: number; total_float: number; is_critical: boolean }> = forecast?.schedule || {};
  const totalProjectSpan = Math.max(1, forecast?.days_remaining || 30);
  const riskColor = { low: '#059669', moderate: '#D97706', high: '#EA580C', critical: '#DC2626' }[project.risk_level || 'low'];

  const renderOverview = () => (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Total Tasks', value: project.total_tasks, color: '#4F46E5' },
          { label: 'Completed', value: project.completed_tasks, color: '#059669' },
          { label: 'Delayed / Blocked', value: project.delayed_tasks, color: '#D97706' },
          { label: 'Progress', value: `${project.completion_percentage}%`, color: '#0284C7' },
        ].map(s => (
          <div key={s.label} className="bg-slate-50 rounded-xl p-4 border border-slate-200 text-center">
            <div className="text-2xl font-bold mb-1" style={{ color: s.color }}>{s.value}</div>
            <div className="text-xs text-slate-500 font-medium">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader title="Task Status Distribution" />
          <ResponsiveContainer width="100%" height={190}>
            <BarChart data={KANBAN_COLS.map(c => ({
              name: c.label,
              count: tasks.filter(t => t.status === c.key).length,
            }))}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="name" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} />
              <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 8, fontSize: 12, color: '#0F172A' }} />
              <Bar dataKey="count" fill="#4F46E5" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <CardHeader title="CPM Completion Forecast" icon={<Brain size={16} />} />
          <div className="space-y-3">
            {[
              { label: 'Planned Deadline', value: formatDate(project.deadline), color: '#64748B' },
              { label: 'CPM Predicted Completion', value: formatDate(forecast?.predicted_completion || project.predicted_completion_date), color: riskColor },
              { label: 'Predicted Delay Delta', value: (forecast?.delay_days || 0) > 0 ? `+${forecast.delay_days} days` : 'On Schedule', color: riskColor },
              { label: 'Critical Path Tasks', value: `${criticalIds.size} tasks (${forecast?.days_remaining || 0}d span)`, color: '#4F46E5' },
            ].map(row => (
              <div key={row.label} className="flex justify-between items-center py-2 border-b border-slate-100 last:border-0">
                <span className="text-sm text-slate-600">{row.label}</span>
                <span className="text-sm font-semibold" style={{ color: row.color }}>{row.value}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );

  const renderKanban = () => (
    <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
      {KANBAN_COLS.map(col => {
        const colTasks = tasks.filter(t => t.status === col.key || (col.key === 'blocked' && t.status === 'delayed'));
        return (
          <div
            key={col.key}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              if (draggedTaskId) {
                handleKanbanDrop(draggedTaskId, col.key);
                setDraggedTaskId(null);
              }
            }}
            className="bg-slate-50/90 rounded-xl border border-slate-200 p-3.5 min-h-[300px]"
          >
            <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-200">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: col.color }}>{col.label}</span>
              <span className="text-xs font-bold text-slate-600 bg-white px-2 py-0.5 rounded-full border border-slate-200">{colTasks.length}</span>
            </div>
            <div className="space-y-2.5">
              {colTasks.map(task => {
                const prob = task.delay_probability ?? 0;
                const rColor = prob > 0.75 ? '#DC2626' : prob > 0.5 ? '#D97706' : '#059669';
                return (
                  <div
                    key={task.id}
                    draggable
                    onDragStart={() => setDraggedTaskId(task.id)}
                    onDragEnd={() => setDraggedTaskId(null)}
                    className="bg-white rounded-xl p-3 border border-slate-200 hover:border-indigo-300 shadow-xs cursor-grab"
                  >
                    <div className="flex items-start justify-between gap-1 mb-1.5">
                      <p className="text-xs font-semibold text-slate-900 leading-tight">{task.name}</p>
                      <GripVertical size={12} className="text-slate-300 flex-shrink-0" />
                    </div>
                    <div className="flex items-center justify-between mb-2">
                      <PriorityBadge priority={task.priority} />
                      {task.delay_probability !== null && task.delay_probability !== undefined && (
                        <span className="text-[10px] font-bold" style={{ color: rColor }}>{Math.round(prob * 100)}% risk</span>
                      )}
                    </div>
                    <ProgressBar value={task.completion_percentage} size="sm" color={prob > 0.5 ? 'danger' : 'primary'} />
                    <div className="flex items-center justify-between mt-2 text-[10px] text-slate-500">
                      <span>{task.assigned_name || 'Unassigned'}</span>
                      <span>{formatDate(task.deadline)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderGantt = () => {
    const ganttTasks = tasks.filter(t => {
      if (ganttFilter === 'critical') return criticalIds.has(t.id);
      if (ganttFilter === 'incomplete') return t.status !== 'completed';
      return true;
    });

    return (
      <Card>
        <CardHeader
          title="Interactive Gantt Timeline (CPM Synchronized)"
          subtitle="Bars reflect CPM Earliest Start (ES) and Earliest Finish (EF) in days; red/amber indicates critical path or delay"
          action={
            <div className="flex gap-1.5">
              {(['all', 'critical', 'incomplete'] as const).map(f => (
                <button
                  key={f}
                  onClick={() => setGanttFilter(f)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold capitalize ${
                    ganttFilter === f ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          }
        />

        {ganttTasks.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-400">No tasks match the current timeline filter.</div>
        ) : (
          <div className="space-y-3 mt-2">
            {ganttTasks.map((task) => {
              const sched = cpmSchedule[task.id];
              const es = sched?.es ?? 0;
              const dur = sched?.duration ?? (task.estimated_duration || 5);
              const leftPct = Math.min(85, Math.round((es / totalProjectSpan) * 100));
              const widthPct = Math.max(10, Math.min(100 - leftPct, Math.round((Math.max(1, dur) / totalProjectSpan) * 100)));
              const isCrit = criticalIds.has(task.id);
              const isDelayed = task.status === 'blocked' || task.status === 'delayed';

              return (
                <div key={task.id} className="grid grid-cols-12 items-center gap-3 p-2.5 rounded-xl bg-slate-50/70 border border-slate-100">
                  <div className="col-span-12 md:col-span-4 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {isCrit && <span className="text-[10px] font-bold text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">CP</span>}
                      <span className="text-xs font-semibold text-slate-900 truncate">{task.name}</span>
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      Day {es}→{es + dur} · {task.prerequisite_tasks?.length || 0} prereq(s) · Slack {sched?.total_float ?? 0}d
                    </div>
                  </div>

                  <div className="col-span-8 md:col-span-5 bg-slate-200/70 rounded-full h-6 relative overflow-hidden">
                    <div
                      className={`h-full rounded-full flex items-center px-2.5 text-[10px] font-bold text-white shadow-xs ${
                        isDelayed ? 'bg-rose-600' : isCrit ? 'bg-amber-500' : task.status === 'completed' ? 'bg-emerald-600' : 'bg-indigo-600'
                      }`}
                      style={{ width: `${widthPct}%`, marginLeft: `${leftPct}%` }}
                    >
                      <span className="truncate">{task.completion_percentage}%</span>
                    </div>
                  </div>

                  <div className="col-span-4 md:col-span-3 flex items-center justify-end gap-1.5">
                    <button
                      onClick={() => handleDurationAdjust(task, (task.estimated_duration || 5) - 1)}
                      className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-xs font-bold hover:bg-slate-100"
                      title="Decrease estimated days"
                    >
                      -1d
                    </button>
                    <span className="text-xs font-semibold text-slate-700 w-8 text-center">{task.estimated_duration || 5}d</span>
                    <button
                      onClick={() => handleDurationAdjust(task, (task.estimated_duration || 5) + 1)}
                      className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-xs font-bold hover:bg-slate-100"
                      title="Increase estimated days"
                    >
                      +1d
                    </button>
                    <StatusBadge status={task.status} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    );
  };

  const renderMilestones = () => (
    <Card>
      <CardHeader
        title="Project Milestones"
        subtitle="Key delivery gates tracked on timeline & calendar"
        icon={<Flag size={16} />}
        action={<Button size="sm" icon={<Plus size={14} />} onClick={() => setMilestoneModal(true)}>Add Milestone</Button>}
      />
      {milestones.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400">No milestones created for this project yet.</div>
      ) : (
        <div className="space-y-3">
          {milestones.map(m => (
            <div key={m.id} className="flex items-center justify-between p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
              <div>
                <p className="text-sm font-semibold text-slate-900">{m.title}</p>
                <p className="text-xs text-slate-500 mt-0.5">{m.description || 'Project delivery milestone'} · Due {formatDate(m.due_date)}</p>
              </div>
              <div className="flex items-center gap-2">
                <Select
                  value={m.status}
                  onChange={async e => {
                    await milestonesApi.update(m.id, { status: e.target.value });
                    toast.success('Milestone status updated');
                    await loadWorkspace();
                  }}
                  options={[
                    { value: 'upcoming', label: 'Upcoming' },
                    { value: 'achieved', label: 'Achieved' },
                    { value: 'missed', label: 'Missed' },
                  ]}
                  className="w-32"
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );

  const renderContent = () => {
    switch (activeTab) {
      case 'overview': return renderOverview();
      case 'tasks': return renderKanban();
      case 'gantt': return renderGantt();
      case 'milestones': return renderMilestones();
      case 'collaboration':
        return (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader title="Project Announcements" subtitle="Broadcast updates to project team" icon={<Megaphone size={16} />} />
              <div className="space-y-3 mb-4">
                <Input placeholder="Announcement title..." value={annForm.title} onChange={e => setAnnForm(f => ({ ...f, title: e.target.value }))} />
                <div className="flex gap-2">
                  <Input placeholder="Share milestone update or blocker..." value={annForm.message} onChange={e => setAnnForm(f => ({ ...f, message: e.target.value }))} className="flex-1" />
                  <Button
                    size="sm"
                    onClick={async () => {
                      if (!annForm.title.trim() || !annForm.message.trim()) return;
                      await collaborationApi.createAnnouncement({ project_id: project.id, ...annForm });
                      setAnnForm({ title: '', message: '' });
                      toast.success('Announcement posted!');
                      await loadWorkspace();
                    }}
                  >
                    Post
                  </Button>
                </div>
              </div>
              <div className="space-y-2.5 max-h-64 overflow-y-auto">
                {announcements.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-4">No announcements yet.</p>
                ) : (
                  announcements.map(a => (
                    <div key={a.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                      <div className="flex justify-between font-semibold text-slate-900 mb-1">
                        <span>{a.title}</span>
                        <span className="text-slate-400 font-normal">{a.author_name}</span>
                      </div>
                      <p className="text-slate-600">{a.message}</p>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Task Comments & Attachments" subtitle="Use @name to mention team members" icon={<MessageSquare size={16} />} />
              <div className="space-y-3">
                <Select
                  label="Select Task"
                  value={selectedTaskId}
                  onChange={e => setSelectedTaskId(e.target.value)}
                  options={tasks.map(t => ({ value: t.id, label: t.name }))}
                />
                <div className="space-y-2 max-h-44 overflow-y-auto p-2 bg-slate-50 rounded-xl border border-slate-200">
                  {comments.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">No comments on this task yet.</p>
                  ) : (
                    comments.map(c => (
                      <div key={c.id} className="bg-white p-2.5 rounded-lg border border-slate-100 text-xs">
                        <div className="flex justify-between font-semibold text-slate-900">
                          <span>{c.author_name}</span>
                          <span className="text-[10px] text-slate-400 font-normal">{formatDate(c.created_at)}</span>
                        </div>
                        <p className="text-slate-700 mt-1">{c.content}</p>
                      </div>
                    ))
                  )}
                </div>
                <div className="flex gap-2">
                  <Input
                    placeholder="Write comment (e.g. @Emily please review)..."
                    value={commentText}
                    onChange={e => setCommentText(e.target.value)}
                    className="flex-1"
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      if (!selectedTaskId || !commentText.trim()) return;
                      const res = await collaborationApi.addComment(selectedTaskId, commentText);
                      setComments(prev => [...prev, res.data]);
                      setCommentText('');
                      toast.success('Comment posted!');
                    }}
                  >
                    Send
                  </Button>
                </div>

                <div className="pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-slate-700 flex items-center gap-1"><Paperclip size={12} /> Attachments ({attachments.length})</span>
                    <label className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer">
                      Upload File
                      <input
                        type="file"
                        className="hidden"
                        onChange={async e => {
                          const file = e.target.files?.[0];
                          if (!file || !selectedTaskId) return;
                          try {
                            const res = await collaborationApi.uploadAttachment(selectedTaskId, file);
                            setAttachments(prev => [res.data, ...prev]);
                            toast.success(`Uploaded ${file.name}`);
                          } catch (err) {
                            toast.error(getApiErrorMessage(err, 'Upload failed'));
                          }
                        }}
                      />
                    </label>
                  </div>
                  <div className="space-y-1">
                    {attachments.map(att => (
                      <div key={att.id} className="flex justify-between text-[11px] bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200">
                        <span className="font-medium text-slate-800 truncate">{att.filename}</span>
                        <span className="text-slate-400">{Math.max(1, Math.round(att.file_size / 1024))} KB</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </Card>
          </div>
        );
      case 'dependencies':
        return (
          <Card>
            <CardHeader title="Project Dependencies" subtitle={`${tasks.reduce((acc, t) => acc + (t.prerequisite_tasks?.length || 0), 0)} confirmed edges`} icon={<GitBranch size={16} />} />
            <div className="space-y-2 mb-4">
              {tasks.filter(t => (t.prerequisite_tasks || []).length > 0).map(t => (
                <div key={t.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <span className="font-semibold text-slate-900">{t.name}</span> depends on:{' '}
                  <span className="text-indigo-700 font-medium">
                    {t.prerequisite_tasks.map(pid => tasks.find(x => x.id === pid)?.name || pid).join(', ')}
                  </span>
                </div>
              ))}
            </div>
            <Link to="/dependencies">
              <Button variant="primary">Open Interactive Dependency Graph</Button>
            </Link>
          </Card>
        );
      case 'risk':
        return (
          <Card>
            <CardHeader title="Task Risk Summary" icon={<AlertTriangle size={16} />} />
            <div className="space-y-3">
              {tasks.map(task => {
                const prob = task.delay_probability ?? 0;
                const rColor = prob > 0.75 ? '#DC2626' : prob > 0.5 ? '#D97706' : prob > 0.25 ? '#0284C7' : '#059669';
                return (
                  <div key={task.id} className="flex items-center gap-4 p-3 bg-slate-50 border border-slate-100 rounded-xl">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{task.name}</p>
                      <p className="text-xs text-slate-500">{task.assigned_name || 'Unassigned'}</p>
                    </div>
                    <div className="w-32">
                      <ProgressBar value={prob * 100} color={prob > 0.5 ? 'danger' : 'secondary'} size="sm" />
                    </div>
                    <span className="text-sm font-bold w-12 text-right" style={{ color: rColor }}>{(prob * 100).toFixed(0)}%</span>
                  </div>
                );
              })}
            </div>
          </Card>
        );
      case 'ai':
        return (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button onClick={async () => {
                await predictionsApi.batchPredict(project.id);
                toast.success('Batch AI predictions refreshed!');
                await loadWorkspace();
              }} icon={<Brain size={15} />}>
                Run Fresh Batch Forecast
              </Button>
            </div>
            {tasks.map(task => {
              const prob = task.delay_probability ?? 0;
              const rColor = prob > 0.75 ? '#DC2626' : prob > 0.5 ? '#D97706' : '#0284C7';
              return (
                <Card key={task.id}>
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <p className="font-semibold text-slate-900 mb-1">{task.name}</p>
                      <p className="text-xs text-slate-500 mb-3">{task.assigned_name || 'Unassigned'} · Due {formatDate(task.deadline)}</p>
                      <div className="grid grid-cols-3 gap-3">
                        <div className="text-center p-2 bg-slate-50 border border-slate-100 rounded-xl">
                          <div className="text-lg font-bold" style={{ color: rColor }}>{(prob * 100).toFixed(0)}%</div>
                          <div className="text-[10px] text-slate-500 font-medium">Delay Probability</div>
                        </div>
                        <div className="text-center p-2 bg-slate-50 border border-slate-100 rounded-xl">
                          <div className="text-lg font-bold text-sky-600">{task.predicted_duration || task.estimated_duration || 5}d</div>
                          <div className="text-[10px] text-slate-500 font-medium">Predicted Duration</div>
                        </div>
                        <div className="text-center p-2 bg-slate-50 border border-slate-100 rounded-xl">
                          <div className="text-lg font-bold text-emerald-600">{task.completion_percentage}%</div>
                          <div className="text-[10px] text-slate-500 font-medium">Completion</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        );
      default: return null;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Link to="/projects" className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-900 transition-colors">
          <ArrowLeft size={15} /> Projects
        </Link>
        <span className="text-slate-400">/</span>
        <span className="text-sm text-slate-900 font-semibold">{project.name}</span>
      </div>

      <Card>
        <div className="flex flex-col md:flex-row md:items-start gap-6">
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <h1 className="text-xl font-bold text-slate-900">{project.name}</h1>
              <StatusBadge status={project.status} />
              <PriorityBadge priority={project.priority} />
            </div>
            <p className="text-sm text-slate-600 mb-4">{project.description || 'No project description.'}</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              {[
                { label: 'Manager', value: project.manager_name || 'Unassigned' },
                { label: 'Category', value: project.category || 'General' },
                { label: 'Start', value: formatDate(project.start_date) },
                { label: 'Deadline', value: formatDate(project.deadline) },
              ].map(s => (
                <div key={s.label}>
                  <div className="text-slate-500 mb-0.5">{s.label}</div>
                  <div className="font-semibold text-slate-900">{s.value}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="md:w-48 flex-shrink-0">
            <div className="text-sm font-medium text-slate-600 mb-2">Overall Progress</div>
            <ProgressBar value={project.completion_percentage} size="lg" showLabel color={project.risk_level === 'low' ? 'success' : 'secondary'} />
            <div className="mt-2 text-xs font-semibold" style={{ color: riskColor }}>
              {(project.predicted_delay_days || 0) > 0 ? `+${project.predicted_delay_days}d delay predicted` : 'On track'}
            </div>
          </div>
        </div>
      </Card>

      <div className="flex gap-1 bg-white border border-slate-200 rounded-xl p-1 overflow-x-auto shadow-xs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap ${
              activeTab === tab.key
                ? 'bg-indigo-600 text-white shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <tab.icon size={15} />
            {tab.label}
          </button>
        ))}
      </div>

      {renderContent()}

      <Modal isOpen={milestoneModal} onClose={() => setMilestoneModal(false)} title="Add Project Milestone" size="md"
        footer={<><Button variant="ghost" onClick={() => setMilestoneModal(false)}>Cancel</Button><Button onClick={handleCreateMilestone}>Save Milestone</Button></>}>
        <div className="space-y-4">
          <Input label="Milestone Title *" placeholder="E.g. Payment Beta Release" value={mForm.title} onChange={e => setMForm(f => ({ ...f, title: e.target.value }))} />
          <Input label="Due Date *" type="date" value={mForm.due_date} onChange={e => setMForm(f => ({ ...f, due_date: e.target.value }))} />
          <Input label="Description" placeholder="Acceptance criteria..." value={mForm.description} onChange={e => setMForm(f => ({ ...f, description: e.target.value }))} />
        </div>
      </Modal>
    </div>
  );
}
