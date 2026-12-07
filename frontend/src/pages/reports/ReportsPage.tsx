import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { BarChart3, TrendingUp, Download, AlertTriangle, FolderKanban, Users } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Input';
import { Badge } from '../../components/ui/Badge';
import { reportsApi, dashboardApi, getApiErrorMessage } from '../../services/api';
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis,
  CartesianGrid, Tooltip, Legend, ResponsiveContainer
} from 'recharts';

const tooltipStyle = { background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 8, fontSize: 12, color: '#0F172A' };

export function ReportsPage() {
  const [portfolio, setPortfolio] = useState<any>(null);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterDept, setFilterDept] = useState('all');

  const loadReports = async () => {
    try {
      const [pRes, tRes] = await Promise.all([
        reportsApi.portfolio({ status: filterStatus, department: filterDept }),
        dashboardApi.timeline(),
      ]);
      setPortfolio(pRes.data);
      setTimeline(tRes.data || []);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load portfolio analytics'));
    }
  };

  useEffect(() => {
    loadReports();
  }, [filterStatus, filterDept]);

  const handleExportCsv = () => {
    if (!portfolio) return;
    const rows = [
      ['Project', 'Health Score', 'Classification', 'Risk Level', 'Delayed Tasks', 'Blocked Tasks'],
      ...(portfolio.project_health || []).map((p: any) => [
        `"${p.project_name}"`, p.health_score, p.classification, p.risk_level, p.delayed_tasks, p.blocked_tasks,
      ]),
    ];
    const csv = rows.map(r => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskweaver_portfolio_report_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('Portfolio CSV report downloaded!');
  };

  const summary = portfolio?.summary || {};
  const categoryData = portfolio?.category_breakdown || [];
  const teamPerf = portfolio?.team_performance || [];
  const crossAlloc = portfolio?.cross_project_allocations || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Company Portfolio Analytics & Reports</h1>
          <p className="text-sm text-slate-500 mt-1">Cross-project health, category throughput, resource over-allocation & exportable performance metrics</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="w-36"
            options={[
              { value: 'all', label: 'All Statuses' },
              { value: 'active', label: 'Active' },
              { value: 'planning', label: 'Planning' },
              { value: 'completed', label: 'Completed' },
            ]}
          />
          <Select
            value={filterDept}
            onChange={e => setFilterDept(e.target.value)}
            className="w-40"
            options={[
              { value: 'all', label: 'All Departments' },
              { value: 'Engineering', label: 'Engineering' },
              { value: 'Data', label: 'Data' },
              { value: 'Architecture', label: 'Architecture' },
            ]}
          />
          <Button variant="outline" size="sm" icon={<Download size={14} />} onClick={handleExportCsv}>
            Export CSV
          </Button>
        </div>
      </div>

      {/* Portfolio KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          { label: 'Total Projects', value: summary.total_projects ?? 0, color: '#4F46E5' },
          { label: 'Active Projects', value: summary.active_projects ?? 0, color: '#0284C7' },
          { label: 'Completed', value: summary.completed_projects ?? 0, color: '#059669' },
          { label: 'At Risk (<80)', value: summary.projects_at_risk ?? 0, color: '#D97706' },
          { label: 'Overdue Projects', value: summary.overdue_projects ?? 0, color: '#DC2626' },
          { label: 'Avg Health Score', value: `${summary.avg_health_score ?? 100}/100`, color: '#059669' },
        ].map(k => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs text-center">
            <div className="text-2xl font-extrabold" style={{ color: k.color }}>{k.value}</div>
            <div className="text-xs text-slate-500 font-medium mt-1">{k.label}</div>
          </div>
        ))}
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader title="Portfolio Delivery Trend" subtitle="Live planned vs on-track tasks across months" icon={<TrendingUp size={16} />} />
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={timeline}>
              <defs>
                <linearGradient id="gPlanned" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#4F46E5" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gActual" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#059669" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#059669" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="month" tick={{ fill: '#64748B', fontSize: 12 }} axisLine={false} />
              <YAxis tick={{ fill: '#64748B', fontSize: 12 }} axisLine={false} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12, color: '#64748B' }} />
              <Area type="monotone" dataKey="planned" name="Planned" stroke="#4F46E5" fill="url(#gPlanned)" strokeWidth={2} />
              <Area type="monotone" dataKey="actual" name="On Track / Done" stroke="#059669" fill="url(#gActual)" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </Card>

        <Card>
          <CardHeader title="Tasks by Project Category" subtitle="Completed vs active vs delayed/blocked" icon={<FolderKanban size={16} />} />
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={categoryData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis dataKey="cat" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} />
              <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} allowDecimals={false} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12, color: '#64748B' }} />
              <Bar dataKey="completed" name="Completed" fill="#059669" radius={[4, 4, 0, 0]} />
              <Bar dataKey="active" name="Active" fill="#4F46E5" radius={[4, 4, 0, 0]} />
              <Bar dataKey="delayed" name="Delayed/Blocked" fill="#DC2626" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </div>

      {/* Cross-Project Resource Allocation Alerts */}
      {crossAlloc.length > 0 && (
        <Card>
          <CardHeader title="Cross-Project Resource Visibility" subtitle="Engineers assigned across multiple projects or exceeding 85% capacity" icon={<Users size={16} />} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {crossAlloc.map((a: any) => (
              <div key={a.employee_id} className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900">{a.name} ({a.department})</p>
                  <p className="text-slate-500 mt-0.5">Projects: {a.projects.join(', ') || 'Single project'} · {a.active_tasks} tasks</p>
                </div>
                <Badge variant={a.over_allocated ? 'danger' : 'warning'}>
                  {a.utilization_percentage}% {a.over_allocated ? 'Overloaded' : 'Multi-Project'}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Team Performance Table */}
      <Card>
        <CardHeader title="Team Performance Report" subtitle="Individual contributor scores from live task records" icon={<BarChart3 size={16} />} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                {['Team Member', 'Department', 'Perf Score', 'Assigned Tasks', 'Utilization', 'Status'].map(h => (
                  <th key={h} className="text-left text-xs text-slate-500 py-3 px-4 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {teamPerf.map((emp: any, i: number) => {
                const scoreColor = emp.score >= 90 ? '#059669' : emp.score >= 80 ? '#0284C7' : '#D97706';
                return (
                  <motion.tr
                    key={emp.name}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ delay: i * 0.04 }}
                    className="border-b border-slate-100 hover:bg-slate-50/70 transition-colors"
                  >
                    <td className="py-3 px-4 font-semibold text-slate-900">{emp.name}</td>
                    <td className="py-3 px-4 text-slate-600">{emp.department}</td>
                    <td className="py-3 px-4 font-bold" style={{ color: scoreColor }}>{emp.score}</td>
                    <td className="py-3 px-4 text-slate-600">{emp.tasks}</td>
                    <td className="py-3 px-4 text-slate-700 font-semibold">{emp.utilization}%</td>
                    <td className="py-3 px-4">
                      <Badge variant={emp.score >= 90 ? 'success' : 'info'}>
                        {emp.score >= 90 ? 'Top Performer' : 'On Track'}
                      </Badge>
                    </td>
                  </motion.tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
