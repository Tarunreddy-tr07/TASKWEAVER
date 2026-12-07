import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  FolderKanban, CheckSquare, AlertTriangle, TrendingUp, Target, Clock,
  ArrowRight, Activity, Zap, ChevronRight, Calendar, RefreshCw
} from 'lucide-react';
import {
  AreaChart, Area, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend
} from 'recharts';
import { KPICard } from '../../components/ui/KPICard';
import { Card, CardHeader } from '../../components/ui/Card';
import { ProgressBar } from '../../components/ui/Progress';
import { Button } from '../../components/ui/Button';
import { dashboardApi, projectsApi, predictionsApi } from '../../services/api';
import { formatDate } from '../../utils/design';
import type { Project } from '../../types';

const CustomTooltip = ({ active, payload, label }: any) => {
  if (active && payload && payload.length) {
    return (
      <div className="bg-white/95 backdrop-blur-2xl border border-slate-200 rounded-2xl p-3.5 shadow-xl min-w-[150px]">
        <p className="text-xs font-bold text-slate-500 mb-1.5 uppercase tracking-wider">{label}</p>
        <div className="space-y-1">
          {payload.map((p: any) => (
            <div key={p.name} className="flex items-center justify-between gap-3 text-xs font-medium">
              <span className="flex items-center gap-1.5 text-slate-700">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.stroke || p.color }} />
                {p.name}:
              </span>
              <span className="font-bold text-slate-900 font-metric">{p.value}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  return null;
};

interface RiskAlertItem {
  id: string;
  task: string;
  project_id: string;
  project?: string;
  risk: number;
  deadline: string;
}

interface ActivityItem {
  id: string;
  type: string;
  text: string;
  time: string;
  color?: string;
}

interface TimelinePoint {
  month: string;
  planned: number;
  actual: number;
}

interface RiskDistItem {
  name: string;
  value: number;
  count?: number;
  color: string;
}

interface ForecastSummary {
  project_id: string;
  project_name: string;
  planned_completion?: string;
  predicted_completion?: string;
  delay_days: number;
  critical_path_length: number;
  days_remaining: number;
}

export function DashboardPage() {
  const [kpi, setKpi] = useState({
    total_projects: 0,
    active_projects: 0,
    completed_tasks: 0,
    delayed_tasks: 0,
    high_risk_tasks: 0,
    on_time_completion_rate: 100,
  });
  const [projects, setProjects] = useState<Project[]>([]);
  const [timeline, setTimeline] = useState<TimelinePoint[]>([]);
  const [riskDist, setRiskDist] = useState<RiskDistItem[]>([]);
  const [alerts, setAlerts] = useState<RiskAlertItem[]>([]);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [forecasts, setForecasts] = useState<ForecastSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setLoading(true);
    setApiError(null);
    try {
      const [kpiRes, projRes, tlRes, rdRes, alRes, actRes] = await Promise.all([
        dashboardApi.kpi(),
        projectsApi.list({ page_size: 4 }),
        dashboardApi.timeline(),
        dashboardApi.riskDistribution(),
        dashboardApi.riskAlerts(),
        dashboardApi.recentActivity(),
      ]);

      setKpi(kpiRes.data);
      const projList: Project[] = projRes.data?.items || [];
      setProjects(projList);
      setTimeline(tlRes.data || []);
      setRiskDist(rdRes.data || []);
      setAlerts(alRes.data || []);
      setActivities(actRes.data || []);

      // Fetch real CPM completion forecast for up to 4 active projects
      const fcResults = await Promise.allSettled(
        projList.slice(0, 4).map((p) => predictionsApi.projectCompletion(p.id))
      );
      const liveForecasts = fcResults
        .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
        .map((r) => r.value.data as ForecastSummary);
      setForecasts(liveForecasts);
    } catch {
      setApiError('Unable to fetch live dashboard metrics from the backend API.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  return (
    <div className="space-y-7">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <h1 className="font-heading text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              Project Intelligence Overview
            </h1>
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${
              apiError
                ? 'bg-amber-50 border-amber-200 text-amber-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${apiError ? 'bg-amber-500' : 'bg-emerald-600 animate-pulse'}`} />
              {apiError ? 'Connection Issue' : 'Live Database'}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500">
            {new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} · Neural delay forecasts & CPM schedules
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Button variant="ghost" size="sm" onClick={loadDashboard} icon={<RefreshCw size={14} className={loading ? 'animate-spin' : ''} />}>
            Refresh
          </Button>
          <Link to="/forecasting">
            <Button variant="outline" size="sm" icon={<TrendingUp size={15} />}>
              View Forecasts
            </Button>
          </Link>
          <Link to="/projects">
            <Button size="sm" icon={<Zap size={15} />}>
              Projects
            </Button>
          </Link>
        </div>
      </div>

      {apiError && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-medium flex items-center justify-between">
          <span>{apiError}</span>
          <Button size="sm" variant="outline" onClick={loadDashboard}>Retry</Button>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <KPICard title="Total Projects" value={kpi.total_projects} icon={<FolderKanban size={19} />} color="primary" index={0} subtitle="Tracked workspaces" />
        <KPICard title="Active Projects" value={kpi.active_projects} icon={<Activity size={19} />} color="secondary" index={1} subtitle="In flight sprints" />
        <KPICard title="Completed Tasks" value={kpi.completed_tasks} icon={<CheckSquare size={19} />} color="success" index={2} subtitle="Delivered items" />
        <KPICard title="Delayed Tasks" value={kpi.delayed_tasks} icon={<Clock size={19} />} color="warning" index={3} subtitle="Delayed or blocked" />
        <KPICard title="High Risk Tasks" value={kpi.high_risk_tasks} icon={<AlertTriangle size={19} />} color="danger" index={4} subtitle="Prob > 50%" />
        <KPICard title="On-Time Rate" value={`${kpi.on_time_completion_rate.toFixed(1)}%`} icon={<Target size={19} />} color="success" index={5} subtitle="Across all tasks" />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2" animate>
          <CardHeader
            title="Planned vs Delivered Tasks by Month"
            subtitle="Computed directly from live project task deadlines & completion status"
            icon={<Activity size={18} />}
          />
          {timeline.length > 0 ? (
            <ResponsiveContainer width="100%" height={230}>
              <AreaChart data={timeline} margin={{ top: 10, right: 10, left: -15, bottom: 0 }}>
                <defs>
                  <linearGradient id="plannedLight" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="actualLight" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#059669" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#059669" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis dataKey="month" tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip content={<CustomTooltip />} />
                <Area type="monotone" dataKey="planned" stroke="#4F46E5" strokeWidth={2.5} fill="url(#plannedLight)" name="Planned Tasks" />
                <Area type="monotone" dataKey="actual" stroke="#059669" strokeWidth={2.5} fill="url(#actualLight)" name="On Track / Completed" />
                <Legend wrapperStyle={{ fontSize: 12, color: '#475569', paddingTop: 10 }} iconType="circle" />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[230px] flex items-center justify-center text-xs text-slate-400">
              No scheduled tasks yet. Create tasks with deadlines to visualize delivery velocity.
            </div>
          )}
        </Card>

        {/* Risk Distribution Donut */}
        <Card animate>
          <CardHeader
            title="Portfolio Risk Profile"
            subtitle="Live task risk classification"
            icon={<AlertTriangle size={18} />}
          />
          {riskDist.some((r) => r.value > 0) ? (
            <>
              <ResponsiveContainer width="100%" height={160}>
                <PieChart>
                  <Pie data={riskDist} cx="50%" cy="50%" innerRadius={46} outerRadius={72} paddingAngle={4} dataKey="value" stroke="none">
                    {riskDist.map((entry, i) => (
                      <Cell key={i} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    content={({ active, payload }) =>
                      active && payload?.length ? (
                        <div className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs shadow-md">
                          <span className="font-bold" style={{ color: payload[0].payload.color }}>
                            {payload[0].name}: {payload[0].value}% ({payload[0].payload.count ?? 0} tasks)
                          </span>
                        </div>
                      ) : null
                    }
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-slate-100">
                {riskDist.map((r) => (
                  <div key={r.name} className="flex items-center justify-between p-1.5 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: r.color }} />
                      <span className="text-[11px] font-medium text-slate-600 truncate">{r.name}</span>
                    </div>
                    <span className="text-xs font-bold font-metric ml-2" style={{ color: r.color }}>{r.value}%</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="h-[210px] flex items-center justify-center text-xs text-slate-400">
              No risk data available yet.
            </div>
          )}
        </Card>
      </div>

      {/* Projects + Alerts + Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card animate>
          <CardHeader
            title="Active Workstreams"
            subtitle="Real-time delivery progress"
            action={<Link to="/projects"><Button variant="ghost" size="sm" className="text-xs">All <ChevronRight size={14} /></Button></Link>}
          />
          <div className="space-y-4">
            {projects.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">No projects found. Create your first project.</div>
            ) : (
              projects.map((p) => {
                const riskColor = { low: '#059669', moderate: '#D97706', high: '#EA580C', critical: '#DC2626' }[p.risk_level || 'low'];
                return (
                  <Link
                    to={`/projects/${p.id}`}
                    key={p.id}
                    className="block p-3 rounded-xl bg-slate-50/70 hover:bg-indigo-50/50 border border-slate-200/80 hover:border-indigo-200 transition-all group"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors truncate">
                        {p.name}
                      </span>
                      <span className="text-xs font-bold font-metric text-slate-700 ml-2">
                        {p.completion_percentage}%
                      </span>
                    </div>
                    <ProgressBar
                      value={p.completion_percentage}
                      color={p.risk_level === 'low' ? 'success' : p.risk_level === 'moderate' ? 'warning' : 'danger'}
                      size="sm"
                    />
                    <div className="flex items-center justify-between mt-2 text-[11px]">
                      <span className="text-slate-500">Due {formatDate(p.deadline)}</span>
                      {(p.predicted_delay_days || 0) > 0 ? (
                        <span className="font-semibold flex items-center gap-1" style={{ color: riskColor }}>
                          <Clock size={11} /> +{p.predicted_delay_days}d delay risk
                        </span>
                      ) : (
                        <span className="text-emerald-600 font-medium">On Schedule</span>
                      )}
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </Card>

        {/* Risk Alerts */}
        <Card animate>
          <CardHeader
            title="High-Priority Signals"
            subtitle="Elevated delay risk tasks"
            icon={<AlertTriangle size={18} />}
            action={<Link to="/risk"><Button variant="ghost" size="sm" className="text-xs"><ChevronRight size={14} /></Button></Link>}
          />
          <div className="space-y-3">
            {alerts.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No elevated delay signals. Run predictions on the Delay Forecasting page.
              </div>
            ) : (
              alerts.slice(0, 4).map((a, i) => (
                <motion.div
                  key={a.id}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: i * 0.06 }}
                  className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 hover:border-rose-300 transition-all duration-200 shadow-2xs"
                >
                  <div className="flex items-start justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-slate-900 leading-tight">{a.task}</span>
                    <span className="text-xs font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full font-metric flex-shrink-0">
                      {a.risk}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-2">
                    <span>{a.project || 'Project'}</span>
                    {a.deadline && (
                      <div className="flex items-center gap-1">
                        <Calendar size={11} />
                        {formatDate(a.deadline)}
                      </div>
                    )}
                  </div>
                  <ProgressBar value={a.risk} color={a.risk >= 70 ? 'danger' : 'warning'} size="sm" />
                </motion.div>
              ))
            )}
          </div>
          <Link to="/forecasting" className="mt-4 block">
            <Button variant="outline" size="sm" className="w-full text-xs">
              View All Predictions <ArrowRight size={13} />
            </Button>
          </Link>
        </Card>

        {/* Recent Activity */}
        <Card animate>
          <CardHeader
            title="Live Task Activity"
            subtitle="Recent status & progress updates"
            icon={<Activity size={18} />}
          />
          <div className="space-y-3">
            {activities.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">No recent task activity recorded yet.</div>
            ) : (
              activities.slice(0, 6).map((a, i) => (
                <motion.div
                  key={a.id}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: i * 0.05 }}
                  className="flex items-start gap-3 p-2 rounded-xl hover:bg-slate-50 transition-colors"
                >
                  <div className="w-2.5 h-2.5 rounded-full mt-1.5 flex-shrink-0" style={{ backgroundColor: a.color || '#4F46E5' }} />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-slate-700 leading-relaxed font-medium">{a.text}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{a.time}</p>
                  </div>
                </motion.div>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* Live CPM Completion Forecast Cards */}
      <Card animate>
        <CardHeader
          title="Critical Path Schedule Forecasts"
          subtitle="NetworkX CPM predicted completion dates vs planned milestones"
          icon={<TrendingUp size={18} />}
          action={<Link to="/forecasting"><Button variant="ghost" size="sm">Full Forecast <ChevronRight size={14} /></Button></Link>}
        />
        {forecasts.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            Create projects with tasks to generate live CPM completion forecasts.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {forecasts.map((f) => {
              const risk = f.delay_days >= 10 ? 'critical' : f.delay_days >= 5 ? 'high' : f.delay_days > 0 ? 'moderate' : 'low';
              const riskColor = { low: '#059669', moderate: '#D97706', high: '#EA580C', critical: '#DC2626' }[risk];
              return (
                <Link
                  to={`/projects/${f.project_id}`}
                  key={f.project_id}
                  className="p-4 rounded-2xl bg-slate-50/80 hover:bg-white border border-slate-200 hover:border-indigo-300 transition-all duration-200 flex flex-col justify-between shadow-2xs"
                >
                  <div>
                    <div className="font-heading text-sm font-bold text-slate-900 mb-3 truncate flex items-center justify-between gap-2">
                      <span className="truncate">{f.project_name}</span>
                      <span
                        className="text-[10px] font-bold px-2 py-0.5 rounded-full uppercase flex-shrink-0"
                        style={{ backgroundColor: `${riskColor}15`, color: riskColor }}
                      >
                        {risk}
                      </span>
                    </div>
                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Target Date</span>
                        <span className="text-slate-800 font-semibold">{formatDate(f.planned_completion)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">CPM Estimate</span>
                        <span style={{ color: riskColor }} className="font-bold">{formatDate(f.predicted_completion)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Schedule Delta</span>
                        <span style={{ color: riskColor }} className="font-bold font-metric">
                          {f.delay_days > 0 ? `+${f.delay_days} days` : 'On Schedule'}
                        </span>
                      </div>
                      <div className="flex justify-between items-center pt-1 border-t border-slate-200/80">
                        <span className="text-slate-500">Critical Tasks</span>
                        <span className="text-indigo-700 font-bold font-metric">{f.critical_path_length} tasks ({f.days_remaining}d)</span>
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
