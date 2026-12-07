import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Plus, Search, CheckSquare, Edit, Trash2, History, Tag, ListChecks, Check, GripVertical } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button } from '../../components/ui/Button';
import { StatusBadge, PriorityBadge } from '../../components/ui/Badge';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { ProgressBar } from '../../components/ui/Progress';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { tasksApi, projectsApi, employeesApi, predictionsApi, getApiErrorMessage } from '../../services/api';
import { formatDate } from '../../utils/design';
import type { Task, Project, Employee, SubtaskItem, TaskHistoryItem } from '../../types';

const KANBAN_COLUMNS: { key: Task['status']; label: string; color: string }[] = [
  { key: 'not_started', label: 'To Do', color: '#64748B' },
  { key: 'in_progress', label: 'In Progress', color: '#0284C7' },
  { key: 'in_review', label: 'In Review', color: '#4F46E5' },
  { key: 'blocked', label: 'Blocked', color: '#DC2626' },
  { key: 'completed', label: 'Completed', color: '#059669' },
];

const emptyForm = {
  name: '',
  description: '',
  project_id: '',
  assigned_to: '',
  priority: 'medium',
  status: 'not_started',
  complexity: 'medium',
  estimated_duration: 5,
  start_date: '',
  deadline: '',
  completion_percentage: 0,
  labelsText: '',
  subtasks: [] as SubtaskItem[],
};

type ViewMode = 'list' | 'kanban';

export function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterPriority, setFilterPriority] = useState('all');
  const [filterProject, setFilterProject] = useState('all');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTask, setEditTask] = useState<Task | null>(null);
  const [deleteTask, setDeleteTask] = useState<Task | null>(null);
  const [historyTask, setHistoryTask] = useState<Task | null>(null);
  const [historyItems, setHistoryItems] = useState<TaskHistoryItem[]>([]);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [tasksRes, projRes, empRes] = await Promise.all([
        tasksApi.list({ page_size: 200 }),
        projectsApi.list({ page_size: 100 }),
        employeesApi.list(),
      ]);
      const projItems: Project[] = projRes.data?.items || [];
      setTasks(tasksRes.data || []);
      setProjects(projItems);
      setEmployees(empRes.data || []);
      setForm(f => ({ ...f, project_id: f.project_id || projItems[0]?.id || '' }));
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load tasks'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filtered = tasks.filter(t => {
    const matchSearch =
      t.name.toLowerCase().includes(search.toLowerCase()) ||
      (t.project_name || '').toLowerCase().includes(search.toLowerCase()) ||
      (t.labels || []).some(l => l.toLowerCase().includes(search.toLowerCase()));
    const matchStatus = filterStatus === 'all' || t.status === filterStatus;
    const matchPriority = filterPriority === 'all' || t.priority === filterPriority;
    const matchProject = filterProject === 'all' || t.project_id === filterProject;
    return matchSearch && matchStatus && matchPriority && matchProject;
  });

  const parseLabels = (txt: string) =>
    txt.split(',').map(s => s.trim()).filter(Boolean);

  const handleCreate = async () => {
    if (!form.name.trim()) { toast.error('Task name is required'); return; }
    if (!form.project_id) { toast.error('Please select a project'); return; }
    setSaving(true);
    try {
      const res = await tasksApi.create({
        name: form.name,
        description: form.description,
        project_id: form.project_id,
        assigned_to: form.assigned_to || null,
        priority: form.priority,
        status: form.status,
        complexity: form.complexity,
        estimated_duration: form.estimated_duration,
        start_date: form.start_date || new Date().toISOString().split('T')[0],
        deadline: form.deadline || null,
        completion_percentage: form.completion_percentage,
        labels: parseLabels(form.labelsText),
        subtasks: form.subtasks,
      });
      // Immediately evaluate delay risk for newly created task
      try { await predictionsApi.taskDelay(res.data.id); } catch { }
      toast.success('Task saved to database!');
      setCreateOpen(false);
      setForm({ ...emptyForm, project_id: projects[0]?.id || '' });
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to create task'));
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = async () => {
    if (!editTask) return;
    setSaving(true);
    try {
      await tasksApi.update(editTask.id, {
        name: form.name,
        description: form.description,
        assigned_to: form.assigned_to || null,
        priority: form.priority,
        status: form.status,
        complexity: form.complexity,
        estimated_duration: form.estimated_duration,
        start_date: form.start_date || null,
        deadline: form.deadline || null,
        completion_percentage: form.completion_percentage,
        labels: parseLabels(form.labelsText),
        subtasks: form.subtasks,
      });
      toast.success('Task updated & project metrics synced!');
      setEditTask(null);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update task'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTask) return;
    try {
      await tasksApi.delete(deleteTask.id);
      toast.success('Task deleted.');
      setDeleteTask(null);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to delete task'));
    }
  };

  const handleStatusTransition = async (taskId: string, newStatus: Task['status']) => {
    const prevTasks = tasks;
    setTasks(cur =>
      cur.map(t =>
        t.id === taskId
          ? { ...t, status: newStatus, completion_percentage: newStatus === 'completed' ? 100 : t.completion_percentage }
          : t
      )
    );
    try {
      await tasksApi.update(taskId, {
        status: newStatus,
        ...(newStatus === 'completed' ? { completion_percentage: 100 } : {}),
      });
      toast.success(`Moved to ${KANBAN_COLUMNS.find(c => c.key === newStatus)?.label || newStatus}`);
      await loadData();
    } catch (err) {
      setTasks(prevTasks);
      toast.error(getApiErrorMessage(err, 'Failed to persist status change'));
    }
  };

  const openHistory = async (t: Task) => {
    setHistoryTask(t);
    try {
      const res = await tasksApi.history(t.id);
      setHistoryItems(res.data || []);
    } catch {
      setHistoryItems([]);
    }
  };

  const openEdit = (t: Task) => {
    setEditTask(t);
    setForm({
      name: t.name,
      description: t.description || '',
      project_id: t.project_id,
      assigned_to: t.assigned_to || '',
      priority: t.priority,
      status: t.status,
      complexity: t.complexity,
      estimated_duration: t.estimated_duration || 5,
      start_date: t.start_date ? String(t.start_date).split('T')[0] : '',
      deadline: t.deadline ? String(t.deadline).split('T')[0] : '',
      completion_percentage: t.completion_percentage || 0,
      labelsText: (t.labels || []).join(', '),
      subtasks: t.subtasks || [],
    });
  };

  const addSubtaskToForm = () => {
    if (!newSubtaskTitle.trim()) return;
    setForm(f => ({
      ...f,
      subtasks: [...f.subtasks, { id: Date.now().toString(), title: newSubtaskTitle.trim(), done: false }],
    }));
    setNewSubtaskTitle('');
  };

  const renderTaskForm = (isCreate: boolean) => (
    <div className="space-y-4">
      <Input label="Task Name *" placeholder="E.g. Implement OAuth2 Authentication" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
      <Textarea label="Description" rows={2} placeholder="Task details and acceptance criteria..." value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
      <div className="grid grid-cols-2 gap-4">
        {isCreate && (
          <Select
            label="Project *"
            value={form.project_id}
            onChange={e => setForm(f => ({ ...f, project_id: e.target.value }))}
            options={projects.map(p => ({ value: p.id, label: p.name }))}
          />
        )}
        <Select
          label="Assignee"
          value={form.assigned_to}
          onChange={e => setForm(f => ({ ...f, assigned_to: e.target.value }))}
          options={[
            { value: '', label: 'Unassigned' },
            ...employees.map(emp => ({ value: emp.id, label: `${emp.name} (${Math.round(emp.workload_percentage)}%)` })),
          ]}
        />
        <Select label="Priority" value={form.priority} onChange={e => setForm(f => ({ ...f, priority: e.target.value }))}
          options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'critical', label: 'Critical' }]} />
        <Select label="Status" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}
          options={[
            { value: 'not_started', label: 'To Do' },
            { value: 'in_progress', label: 'In Progress' },
            { value: 'in_review', label: 'In Review' },
            { value: 'blocked', label: 'Blocked' },
            { value: 'delayed', label: 'Delayed' },
            { value: 'completed', label: 'Completed' },
          ]} />
        <Select label="Complexity" value={form.complexity} onChange={e => setForm(f => ({ ...f, complexity: e.target.value }))}
          options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }]} />
        <Input label="Estimated Duration (days)" type="number" min="1" value={form.estimated_duration} onChange={e => setForm(f => ({ ...f, estimated_duration: parseInt(e.target.value) || 1 }))} />
        <Input label="Start Date" type="date" value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
        <Input label="Deadline" type="date" value={form.deadline} onChange={e => setForm(f => ({ ...f, deadline: e.target.value }))} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Input label="Completion (%)" type="number" min="0" max="100" value={form.completion_percentage} onChange={e => setForm(f => ({ ...f, completion_percentage: parseInt(e.target.value) || 0 }))} />
        <Input label="Labels (comma-separated)" placeholder="backend, security, api" value={form.labelsText} onChange={e => setForm(f => ({ ...f, labelsText: e.target.value }))} />
      </div>

      {/* Subtasks builder */}
      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
        <label className="block text-xs font-semibold text-slate-700">Subtasks Checklist ({form.subtasks.length})</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={newSubtaskTitle}
            onChange={e => setNewSubtaskTitle(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), addSubtaskToForm())}
            placeholder="Add subtask..."
            className="flex-1 bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs text-slate-900"
          />
          <Button type="button" size="sm" variant="outline" onClick={addSubtaskToForm}>Add</Button>
        </div>
        {form.subtasks.map(st => (
          <div key={st.id} className="flex items-center justify-between bg-white px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={st.done}
                onChange={() => setForm(f => ({
                  ...f,
                  subtasks: f.subtasks.map(s => s.id === st.id ? { ...s, done: !s.done } : s),
                }))}
              />
              <span className={st.done ? 'line-through text-slate-400' : 'text-slate-700'}>{st.title}</span>
            </label>
            <button
              type="button"
              onClick={() => setForm(f => ({ ...f, subtasks: f.subtasks.filter(s => s.id !== st.id) }))}
              className="text-slate-400 hover:text-rose-600"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );

  const renderListView = () => (
    <div className="space-y-2.5">
      {filtered.map((t, i) => {
        const rColor = t.delay_probability && t.delay_probability > 0.75 ? '#EF4444' : t.delay_probability && t.delay_probability > 0.5 ? '#F59E0B' : t.delay_probability && t.delay_probability > 0.25 ? '#0284C7' : '#10B981';
        const doneSubs = (t.subtasks || []).filter(s => s.done).length;
        return (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.03 }}
            className="bg-white border border-slate-200 rounded-xl p-4 hover:border-indigo-300 shadow-xs hover:shadow-sm transition-all group"
          >
            <div className="flex items-start gap-4">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <span className="text-sm font-semibold text-slate-900">{t.name}</span>
                  <StatusBadge status={t.status} />
                  <PriorityBadge priority={t.priority} />
                  {(t.labels || []).map(lbl => (
                    <span key={lbl} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-medium">
                      <Tag size={9} /> {lbl}
                    </span>
                  ))}
                </div>
                {t.description && <p className="text-xs text-slate-600 mb-2 line-clamp-1">{t.description}</p>}
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 font-medium">
                  <span>{t.project_name || 'Project'}</span>
                  <span>{t.assigned_name || 'Unassigned'}</span>
                  <span>Due {formatDate(t.deadline)}</span>
                  <span>{t.estimated_duration || 5}d est</span>
                  {(t.subtasks || []).length > 0 && (
                    <span className="inline-flex items-center gap-1 text-indigo-600">
                      <ListChecks size={12} /> {doneSubs}/{t.subtasks!.length} subtasks
                    </span>
                  )}
                </div>
              </div>
              <div className="flex-shrink-0 flex flex-col items-end gap-2">
                {t.delay_probability !== undefined && t.delay_probability !== null && (
                  <span className="text-xs font-bold" style={{ color: rColor }}>
                    {(t.delay_probability * 100).toFixed(0)}% risk
                  </span>
                )}
                <div className="w-24">
                  <ProgressBar value={t.completion_percentage} size="sm" color={t.delay_probability && t.delay_probability > 0.5 ? 'danger' : 'primary'} />
                  <span className="text-[10px] text-slate-500 font-medium mt-0.5 block text-right">{t.completion_percentage}%</span>
                </div>
                <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <button onClick={() => openHistory(t)} title="History" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600 transition-colors">
                    <History size={13} />
                  </button>
                  <button onClick={() => openEdit(t)} title="Edit" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors">
                    <Edit size={13} />
                  </button>
                  <button onClick={() => setDeleteTask(t)} title="Delete" className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition-colors">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        );
      })}
    </div>
  );

  const renderKanban = () => (
    <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
      {KANBAN_COLUMNS.map(col => {
        const statusTasks = filtered.filter(t => t.status === col.key || (col.key === 'blocked' && t.status === 'delayed'));
        return (
          <div
            key={col.key}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              if (draggedTaskId) {
                handleStatusTransition(draggedTaskId, col.key);
                setDraggedTaskId(null);
              }
            }}
            className="bg-slate-50/90 rounded-xl border border-slate-200 p-3.5 min-h-[340px] flex flex-col"
          >
            <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-200/80">
              <span className="text-xs font-bold uppercase tracking-wider" style={{ color: col.color }}>{col.label}</span>
              <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-xs font-bold text-slate-600">{statusTasks.length}</span>
            </div>
            <div className="space-y-2.5 flex-1">
              {statusTasks.map(t => (
                <div
                  key={t.id}
                  draggable
                  onDragStart={() => setDraggedTaskId(t.id)}
                  onDragEnd={() => setDraggedTaskId(null)}
                  className="bg-white rounded-xl p-3 border border-slate-200 hover:border-indigo-300 shadow-xs hover:shadow-sm cursor-grab active:cursor-grabbing group"
                >
                  <div className="flex items-start justify-between gap-1.5 mb-1.5">
                    <p className="text-xs font-semibold text-slate-900 leading-snug">{t.name}</p>
                    <GripVertical size={13} className="text-slate-300 flex-shrink-0" />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-2">
                    <PriorityBadge priority={t.priority} />
                    {t.delay_probability !== undefined && t.delay_probability !== null && (
                      <span className="text-[10px] font-bold text-rose-600 bg-rose-50 px-1.5 py-0.5 rounded-md">
                        {Math.round(t.delay_probability * 100)}% risk
                      </span>
                    )}
                  </div>
                  <ProgressBar value={t.completion_percentage} size="sm" color={t.status === 'completed' ? 'success' : 'primary'} />
                  <div className="mt-2 flex justify-between items-center text-[10px] text-slate-500">
                    <span className="truncate">{t.assigned_name || 'Unassigned'}</span>
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100">
                      <button onClick={() => openEdit(t)} className="p-1 rounded text-slate-500 hover:text-slate-900"><Edit size={11} /></button>
                      <button onClick={() => setDeleteTask(t)} className="p-1 rounded text-slate-500 hover:text-rose-600"><Trash2 size={11} /></button>
                    </div>
                  </div>
                </div>
              ))}
              {statusTasks.length === 0 && (
                <div className="h-24 flex items-center justify-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-xl">
                  Drop task here
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tasks & Kanban Workflow</h1>
          <p className="text-sm text-slate-500 mt-1">{filtered.length} tasks · {tasks.filter(t => t.status === 'in_progress').length} in progress · Drag cards in Kanban to persist status</p>
        </div>
        <div className="flex gap-2">
          <div className="flex bg-slate-100 border border-slate-200 rounded-lg p-0.5">
            {(['list', 'kanban'] as ViewMode[]).map(m => (
              <button key={m} onClick={() => setViewMode(m)} className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-all ${viewMode === m ? 'bg-white text-indigo-700 shadow-xs font-semibold' : 'text-slate-600 hover:text-slate-900'}`}>{m}</button>
            ))}
          </div>
          <Button icon={<Plus size={16} />} onClick={() => { setForm({ ...emptyForm, project_id: projects[0]?.id || '' }); setCreateOpen(true); }}>
            New Task
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1">
          <Input placeholder="Search tasks, projects, or labels..." icon={<Search size={15} />} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Select value={filterProject} onChange={e => setFilterProject(e.target.value)} className="sm:w-48"
          options={[{ value: 'all', label: 'All Projects' }, ...projects.map(p => ({ value: p.id, label: p.name }))]} />
        <Select value={filterStatus} onChange={e => setFilterStatus(e.target.value)} className="sm:w-40"
          options={[
            { value: 'all', label: 'All Statuses' },
            { value: 'not_started', label: 'To Do' },
            { value: 'in_progress', label: 'In Progress' },
            { value: 'in_review', label: 'In Review' },
            { value: 'blocked', label: 'Blocked' },
            { value: 'completed', label: 'Completed' },
          ]} />
        <Select value={filterPriority} onChange={e => setFilterPriority(e.target.value)} className="sm:w-36"
          options={[{ value: 'all', label: 'All Priorities' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'critical', label: 'Critical' }]} />
      </div>

      {loading ? (
        <div className="py-20 text-center text-sm text-slate-500">Loading tasks from database...</div>
      ) : (
        viewMode === 'list' ? renderListView() : renderKanban()
      )}

      {!loading && filtered.length === 0 && (
        <div className="flex flex-col items-center py-16">
          <CheckSquare size={40} className="text-slate-400 mb-4" />
          <p className="text-slate-600 font-medium">No tasks match your filters</p>
          <Button className="mt-4" icon={<Plus size={16} />} onClick={() => setCreateOpen(true)}>Create Task</Button>
        </div>
      )}

      <Modal isOpen={createOpen} onClose={() => setCreateOpen(false)} title="Create New Task" size="lg"
        footer={<><Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button><Button onClick={handleCreate} loading={saving}>Create Task</Button></>}>
        {renderTaskForm(true)}
      </Modal>

      <Modal isOpen={!!editTask} onClose={() => setEditTask(null)} title="Edit Task" size="lg"
        footer={<><Button variant="ghost" onClick={() => setEditTask(null)}>Cancel</Button><Button onClick={handleEdit} loading={saving}>Save Changes</Button></>}>
        {renderTaskForm(false)}
      </Modal>

      <Modal isOpen={!!historyTask} onClose={() => setHistoryTask(null)} title={`Audit History: ${historyTask?.name || ''}`} size="md">
        <div className="space-y-3 max-h-80 overflow-y-auto">
          {historyItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">No changes recorded yet for this task.</p>
          ) : (
            historyItems.map(h => (
              <div key={h.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                <div className="flex justify-between font-semibold text-slate-900 mb-1">
                  <span className="capitalize">{h.field_changed.replace(/_/g, ' ')}</span>
                  <span className="text-slate-400 font-normal">{formatDate(h.changed_at)}</span>
                </div>
                <p className="text-slate-600">
                  <span className="line-through text-rose-600 mr-2">{h.old_value}</span>
                  → <span className="text-emerald-700 font-semibold ml-1">{h.new_value}</span>
                </p>
              </div>
            ))
          )}
        </div>
      </Modal>

      <ConfirmDialog isOpen={!!deleteTask} onClose={() => setDeleteTask(null)} onConfirm={handleDelete}
        title="Delete Task" message={`Delete "${deleteTask?.name}"? This action cannot be undone.`} confirmLabel="Delete Task" />
    </div>
  );
}
