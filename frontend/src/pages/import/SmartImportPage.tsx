import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UploadCloud, FileSpreadsheet, CheckCircle2, AlertTriangle, ArrowRight, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { importApi, getApiErrorMessage } from '../../services/api';

export function SmartImportPage() {
  const navigate = useNavigate();
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [category, setCategory] = useState('Web Development');
  const [priority, setPriority] = useState('medium');
  const [deadline, setDeadline] = useState('');
  const [tasks, setTasks] = useState<any[]>([]);
  const [suggestedDeps, setSuggestedDeps] = useState<any[]>([]);
  const [approvedKeys, setApprovedKeys] = useState<Set<string>>(new Set());
  const [warnings, setWarnings] = useState<string[]>([]);
  const [detectedCols, setDetectedCols] = useState<Record<string, string | null>>({});

  const handleFileUpload = async (file: File) => {
    setParsing(true);
    try {
      const res = await importApi.parse(file);
      const data = res.data;
      setProjectName(file.name.replace(/\.(csv|xlsx|xls)$/i, '').replace(/[_-]+/g, ' '));
      setTasks(data.tasks || []);
      setSuggestedDeps(data.suggested_dependencies || []);
      setApprovedKeys(new Set()); // Require explicit user confirmation!
      setWarnings(data.warnings || []);
      setDetectedCols(data.detected_columns || {});
      toast.success(`Parsed ${data.tasks?.length || 0} task(s). Review before saving.`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to parse project file'));
    } finally {
      setParsing(false);
    }
  };

  const handleSampleDownload = () => {
    const csv = [
      'name,estimated_duration,priority,complexity,status,deadline',
      'Database Schema Design,4,high,medium,not_started,2026-12-12',
      'Core Backend API,7,critical,high,not_started,2026-12-20',
      'Frontend Dashboard UI,6,high,medium,not_started,2026-12-26',
      'End-to-End QA & Release,3,critical,low,not_started,2026-12-30',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'taskweaver_sample_import.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleDep = (fromId: string, toId: string) => {
    const key = `${fromId}::${toId}`;
    setApprovedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCommit = async () => {
    if (!projectName.trim() || tasks.length === 0) {
      toast.error('Project name and at least one task are required');
      return;
    }
    setCommitting(true);
    try {
      const approved_dependencies = suggestedDeps
        .filter(d => approvedKeys.has(`${d.from_temp_id}::${d.to_temp_id}`))
        .map(d => ({ from_temp_id: d.from_temp_id, to_temp_id: d.to_temp_id }));

      const res = await importApi.commit({
        project_name: projectName,
        category,
        priority,
        deadline: deadline || null,
        tasks,
        approved_dependencies,
      });
      toast.success(`Created '${res.data.project_name}' with ${res.data.tasks_created} tasks!`);
      navigate(`/projects/${res.data.project_id}`);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to import project'));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Smart Project Import</h1>
          <p className="text-sm text-slate-500 mt-1">
            Upload a CSV or Excel task sheet — auto-detect columns, review tasks, approve AI dependency suggestions, and launch your workspace
          </p>
        </div>
        <Button variant="outline" size="sm" icon={<FileSpreadsheet size={15} />} onClick={handleSampleDownload}>
          Download Sample CSV
        </Button>
      </div>

      {/* Upload Box */}
      <Card>
        <label className="flex flex-col items-center justify-center border-2 border-dashed border-indigo-200 hover:border-indigo-400 rounded-2xl p-10 bg-indigo-50/30 cursor-pointer transition-colors">
          <UploadCloud size={36} className="text-indigo-600 mb-3" />
          <p className="text-sm font-semibold text-slate-900 mb-1">
            {parsing ? 'Parsing spreadsheet...' : 'Click to upload CSV or Excel (.csv, .xlsx)'}
          </p>
          <p className="text-xs text-slate-500">Supports name, duration, priority, complexity, status, deadline & assignee columns</p>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) handleFileUpload(f);
            }}
          />
        </label>
      </Card>

      {warnings.length > 0 && (
        <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 space-y-1">
          <p className="font-bold flex items-center gap-1.5"><AlertTriangle size={14} /> Validation Notices:</p>
          {warnings.map((w, i) => <p key={i}>• {w}</p>)}
        </div>
      )}

      {tasks.length > 0 && (
        <>
          <Card>
            <CardHeader
              title="1. Project Setup & Column Detection"
              subtitle={`Detected: ${Object.entries(detectedCols).filter(([, v]) => v).map(([k, v]) => `${k}→"${v}"`).join(', ')}`}
            />
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <Input label="Project Name *" value={projectName} onChange={e => setProjectName(e.target.value)} />
              <Input label="Category" value={category} onChange={e => setCategory(e.target.value)} />
              <Select label="Priority" value={priority} onChange={e => setPriority(e.target.value)}
                options={[{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'critical', label: 'Critical' }]} />
              <Input label="Target Deadline" type="date" value={deadline} onChange={e => setDeadline(e.target.value)} />
            </div>
          </Card>

          <Card>
            <CardHeader title={`2. Editable Task Preview (${tasks.length} tasks)`} subtitle="Edit durations, priorities, or remove rows before creating workspace" />
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 px-2">Task Name</th>
                    <th className="py-2 px-2 w-24">Days</th>
                    <th className="py-2 px-2 w-28">Priority</th>
                    <th className="py-2 px-2 w-28">Complexity</th>
                    <th className="py-2 px-2 w-32">Deadline</th>
                    <th className="py-2 px-2 w-10"></th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t, idx) => (
                    <tr key={t.temp_id} className="border-b border-slate-100">
                      <td className="py-2 px-2">
                        <input
                          value={t.name}
                          onChange={e => setTasks(prev => prev.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))}
                          className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-900"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={1}
                          value={t.estimated_duration}
                          onChange={e => setTasks(prev => prev.map((x, i) => i === idx ? { ...x, estimated_duration: Number(e.target.value) || 1 } : x))}
                          className="w-20 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-900"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={t.priority}
                          onChange={e => setTasks(prev => prev.map((x, i) => i === idx ? { ...x, priority: e.target.value } : x))}
                          className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-900"
                        >
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                          <option value="critical">critical</option>
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <select
                          value={t.complexity}
                          onChange={e => setTasks(prev => prev.map((x, i) => i === idx ? { ...x, complexity: e.target.value } : x))}
                          className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-900"
                        >
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                        </select>
                      </td>
                      <td className="py-2 px-2">
                        <input
                          type="date"
                          value={t.deadline || ''}
                          onChange={e => setTasks(prev => prev.map((x, i) => i === idx ? { ...x, deadline: e.target.value } : x))}
                          className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-slate-900"
                        />
                      </td>
                      <td className="py-2 px-2">
                        <button onClick={() => setTasks(prev => prev.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-rose-600">
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card>
            <CardHeader
              title={`3. AI Dependency Suggestions (${approvedKeys.size}/${suggestedDeps.length} approved)`}
              subtitle="Unverified dependencies are never created automatically — check only the edges you approve"
            />
            {suggestedDeps.length === 0 ? (
              <p className="text-xs text-slate-400 py-4">No automatic dependency suggestions detected.</p>
            ) : (
              <div className="space-y-2 mb-5">
                {suggestedDeps.map(d => {
                  const checked = approvedKeys.has(`${d.from_temp_id}::${d.to_temp_id}`);
                  return (
                    <label key={`${d.from_temp_id}-${d.to_temp_id}`} className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer text-xs ${checked ? 'bg-indigo-50/70 border-indigo-300' : 'bg-slate-50 border-slate-200'}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggleDep(d.from_temp_id, d.to_temp_id)} className="mt-0.5" />
                      <div className="flex-1">
                        <p className="font-semibold text-slate-900">{d.from_name} → {d.to_name}</p>
                        <p className="text-slate-600 mt-0.5">{d.reason} ({Math.round(d.confidence * 100)}% confidence)</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end">
              <Button size="lg" loading={committing} onClick={handleCommit} icon={<CheckCircle2 size={16} />}>
                Confirm & Generate Project Workspace <ArrowRight size={15} />
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
