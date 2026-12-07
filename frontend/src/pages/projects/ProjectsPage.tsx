import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Plus, Search, FolderKanban, Calendar, Trash2, Edit, Eye, Archive, ArchiveRestore } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button } from '../../components/ui/Button';
import { StatusBadge, PriorityBadge, RiskBadge } from '../../components/ui/Badge';
import { Input, Select, Textarea } from '../../components/ui/Input';
import { ProgressBar } from '../../components/ui/Progress';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { projectsApi, employeesApi, tasksApi, getApiErrorMessage } from '../../services/api';
import { formatDate } from '../../utils/design';
import type { Project, Employee } from '../../types';

const PROJECT_TEMPLATES: Record<string, { label: string; category: string; tasks: { name: string; duration: number; complexity: string; priority: string }[] }> = {
  blank: { label: 'Blank Project', category: 'Web Development', tasks: [] },
  web_launch: {
    label: 'Web App Launch Template (4 tasks)',
    category: 'Web Development',
    tasks: [
      { name: 'System Architecture & Schema', duration: 4, complexity: 'medium', priority: 'high' },
      { name: 'Core REST API Implementation', duration: 7, complexity: 'high', priority: 'high' },
      { name: 'Frontend UI Integration', duration: 6, complexity: 'medium', priority: 'medium' },
      { name: 'QA Testing & Production Release', duration: 3, complexity: 'low', priority: 'critical' },
    ],
  },
  data_pipeline: {
    label: 'Data Engineering Pipeline Template (3 tasks)',
    category: 'Data Engineering',
    tasks: [
      { name: 'Source Ingestion & ETL Design', duration: 5, complexity: 'high', priority: 'high' },
      { name: 'Warehouse Schema & Indexing', duration: 4, complexity: 'medium', priority: 'medium' },
      { name: 'Data Quality Validation Suite', duration: 3, complexity: 'medium', priority: 'high' },
    ],
  },
};

const defaultForm = {
  name: '', description: '', priority: 'medium', category: 'Web Development',
  start_date: '', deadline: '', manager_id: '', status: 'planning', template: 'blank',
};

export function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [editProject, setEditProject] = useState<Project | null>(null);
  const [deleteProject, setDeleteProject] = useState<Project | null>(null);
  const [form, setForm] = useState(defaultForm);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [projRes, empRes] = await Promise.all([
        projectsApi.list({ include_archived: showArchived, page_size: 100 }),
        employeesApi.list(),
      ]);
      setProjects(projRes.data?.items || []);
      setEmployees(empRes.data || []);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load projects'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [showArchived]);

  const filtered = projects.filter((p) => {
    const matchSearch = p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.category || '').toLowerCase().includes(search.toLowerCase());
    const matchStatus = filterStatus === 'all' || p.status === filterStatus;
    return matchSearch && matchStatus;
  });

  const handleCreate = async () => {
    if (!form.name.trim()) { toast.error('Project name is required'); return; }
    setSaving(true);
    try {
      const tpl = PROJECT_TEMPLATES[form.template] || PROJECT_TEMPLATES.blank;
      const res = await projectsApi.create({
        name: form.name,
        description: form.description,
        priority: form.priority,
        status: form.status,
        category: form.category || tpl.category,
        manager_id: form.manager_id || null,
        start_date: form.start_date || new Date().toISOString().split('T')[0],
        deadline: form.deadline || null,
      });
      const createdProj: Project = res.data;

      // Seed starter tasks if template selected (linked sequentially)
      let prevTaskId: string | null = null;
      for (const t of tpl.tasks) {
        const createdTask = await tasksApi.create({
          name: t.name,
          project_id: createdProj.id,
          estimated_duration: t.duration,
          complexity: t.complexity,
          priority: t.priority,
          status: 'not_started',
          assigned_to: form.manager_id || null,
          prerequisite_tasks: prevTaskId ? [prevTaskId] : [],
        });
        prevTaskId = createdTask.data.id;
      }

      toast.success(tpl.tasks.length ? `Project created with ${tpl.tasks.length} template tasks!` : 'Project created!');
      setCreateOpen(false);
      setForm(defaultForm);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to create project'));
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = async () => {
    if (!editProject) return;
    setSaving(true);
    try {
      await projectsApi.update(editProject.id, {
        name: form.name,
        description: form.description,
        priority: form.priority,
        status: form.status,
        category: form.category,
        manager_id: form.manager_id || null,
        start_date: form.start_date || null,
        deadline: form.deadline || null,
      });
      toast.success('Project updated!');
      setEditProject(null);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update project'));
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveToggle = async (p: Project) => {
    try {
      await projectsApi.update(p.id, { is_archived: !p.is_archived });
      toast.success(p.is_archived ? 'Project restored from archive' : 'Project archived');
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update archive status'));
    }
  };

  const handleDelete = async () => {
    if (!deleteProject) return;
    setDeleting(true);
    try {
      await projectsApi.delete(deleteProject.id);
      toast.success('Project deleted.');
      setDeleteProject(null);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to delete project'));
    } finally {
      setDeleting(false);
    }
  };

  const openEdit = (p: Project) => {
    setEditProject(p);
    setForm({
      name: p.name,
      description: p.description || '',
      priority: p.priority,
      category: p.category || '',
      start_date: p.start_date ? String(p.start_date).split('T')[0] : '',
      deadline: p.deadline ? String(p.deadline).split('T')[0] : '',
      manager_id: p.manager_id || '',
      status: p.status,
      template: 'blank',
    });
  };

  const renderForm = (isCreate: boolean) => (
    <div className="space-y-4">
      {isCreate && (
        <Select
          label="Project Template"
          value={form.template}
          onChange={e => {
            const key = e.target.value;
            const tpl = PROJECT_TEMPLATES[key];
            setForm(f => ({ ...f, template: key, category: tpl?.category || f.category }));
          }}
          options={Object.entries(PROJECT_TEMPLATES).map(([k, v]) => ({ value: k, label: v.label }))}
        />
      )}
      <Input label="Project Name *" placeholder="E.g. Mobile App Redesign" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
      <Textarea label="Description" placeholder="Project overview and goals..." rows={3} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
      <div className="grid grid-cols-2 gap-4">
        <Select label="Priority" value={form.priority} onChange={e => setForm(f => ({ ...f, priority: e.target.value }))}
          options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'critical', label: 'Critical' }]} />
        <Select label="Status" value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}
          options={[{ value: 'planning', label: 'Planning' }, { value: 'active', label: 'Active' }, { value: 'on_hold', label: 'On Hold' }, { value: 'completed', label: 'Completed' }]} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Input label="Start Date" type="date" value={form.start_date} onChange={e => setForm(f => ({ ...f, start_date: e.target.value }))} />
        <Input label="Deadline" type="date" value={form.deadline} onChange={e => setForm(f => ({ ...f, deadline: e.target.value }))} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Input label="Category" placeholder="E.g. Web Development" value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} />
        <Select
          label="Project Manager"
          value={form.manager_id}
          onChange={e => setForm(f => ({ ...f, manager_id: e.target.value }))}
          options={[
            { value: '', label: 'Unassigned' },
            ...employees.map(emp => ({ value: emp.id, label: `${emp.name} (${emp.role || emp.department})` })),
          ]}
        />
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Projects</h1>
          <p className="text-sm text-slate-500 mt-1">{filtered.length} projects · {projects.filter(p => p.status === 'active').length} active</p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button
            variant={showArchived ? 'secondary' : 'outline'}
            size="sm"
            icon={<Archive size={14} />}
            onClick={() => setShowArchived(s => !s)}
          >
            {showArchived ? 'Showing Archived' : 'Show Archived'}
          </Button>
          <Button icon={<Plus size={16} />} onClick={() => { setForm(defaultForm); setCreateOpen(true); }}>
            New Project
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1">
          <Input placeholder="Search projects..." icon={<Search size={15} />} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Select
          value={filterStatus}
          onChange={e => setFilterStatus(e.target.value)}
          options={[
            { value: 'all', label: 'All Statuses' },
            { value: 'planning', label: 'Planning' },
            { value: 'active', label: 'Active' },
            { value: 'on_hold', label: 'On Hold' },
            { value: 'completed', label: 'Completed' },
          ]}
          className="sm:w-44"
        />
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-20 text-center text-sm text-slate-500">Loading projects from database...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filtered.map((p, i) => {
            const riskColor = { low: '#10B981', moderate: '#F59E0B', high: '#F97316', critical: '#EF4444' }[p.risk_level || 'low'];
            return (
              <motion.div
                key={p.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className={`bg-white border border-slate-200 rounded-2xl p-5 hover:border-indigo-300 hover:-translate-y-0.5 hover:shadow-lg transition-all duration-200 group ${p.is_archived ? 'opacity-70' : ''}`}
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center flex-shrink-0">
                      <FolderKanban size={18} className="text-indigo-600" />
                    </div>
                    <div className="min-w-0">
                      <Link to={`/projects/${p.id}`} className="block text-sm font-semibold text-slate-900 hover:text-indigo-600 transition-colors leading-tight truncate">
                        {p.name}
                      </Link>
                      <span className="text-xs text-slate-500">{p.category || 'General'}{p.manager_name ? ` · ${p.manager_name}` : ''}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <Link to={`/projects/${p.id}`} title="Open workspace">
                      <button className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors">
                        <Eye size={14} />
                      </button>
                    </Link>
                    <button onClick={() => openEdit(p)} title="Edit" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 transition-colors">
                      <Edit size={14} />
                    </button>
                    <button onClick={() => handleArchiveToggle(p)} title={p.is_archived ? 'Restore' : 'Archive'} className="p-1.5 rounded-lg hover:bg-amber-50 text-slate-500 hover:text-amber-600 transition-colors">
                      {p.is_archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                    </button>
                    <button onClick={() => setDeleteProject(p)} title="Delete" className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition-colors">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 mb-4">
                  <StatusBadge status={p.status} />
                  <PriorityBadge priority={p.priority} />
                  {p.risk_level && <RiskBadge level={p.risk_level} />}
                </div>

                <p className="text-xs text-slate-600 mb-4 line-clamp-2 leading-relaxed">{p.description || 'No description provided.'}</p>

                <ProgressBar
                  value={p.completion_percentage}
                  color={p.risk_level === 'low' ? 'success' : p.risk_level === 'moderate' ? 'secondary' : 'danger'}
                  size="md"
                  label="Progress"
                  showLabel
                  className="mb-4"
                />

                <div className="grid grid-cols-3 gap-3 mb-4">
                  {[
                    { label: 'Total', value: p.total_tasks },
                    { label: 'Done', value: p.completed_tasks, color: '#10B981' },
                    { label: 'Delayed', value: p.delayed_tasks, color: p.delayed_tasks > 0 ? '#F59E0B' : undefined },
                  ].map(s => (
                    <div key={s.label} className="text-center p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <div className="text-sm font-bold" style={{ color: s.color || '#0F172A' }}>{s.value}</div>
                      <div className="text-[10px] text-slate-500">{s.label}</div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1 text-slate-500">
                    <Calendar size={12} />
                    <span>{formatDate(p.deadline)}</span>
                  </div>
                  {(p.predicted_delay_days || 0) > 0 && (
                    <span className="font-semibold" style={{ color: riskColor }}>
                      +{p.predicted_delay_days}d predicted
                    </span>
                  )}
                </div>
              </motion.div>
            );
          })}

          {filtered.length === 0 && (
            <div className="col-span-full flex flex-col items-center justify-center py-20 text-center">
              <FolderKanban size={40} className="text-slate-400 mb-4" />
              <p className="text-slate-700 font-medium mb-2">No projects found</p>
              <p className="text-sm text-slate-500 mb-6">Try adjusting filters or create a new project</p>
              <Button icon={<Plus size={16} />} onClick={() => { setForm(defaultForm); setCreateOpen(true); }}>New Project</Button>
            </div>
          )}
        </div>
      )}

      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create New Project"
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button onClick={handleCreate} loading={saving}>Create Project</Button>
          </>
        }
      >
        {renderForm(true)}
      </Modal>

      <Modal
        isOpen={!!editProject}
        onClose={() => setEditProject(null)}
        title="Edit Project"
        size="lg"
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditProject(null)}>Cancel</Button>
            <Button onClick={handleEdit} loading={saving}>Save Changes</Button>
          </>
        }
      >
        {renderForm(false)}
      </Modal>

      <ConfirmDialog
        isOpen={!!deleteProject}
        onClose={() => setDeleteProject(null)}
        onConfirm={handleDelete}
        title="Delete Project"
        message={`Are you sure you want to delete "${deleteProject?.name}"? This action cannot be undone and will delete all associated tasks.`}
        confirmLabel="Delete Project"
        loading={deleting}
      />
    </div>
  );
}
