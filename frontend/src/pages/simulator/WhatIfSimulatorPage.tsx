import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Beaker, Play, RefreshCw, AlertTriangle, ArrowDown, Plus, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { projectsApi, tasksApi, employeesApi, simulationApi, getApiErrorMessage } from '../../services/api';
import { formatDate } from '../../utils/design';
import type { Project, Task, Employee } from '../../types';

export function WhatIfSimulatorPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [projectId, setProjectId] = useState('');
  const [scenarioType, setScenarioType] = useState<'delay' | 'duration_change' | 'reassignment' | 'dependency_add' | 'monte_carlo'>('delay');
  const [taskId, setTaskId] = useState('');
  const [dependsOnId, setDependsOnId] = useState('');
  const [newAssigneeId, setNewAssigneeId] = useState('');
  const [deltaDays, setDeltaDays] = useState(5);
  const [resourcePct, setResourcePct] = useState(100);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<any | null>(null);
  const [scenarios, setScenarios] = useState<any[]>([]);

  useEffect(() => {
    Promise.all([projectsApi.list({ page_size: 100 }), employeesApi.list()])
      .then(([pRes, eRes]) => {
        const items: Project[] = pRes.data?.items || [];
        const emps: Employee[] = eRes.data || [];
        setProjects(items);
        setEmployees(emps);
        if (items[0]) setProjectId(items[0].id);
        if (emps[0]) setNewAssigneeId(emps[0].id);
      })
      .catch(err => toast.error(getApiErrorMessage(err, 'Failed to load simulator data')));
  }, []);

  useEffect(() => {
    if (!projectId) return;
    tasksApi.list({ project_id: projectId, page_size: 200 }).then(res => {
      const tList: Task[] = res.data || [];
      setTasks(tList);
      setTaskId(tList[0]?.id || '');
      setDependsOnId(tList[1]?.id || tList[0]?.id || '');
    }).catch(() => {});
  }, [projectId]);

  const handleRun = async () => {
    if (!projectId) return;
    if (scenarioType !== 'monte_carlo' && !taskId) {
      toast.error('Select a task first');
      return;
    }
    setRunning(true);
    try {
      let data: any;
      if (scenarioType === 'delay' && resourcePct === 100) {
        const res = await simulationApi.run({
          project_id: projectId,
          task_id: taskId,
          additional_delay_days: Math.max(1, deltaDays),
        });
        data = { ...res.data, scenario_type: 'delay' };
      } else {
        const res = await simulationApi.advanced({
          project_id: projectId,
          scenario_type: scenarioType,
          task_id: taskId || null,
          delta_days: deltaDays,
          new_assignee_id: newAssigneeId || null,
          depends_on_task_id: dependsOnId || null,
          resource_availability_pct: resourcePct,
        });
        data = res.data;
      }
      setResult(data);
      toast.success('CPM simulation completed (live project data untouched)');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Simulation failed'));
    } finally {
      setRunning(false);
    }
  };

  const handleSaveScenario = () => {
    if (!result || result.scenario_type === 'monte_carlo') return;
    const tName = tasks.find(t => t.id === taskId)?.name || scenarioType;
    setScenarios(prev => [
      ...prev,
      {
        id: Date.now().toString(),
        name: `Scenario ${prev.length + 1} (${scenarioType.replace('_', ' ')})`,
        taskName: tName,
        deltaDays,
        result,
      },
    ]);
  };

  const handleApplyApproved = async () => {
    if (!result || !result.can_apply || !taskId) return;
    try {
      await simulationApi.apply({
        project_id: projectId,
        task_id: taskId,
        scenario_type: scenarioType,
        delta_days: deltaDays,
        new_assignee_id: newAssigneeId,
      });
      toast.success('Approved scenario applied to live project & metrics updated!');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Only managers/admins can apply changes'));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">What-If Decision Simulator</h1>
        <p className="text-sm text-slate-500 mt-1">
          Non-destructive NetworkX CPM & Beta-PERT Monte Carlo scenario analysis — original project data is never modified without explicit approval
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader title="Scenario Parameters" icon={<Beaker size={16} />} />
          <div className="space-y-4">
            <Select
              label="Project"
              value={projectId}
              onChange={e => { setProjectId(e.target.value); setResult(null); }}
              options={projects.map(p => ({ value: p.id, label: p.name }))}
            />

            <Select
              label="Scenario Mode"
              value={scenarioType}
              onChange={e => { setScenarioType(e.target.value as any); setResult(null); }}
              options={[
                { value: 'delay', label: 'Task Delay Injection (+days)' },
                { value: 'duration_change', label: 'Duration / Fast-Track Change (+/- days)' },
                { value: 'reassignment', label: 'Employee Reassignment' },
                { value: 'dependency_add', label: 'Alternative Dependency Link' },
                { value: 'monte_carlo', label: 'Beta-PERT Monte Carlo (1,200 runs)' },
              ]}
            />

            {scenarioType !== 'monte_carlo' && (
              <Select
                label="Target Task"
                value={taskId}
                onChange={e => setTaskId(e.target.value)}
                options={tasks.map(t => ({ value: t.id, label: `${t.name} (${t.estimated_duration || 5}d)` }))}
              />
            )}

            {(scenarioType === 'delay' || scenarioType === 'duration_change') && (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  {scenarioType === 'delay' ? `Additional Delay (+${deltaDays}d)` : `Duration Adjustment (${deltaDays >= 0 ? `+${deltaDays}` : deltaDays}d)`}
                </label>
                <input
                  type="range"
                  min={scenarioType === 'delay' ? 1 : -10}
                  max={30}
                  value={deltaDays}
                  onChange={e => setDeltaDays(parseInt(e.target.value))}
                  className="w-full accent-indigo-600"
                />
              </div>
            )}

            {scenarioType === 'reassignment' && (
              <Select
                label="Reassign To"
                value={newAssigneeId}
                onChange={e => setNewAssigneeId(e.target.value)}
                options={employees.map(e => ({ value: e.id, label: `${e.name} (Perf ${e.performance_score}%, ${Math.round(e.workload_percentage)}%)` }))}
              />
            )}

            {scenarioType === 'dependency_add' && (
              <Select
                label="Depends On Prerequisite Task"
                value={dependsOnId}
                onChange={e => setDependsOnId(e.target.value)}
                options={tasks.filter(t => t.id !== taskId).map(t => ({ value: t.id, label: t.name }))}
              />
            )}

            {scenarioType !== 'monte_carlo' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Team Resource Availability ({resourcePct}%)
                </label>
                <input
                  type="range"
                  min={50}
                  max={130}
                  step={10}
                  value={resourcePct}
                  onChange={e => setResourcePct(parseInt(e.target.value))}
                  className="w-full accent-sky-600"
                />
              </div>
            )}

            <div className="pt-2 space-y-2">
              <Button className="w-full" icon={<Play size={16} />} onClick={handleRun} loading={running}>
                Run Simulation
              </Button>
              {result && result.scenario_type !== 'monte_carlo' && (
                <>
                  <Button className="w-full" variant="outline" icon={<Plus size={16} />} onClick={handleSaveScenario}>
                    Save to Comparison Table
                  </Button>
                  {result.can_apply && (
                    <Button className="w-full" variant="success" icon={<CheckCircle2 size={16} />} onClick={handleApplyApproved}>
                      Approve & Apply to Live Project
                    </Button>
                  )}
                </>
              )}
              {result && (
                <Button className="w-full" variant="ghost" icon={<RefreshCw size={16} />} onClick={() => setResult(null)}>
                  Clear
                </Button>
              )}
            </div>
          </div>
        </Card>

        <div className="lg:col-span-3 space-y-4">
          {result ? (
            result.scenario_type === 'monte_carlo' ? (
              <Card>
                <CardHeader title="Monte Carlo Probabilistic Forecast (1,200 Iterations)" subtitle={`Deterministic CPM baseline: ${result.original_days} days`} />
                <div className="grid grid-cols-3 md:grid-cols-5 gap-3 mb-5">
                  {Object.entries(result.percentiles || {}).filter(([k]) => ['P10', 'P50', 'P80', 'P90', 'P95'].includes(k)).map(([k, v]) => (
                    <div key={k} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                      <div className="text-xs font-bold text-indigo-600">{k}</div>
                      <div className="text-lg font-extrabold text-slate-900">{String(v)}d</div>
                    </div>
                  ))}
                </div>
                <p className="text-xs font-semibold text-slate-700 mb-2">Task Criticality Index (% of simulated runs on critical path)</p>
                <div className="space-y-2">
                  {Object.entries(result.criticality_index || {}).map(([name, pct]) => (
                    <div key={name} className="flex justify-between items-center p-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                      <span className="font-medium text-slate-800">{name}</span>
                      <span className="font-bold text-indigo-700">{String(pct)}%</span>
                    </div>
                  ))}
                </div>
              </Card>
            ) : (
              <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}>
                <Card>
                  <CardHeader title="CPM Simulation Results" icon={<AlertTriangle size={16} />} />

                  <div className="grid grid-cols-3 gap-4 mb-6">
                    <div className="text-center p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                      <div className="text-sm text-emerald-800 font-semibold mb-1">Original CPM</div>
                      <div className="text-sm font-bold text-slate-900">{formatDate(result.original_completion_date)}</div>
                    </div>
                    <div className="flex items-center justify-center">
                      <div className="text-center">
                        <ArrowDown size={20} className={result.total_project_delay > 0 ? 'text-rose-600 mx-auto' : 'text-emerald-600 mx-auto'} />
                        <div className={`text-xs font-bold mt-1 ${result.total_project_delay > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {result.total_project_delay > 0 ? `+${result.total_project_delay}d slip` : `${result.total_project_delay}d delta`}
                        </div>
                      </div>
                    </div>
                    <div className="text-center p-4 bg-rose-50 border border-rose-200 rounded-xl">
                      <div className="text-sm text-rose-800 font-semibold mb-1">Simulated CPM</div>
                      <div className="text-sm font-bold text-slate-900">{formatDate(result.simulated_completion_date)}</div>
                    </div>
                  </div>

                  {(result.critical_path_changes || []).length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl mb-4 space-y-1">
                      {result.critical_path_changes.map((msg: string, i: number) => (
                        <p key={i} className="text-xs text-amber-900 font-medium">• {msg}</p>
                      ))}
                    </div>
                  )}

                  <div>
                    <p className="text-xs font-semibold text-slate-700 mb-3">Impacted Tasks ({result.affected_tasks?.length || 0})</p>
                    <div className="space-y-2">
                      {(result.affected_tasks || []).map((t: any) => (
                        <div key={t.task_id} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs">
                          <div>
                            <div className="flex items-center gap-2 font-semibold text-slate-900">
                              {t.is_critical && <span className="text-amber-600 font-bold">⚡ CP</span>}
                              {t.task_name}
                            </div>
                            <span className="text-[11px] text-slate-500">
                              {formatDate(t.original_end_date)} → {formatDate(t.new_end_date)}
                            </span>
                          </div>
                          <span className={`text-sm font-bold ${t.delay_days > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                            {t.delay_days > 0 ? `+${t.delay_days}d` : `${t.delay_days}d`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </Card>
              </motion.div>
            )
          ) : (
            <Card>
              <div className="flex flex-col items-center justify-center py-16">
                <Beaker size={32} className="text-indigo-600 mb-4" />
                <h3 className="text-base font-semibold text-slate-900 mb-2">Ready to Simulate</h3>
                <p className="text-sm text-slate-500 text-center max-w-xs">
                  Choose a scenario mode on the left and run CPM or Monte Carlo simulation against your live project dependency graph.
                </p>
              </div>
            </Card>
          )}
        </div>
      </div>

      {scenarios.length > 0 && (
        <Card>
          <CardHeader title="Saved Scenario Comparison" subtitle={`${scenarios.length} scenarios`} icon={<Beaker size={16} />} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200">
                  {['Scenario', 'Target Task', 'Schedule Delta', 'Simulated Completion', 'Critical Path'].map(h => (
                    <th key={h} className="text-left text-xs text-slate-500 py-3 px-4 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {scenarios.map(s => (
                  <tr key={s.id} className="border-b border-slate-100">
                    <td className="py-3 px-4 font-semibold text-slate-900">{s.name}</td>
                    <td className="py-3 px-4 text-slate-600">{s.taskName}</td>
                    <td className="py-3 px-4 font-bold text-rose-600">{s.result.total_project_delay >= 0 ? `+${s.result.total_project_delay}d` : `${s.result.total_project_delay}d`}</td>
                    <td className="py-3 px-4 text-slate-700">{formatDate(s.result.simulated_completion_date)}</td>
                    <td className="py-3 px-4">
                      {s.result.critical_path_changed ? <Badge variant="danger">Changed</Badge> : <Badge variant="success">Unchanged</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
