import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Users, AlertCircle, TrendingUp, CheckCircle2, ArrowRightLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { ProgressBar, CircularProgress } from '../../components/ui/Progress';
import { Button } from '../../components/ui/Button';
import { employeesApi, getApiErrorMessage } from '../../services/api';

function getUtilColor(util: number): string {
  if (util >= 85) return '#DC2626';
  if (util >= 70) return '#D97706';
  return '#059669';
}

export function WorkloadPage() {
  const [employees, setEmployees] = useState<any[]>([]);
  const [recommendations, setRecommendations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const loadWorkload = async () => {
    setLoading(true);
    try {
      const [wlRes, recRes] = await Promise.all([
        employeesApi.workload(),
        employeesApi.recommendations(),
      ]);
      setEmployees(wlRes.data || []);
      setRecommendations(recRes.data || []);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load team workload'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkload();
  }, []);

  const handleApproveRebalance = async (rec: any) => {
    try {
      await employeesApi.applyRecommendation(rec.task_id, rec.to_employee_id);
      toast.success(`Approved! '${rec.task_name}' reassigned to ${rec.to_employee_name}.`);
      await loadWorkload();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Manager approval required to reassign tasks'));
    }
  };

  const overloadedCount = employees.filter(e => e.utilization_percentage > 85).length;
  const optimalCount = employees.filter(e => e.utilization_percentage >= 50 && e.utilization_percentage <= 85).length;
  const avgUtil = employees.length
    ? Math.round(employees.reduce((s, e) => s + e.utilization_percentage, 0) / employees.length)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Workload & Resource Intelligence</h1>
          <p className="text-sm text-slate-500 mt-1">Live database utilization, overdue counts & manager-approved rebalancing suggestions</p>
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Team Members', value: employees.length, color: '#4F46E5', icon: Users },
          { label: 'Overloaded (>85%)', value: overloadedCount, color: '#DC2626', icon: AlertCircle },
          { label: 'Optimal Capacity', value: optimalCount, color: '#059669', icon: CheckCircle2 },
          { label: 'Avg Utilization', value: `${avgUtil}%`, color: '#0284C7', icon: TrendingUp },
        ].map((s, i) => (
          <motion.div key={s.label} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}
            className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
            <div className="flex items-center gap-2 mb-2">
              <s.icon size={16} style={{ color: s.color }} />
              <span className="text-xs text-slate-600 font-medium">{s.label}</span>
            </div>
            <div className="text-2xl font-bold" style={{ color: s.color }}>{s.value}</div>
          </motion.div>
        ))}
      </div>

      {/* Advisory Rebalance Recommendations */}
      {recommendations.length > 0 && (
        <Card>
          <CardHeader
            title="AI Reallocation Suggestions (Advisory — Manager Approval Required)"
            subtitle="Considers current bandwidth, performance score, and skill match; never auto-modifies tasks"
            icon={<ArrowRightLeft size={16} />}
          />
          <div className="space-y-3">
            {recommendations.map((rec) => (
              <div key={rec.task_id} className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl text-xs">
                <div>
                  <p className="font-bold text-slate-900 mb-0.5">
                    Move "{rec.task_name}" ({rec.project_name}): {rec.from_employee_name} → {rec.to_employee_name}
                  </p>
                  <p className="text-slate-700">{rec.reason}</p>
                </div>
                <div className="flex gap-2 flex-shrink-0">
                  <Button size="sm" variant="success" onClick={() => handleApproveRebalance(rec)}>Approve & Reassign</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRecommendations(prev => prev.filter(r => r.task_id !== rec.task_id))}>Dismiss</Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading live workload telemetry...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {employees.map((emp, i) => {
            const util = emp.utilization_percentage || 0;
            const utilColor = getUtilColor(util);
            const overloaded = emp.overloaded;
            const initials = (emp.employee_name || 'U').split(' ').map((n: string) => n[0]).join('');

            return (
              <motion.div
                key={emp.employee_id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className={`bg-white border-2 rounded-2xl p-5 shadow-xs transition-all ${overloaded ? 'border-rose-300' : 'border-slate-200 hover:border-indigo-300 hover:shadow-sm'}`}
              >
                <div className="flex items-start justify-between mb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-500 to-sky-500 flex items-center justify-center text-white font-bold text-sm shadow-xs">
                      {initials}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{emp.employee_name}</p>
                      <p className="text-xs text-slate-500 font-medium">{emp.role} · {emp.department}</p>
                    </div>
                  </div>
                  <CircularProgress value={Math.min(100, util)} size={56} strokeWidth={5} color={utilColor}>
                    <span className="text-xs font-bold" style={{ color: utilColor }}>{Math.round(util)}%</span>
                  </CircularProgress>
                </div>

                <div className="grid grid-cols-3 gap-2 mb-4 text-center">
                  <div className="bg-slate-50 border border-slate-100 rounded-lg p-2">
                    <div className="text-base font-bold text-indigo-600">{emp.active_tasks}</div>
                    <div className="text-[10px] text-slate-500 font-medium">Active Tasks</div>
                  </div>
                  <div className="bg-slate-50 border border-slate-100 rounded-lg p-2">
                    <div className="text-base font-bold text-amber-600">{emp.overdue_tasks}</div>
                    <div className="text-[10px] text-slate-500 font-medium">Delayed/Blk</div>
                  </div>
                  <div className="bg-slate-50 border border-slate-100 rounded-lg p-2">
                    <div className="text-base font-bold text-emerald-600">{emp.performance_score}</div>
                    <div className="text-[10px] text-slate-500 font-medium">Perf Score</div>
                  </div>
                </div>

                <div className="mb-3">
                  <div className="flex justify-between text-xs mb-1 font-medium">
                    <span className="text-slate-600">Est {emp.estimated_hours_per_week}h / {emp.capacity_hours_per_week}h capacity</span>
                    <span style={{ color: utilColor }}>{Math.round(util)}%</span>
                  </div>
                  <ProgressBar value={Math.min(100, util)} color={overloaded ? 'danger' : util > 70 ? 'warning' : 'success'} size="md" />
                </div>

                <div>
                  <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider mb-2">Assigned Active Tasks</p>
                  <div className="space-y-1">
                    {(emp.tasks || []).slice(0, 3).map((t: any) => (
                      <div key={t.id} className="flex items-center justify-between gap-1.5 text-xs text-slate-600 font-medium">
                        <span className="truncate">• {t.name}</span>
                        <span className="text-[10px] text-slate-400">{t.estimated_duration}d</span>
                      </div>
                    ))}
                    {(emp.tasks || []).length === 0 && (
                      <p className="text-xs text-slate-400">Available — 0 active tasks</p>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
