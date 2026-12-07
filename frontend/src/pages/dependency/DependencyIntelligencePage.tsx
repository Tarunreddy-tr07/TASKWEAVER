import React, { useState, useEffect, useCallback } from 'react';
import ReactFlow, {
  Node, Edge, Background, Controls, MiniMap,
  useNodesState, useEdgesState,
  MarkerType, NodeProps, Handle, Position, Connection,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { GitBranch, Zap, Play, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Input';
import { projectsApi, tasksApi, predictionsApi, propagationApi, getApiErrorMessage } from '../../services/api';
import type { Project, Task, TaskDependency } from '../../types';

const statusNodeColor: Record<string, string> = {
  completed: '#059669',
  in_progress: '#0284C7',
  in_review: '#4F46E5',
  not_started: '#64748B',
  blocked: '#DC2626',
  delayed: '#D97706',
};

const riskNodeColor: Record<string, string> = {
  low: '#059669',
  moderate: '#D97706',
  high: '#EA580C',
  critical: '#DC2626',
};

function TaskNode({ data }: NodeProps) {
  const isAffected = Boolean(data.propagated_delay && data.propagated_delay > 0);
  const borderColor = isAffected
    ? '#E11D48'
    : (data.risk_level ? riskNodeColor[data.risk_level] : statusNodeColor[data.status] || '#64748B');
  const isCritical = data.on_critical_path;

  return (
    <div
      className={`rounded-xl border-2 bg-white shadow-md px-4 py-3 min-w-[180px] max-w-[220px] ${isAffected ? 'ring-2 ring-rose-400/60' : ''}`}
      style={{
        borderColor,
        boxShadow: isCritical ? `0 0 14px ${borderColor}35` : undefined,
      }}
    >
      <Handle type="target" position={Position.Top} style={{ background: borderColor, border: 'none' }} />

      <div className="flex items-center justify-between gap-1 mb-1">
        {isCritical && (
          <span className="text-[9px] font-bold uppercase tracking-wider text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
            ⚡ Critical Path
          </span>
        )}
        {isAffected && (
          <span className="text-[9px] font-bold uppercase tracking-wider text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
            +{data.propagated_delay}d Impact
          </span>
        )}
      </div>

      <div className="text-xs font-semibold text-slate-900 leading-tight mb-2">{data.label}</div>

      <div className="flex items-center justify-between mb-1.5">
        <div className="text-[9px] px-1.5 py-0.5 rounded-full font-medium capitalize" style={{ background: borderColor + '18', color: borderColor }}>
          {data.status?.replace('_', ' ')}
        </div>
        {data.delay_probability !== undefined && data.delay_probability !== null && (
          <div className="text-[9px] font-bold" style={{ color: borderColor }}>
            {(data.delay_probability * 100).toFixed(0)}% risk
          </div>
        )}
      </div>

      <div className="w-full h-1 bg-slate-100 rounded-full overflow-hidden">
        <div className="h-full rounded-full transition-all" style={{ width: `${data.completion || 0}%`, background: borderColor }} />
      </div>
      <div className="text-[9px] text-slate-500 font-medium mt-1">
        {data.assignee || 'Unassigned'} · {data.completion}%
      </div>

      <Handle type="source" position={Position.Bottom} style={{ background: borderColor, border: 'none' }} />
    </div>
  );
}

const nodeTypes = { taskNode: TaskNode };

export function DependencyIntelligencePage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [suggestions, setSuggestions] = useState<(TaskDependency & { task_name?: string; depends_on_task_name?: string; reason?: string })[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNode, setSelectedNode] = useState<Node | null>(null);
  const [propDelayDays, setPropDelayDays] = useState(5);
  const [propResult, setPropResult] = useState<any>(null);
  const [criticalIds, setCriticalIds] = useState<string[]>([]);

  const buildGraph = useCallback((taskList: Task[], cpIds: string[], propMap: Record<string, number> = {}) => {
    const cpSet = new Set(cpIds);
    // Compute topological level for clean layered DAG positioning
    const levels: Record<string, number> = {};
    const taskMap = new Map(taskList.map(t => [t.id, t]));
    const getLevel = (tid: string, seen = new Set<string>()): number => {
      if (levels[tid] !== undefined) return levels[tid];
      if (seen.has(tid)) return 0;
      seen.add(tid);
      const t = taskMap.get(tid);
      const prereqs = t?.prerequisite_tasks || [];
      const lvl = prereqs.length ? 1 + Math.max(...prereqs.map(p => getLevel(p, new Set(seen)))) : 0;
      levels[tid] = lvl;
      return lvl;
    };
    taskList.forEach(t => getLevel(t.id));

    const byLevel: Record<number, Task[]> = {};
    taskList.forEach(t => {
      const lvl = levels[t.id] || 0;
      (byLevel[lvl] ||= []).push(t);
    });

    const newNodes: Node[] = [];
    Object.entries(byLevel).forEach(([lvlStr, group]) => {
      const lvl = Number(lvlStr);
      group.forEach((t, idx) => {
        newNodes.push({
          id: t.id,
          type: 'taskNode',
          position: { x: 80 + idx * 260, y: 40 + lvl * 170 },
          data: {
            label: t.name,
            status: t.status,
            completion: t.completion_percentage || 0,
            assignee: t.assigned_name,
            delay_probability: t.delay_probability,
            risk_level: t.risk_level,
            on_critical_path: cpSet.has(t.id),
            propagated_delay: propMap[t.id] || 0,
          },
        });
      });
    });

    const newEdges: Edge[] = [];
    taskList.forEach(t => {
      (t.prerequisite_tasks || []).forEach(prereqId => {
        if (!taskMap.has(prereqId)) return;
        const isCritEdge = cpSet.has(t.id) && cpSet.has(prereqId);
        const isPropEdge = (propMap[t.id] || 0) > 0 && (propMap[prereqId] || 0) > 0;
        newEdges.push({
          id: `e-${prereqId}-${t.id}`,
          source: prereqId,
          target: t.id,
          animated: isPropEdge,
          markerEnd: { type: MarkerType.ArrowClosed, color: isPropEdge ? '#E11D48' : isCritEdge ? '#F59E0B' : '#94A3B8' },
          style: isPropEdge
            ? { stroke: '#E11D48', strokeWidth: 2.5 }
            : isCritEdge
              ? { stroke: '#F59E0B', strokeWidth: 2.5, strokeDasharray: '6 3' }
              : { stroke: '#CBD5E1', strokeWidth: 1.5 },
          label: isPropEdge ? 'Cascade' : isCritEdge ? 'Critical' : undefined,
          labelStyle: { fill: isPropEdge ? '#BE123C' : '#D97706', fontSize: 10, fontWeight: 'bold' },
        });
      });
    });

    setNodes(newNodes);
    setEdges(newEdges);
  }, [setNodes, setEdges]);

  const loadProjectGraph = useCallback(async (projectId: string) => {
    if (!projectId) return;
    try {
      const [tRes, fcRes, sugRes] = await Promise.all([
        tasksApi.list({ project_id: projectId, page_size: 200 }),
        predictionsApi.projectCompletion(projectId).catch(() => ({ data: { critical_path_tasks: [] } })),
        predictionsApi.dependencySuggestions(projectId).catch(() => ({ data: [] })),
      ]);
      const tList: Task[] = tRes.data || [];
      const cpIds: string[] = fcRes.data?.critical_path_tasks || [];
      setTasks(tList);
      setCriticalIds(cpIds);
      setSuggestions((sugRes.data || []).filter((d: TaskDependency) => !d.approved));
      setPropResult(null);
      buildGraph(tList, cpIds);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load dependency graph'));
    }
  }, [buildGraph]);

  useEffect(() => {
    projectsApi.list({ page_size: 100 }).then(r => {
      const items: Project[] = r.data?.items || [];
      setProjects(items);
      if (items[0]) {
        setSelectedProjectId(items[0].id);
        loadProjectGraph(items[0].id);
      }
    }).catch(err => toast.error(getApiErrorMessage(err, 'Failed to load projects')));
  }, [loadProjectGraph]);

  const onConnect = useCallback(async (params: Connection) => {
    if (!params.source || !params.target) return;
    try {
      await tasksApi.addDependency(params.target, params.source);
      toast.success('Dependency added & critical path recalculated');
      await loadProjectGraph(selectedProjectId);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Cannot add dependency (cycle check failed)'));
    }
  }, [selectedProjectId, loadProjectGraph]);

  const handleApprove = async (depId: string) => {
    try {
      await predictionsApi.approveDependency(depId);
      toast.success('Dependency approved and added to project graph!');
      await loadProjectGraph(selectedProjectId);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not approve dependency'));
    }
  };

  const handleDismiss = async (depId: string) => {
    try {
      await predictionsApi.rejectDependency(depId);
      toast.success('Suggestion dismissed');
      setSuggestions(prev => prev.filter(s => s.id !== depId));
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to dismiss suggestion'));
    }
  };

  const handleAnalyzePropagation = async () => {
    if (!selectedNode) {
      toast.error('Click a task node in the graph first');
      return;
    }
    try {
      const res = await propagationApi.analyze(selectedNode.id, propDelayDays);
      const data = res.data;
      setPropResult(data);
      const propMap: Record<string, number> = {};
      (data.affected_tasks || []).forEach((a: any) => {
        propMap[a.task_id] = a.delay_inherited;
      });
      buildGraph(tasks, data.critical_path_task_ids || criticalIds, propMap);
      toast.success(`Propagation computed: ${data.affected_tasks?.length || 0} task(s) affected, +${data.project_impact_days}d project impact`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Delay propagation analysis failed'));
    }
  };

  const nodeDetails = selectedNode ? { ...selectedNode.data, id: selectedNode.id } : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Dependency & Delay Propagation Map</h1>
          <p className="text-sm text-slate-500 mt-1">Interactive DAG with cycle protection, AI dependency review & downstream delay propagation</p>
        </div>
        <Select
          value={selectedProjectId}
          onChange={e => {
            setSelectedProjectId(e.target.value);
            setSelectedNode(null);
            loadProjectGraph(e.target.value);
          }}
          className="w-64"
          options={projects.map(p => ({ value: p.id, label: p.name }))}
        />
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-4 text-xs font-medium">
        {[
          { color: '#059669', label: 'Completed' },
          { color: '#0284C7', label: 'In Progress' },
          { color: '#64748B', label: 'To Do' },
          { color: '#EA580C', label: 'High Risk' },
          { color: '#DC2626', label: 'Blocked / Critical' },
          { color: '#F59E0B', label: 'Critical Path' },
          { color: '#E11D48', label: 'Affected Downstream' },
        ].map(l => (
          <div key={l.label} className="flex items-center gap-1.5">
            <div className="w-3 h-3 rounded-full" style={{ background: l.color }} />
            <span className="text-slate-600">{l.label}</span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs" style={{ height: 580 }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedNode(node)}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={{ padding: 0.25 }}
          >
            <Background color="#E2E8F0" gap={24} size={1} />
            <Controls className="!bg-white !border-slate-200 !text-slate-700 !shadow-sm !rounded-lg" />
            <MiniMap
              nodeColor={(n) => {
                if (n.data?.propagated_delay > 0) return '#E11D48';
                const rl = n.data?.risk_level;
                return rl ? (riskNodeColor[rl] || '#94A3B8') : '#94A3B8';
              }}
              style={{ background: '#FFFFFF', border: '1px solid #E2E8F0' }}
            />
          </ReactFlow>
        </div>

        {/* Side Panel */}
        <div className="space-y-4">
          {nodeDetails ? (
            <Card>
              <CardHeader title="Delay Propagation Simulator" icon={<GitBranch size={16} />} />
              <div className="space-y-3 text-sm">
                <div>
                  <p className="text-slate-500 text-xs mb-0.5">Selected Task</p>
                  <p className="font-semibold text-slate-900">{nodeDetails.label}</p>
                </div>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-slate-500">Status</p>
                    <p className="text-slate-800 capitalize font-medium">{nodeDetails.status?.replace('_', ' ')}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Delay Prob</p>
                    <p className="font-bold text-indigo-700">
                      {nodeDetails.delay_probability !== undefined && nodeDetails.delay_probability !== null
                        ? `${(nodeDetails.delay_probability * 100).toFixed(0)}%`
                        : 'N/A'}
                    </p>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Simulate Delay (+{propDelayDays} days)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={21}
                    value={propDelayDays}
                    onChange={e => setPropDelayDays(Number(e.target.value))}
                    className="w-full accent-rose-600"
                  />
                  <div className="flex gap-2">
                    <Button size="sm" className="flex-1" icon={<Play size={13} />} onClick={handleAnalyzePropagation}>
                      Trace Ripple
                    </Button>
                    {propResult && (
                      <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => loadProjectGraph(selectedProjectId)}>
                        Reset
                      </Button>
                    )}
                  </div>
                </div>

                {propResult && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs space-y-1">
                    <p className="font-bold text-rose-800">
                      Net Project Impact: +{propResult.project_impact_days}d
                    </p>
                    <p className="text-rose-700">
                      {propResult.affected_tasks?.length || 0} downstream task(s) affected
                    </p>
                  </div>
                )}
              </div>
            </Card>
          ) : (
            <Card>
              <div className="text-center py-6">
                <GitBranch size={28} className="text-slate-400 mx-auto mb-2" />
                <p className="text-xs text-slate-600 font-medium">
                  Click any node to simulate downstream delay propagation, or drag from a bottom handle to a top handle to add a dependency.
                </p>
              </div>
            </Card>
          )}

          {/* AI Dependency Suggestions */}
          <Card>
            <CardHeader title="AI Dependency Suggestions" subtitle="Requires manager approval" icon={<Zap size={16} />} />
            <div className="space-y-3 max-h-72 overflow-y-auto">
              {suggestions.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">No pending AI dependency suggestions for this project.</p>
              ) : (
                suggestions.map((dep) => (
                  <div key={dep.id} className="p-3 bg-slate-50 rounded-xl border border-indigo-100">
                    <div className="text-xs font-semibold text-slate-900 mb-1">
                      {dep.depends_on_task_name} → {dep.task_name}
                    </div>
                    <div className="text-[10px] text-slate-600 mb-2 leading-relaxed">{dep.reason}</div>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-semibold text-indigo-600">
                        {Math.round((dep.confidence || 0.7) * 100)}% confidence
                      </span>
                      <div className="flex gap-1">
                        <Button size="sm" variant="success" className="!text-[10px] !px-2 !py-0.5" onClick={() => handleApprove(dep.id)}>
                          Approve
                        </Button>
                        <Button size="sm" variant="ghost" className="!text-[10px] !px-2 !py-0.5" onClick={() => handleDismiss(dep.id)}>
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
