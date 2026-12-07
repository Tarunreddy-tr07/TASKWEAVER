import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Shield, Activity, HeartPulse, Sliders } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { RiskBadge } from '../../components/ui/Badge';
import { ProgressBar } from '../../components/ui/Progress';
import { Button } from '../../components/ui/Button';
import { healthRiskApi, getApiErrorMessage } from '../../services/api';
import {
  RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar,
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell
} from 'recharts';

export function RiskAnalysisPage() {
  const [projects, setProjects] = useState<any[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const [showWeights, setShowWeights] = useState(false);
  const [weights, setWeights] = useState<Record<string, number>>({
    delay_probability: 0.25,
    overdue_percentage: 0.20,
    critical_path_risk: 0.20,
    dependency_bottleneck: 0.15,
    workload_imbalance: 0.10,
    schedule_deviation: 0.10,
  });

  const loadData = async () => {
    try {
      const res = await healthRiskApi.projectRisks();
      const items = res.data || [];
      setProjects(items);
      if (items.length > 0) {
        setSelected(prev => items.find((p: any) => p.project_id === prev?.project_id) || items[0]);
        if (items[0].weights) setWeights(items[0].weights);
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load project risk & health telemetry'));
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSaveWeights = async () => {
    try {
      await healthRiskApi.updateWeights(weights);
      toast.success('Health scoring weights updated!');
      setShowWeights(false);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to save weights'));
    }
  };

  const radarData = selected
    ? Object.entries(selected.factors || {}).map(([key, val]) => ({
        subject: key.replace('_risk', '').replace('_', ' ').replace(/\b\w/g, c => c.toUpperCase()),
        value: Number(val),
        fullMark: 100,
      }))
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Project Health & Risk Intelligence</h1>
          <p className="text-sm text-slate-500 mt-1">
            Explainable 0–100 Health Score (Healthy 80–100 · Needs Attention 60–79 · Critical 0–59) and multi-factor risk radar
          </p>
        </div>
        <Button variant="outline" size="sm" icon={<Sliders size={14} />} onClick={() => setShowWeights(w => !w)}>
          {showWeights ? 'Hide Formula Weights' : 'Configure Scoring Weights'}
        </Button>
      </div>

      {showWeights && (
        <Card>
          <CardHeader title="Configurable Health Score Weights" subtitle="Formula: Health = 100 - Weighted Risk Contributors" />
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-4">
            {Object.entries(weights).map(([k, v]) => (
              <div key={k} className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <div className="flex justify-between text-xs font-semibold mb-1">
                  <span className="capitalize text-slate-700">{k.replace(/_/g, ' ')}</span>
                  <span className="text-indigo-700">{Math.round(v * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={50}
                  value={Math.round(v * 100)}
                  onChange={e => setWeights(prev => ({ ...prev, [k]: Number(e.target.value) / 100 }))}
                  className="w-full accent-indigo-600"
                />
              </div>
            ))}
          </div>
          <Button size="sm" onClick={handleSaveWeights}>Apply Weights & Recalculate</Button>
        </Card>
      )}

      {/* Project Health + Risk Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {projects.map((p, i) => {
          const healthColor = p.health_score >= 80 ? '#059669' : p.health_score >= 60 ? '#D97706' : '#DC2626';
          const isSelected = selected?.project_id === p.project_id;
          return (
            <motion.div
              key={p.project_id}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.06 }}
              onClick={() => setSelected(p)}
              className={`bg-white border-2 rounded-xl p-5 cursor-pointer transition-all hover:-translate-y-0.5 ${
                isSelected ? 'border-indigo-600 shadow-md shadow-indigo-500/10' : 'border-slate-200 hover:border-indigo-300 shadow-xs'
              }`}
            >
              <div className="flex items-start justify-between mb-3">
                <RiskBadge level={p.risk_level} />
                <div className="text-right">
                  <div className="text-2xl font-black" style={{ color: healthColor }}>{p.health_score}</div>
                  <div className="text-[10px] font-bold uppercase" style={{ color: healthColor }}>{p.classification}</div>
                </div>
              </div>
              <p className="text-sm font-semibold text-slate-900 mb-3 leading-tight">{p.project_name}</p>
              <ProgressBar value={p.health_score} color={p.health_score >= 80 ? 'success' : p.health_score >= 60 ? 'warning' : 'danger'} size="sm" />
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs font-medium">
                <div><span className="text-slate-500">Delayed: </span><span className="text-amber-600 font-semibold">{p.delayed_tasks}</span></div>
                <div><span className="text-slate-500">Blocked: </span><span className="text-rose-600 font-semibold">{p.blocked_tasks}</span></div>
              </div>
            </motion.div>
          );
        })}
      </div>

      {selected && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader title={`${selected.project_name} — Risk Radar`} icon={<Shield size={16} />} />
            <ResponsiveContainer width="100%" height={280}>
              <RadarChart data={radarData}>
                <PolarGrid stroke="#E2E8F0" />
                <PolarAngleAxis dataKey="subject" tick={{ fill: '#64748B', fontSize: 11 }} />
                <PolarRadiusAxis angle={30} domain={[0, 100]} tick={{ fill: '#64748B', fontSize: 10 }} />
                <Radar name="Risk" dataKey="value" stroke="#4F46E5" fill="#4F46E5" fillOpacity={0.25} />
              </RadarChart>
            </ResponsiveContainer>
          </Card>

          <Card>
            <CardHeader
              title={`Explainable Health Contributors (Score: ${selected.health_score}/100)`}
              subtitle="Exact weighted penalties subtracted from 100"
              icon={<HeartPulse size={16} />}
            />
            <div className="space-y-2.5 mb-4">
              {(selected.contributors || []).map((c: any) => (
                <div key={c.factor} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <div className="flex justify-between font-semibold mb-1">
                    <span className="text-slate-800">{c.factor} (Weight {c.weight}%)</span>
                    <span className="text-rose-600">-{c.impact} pts ({c.score}%)</span>
                  </div>
                  <ProgressBar value={c.score} size="sm" color={c.score >= 60 ? 'danger' : c.score >= 30 ? 'warning' : 'success'} />
                </div>
              ))}
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
              <p className="text-xs font-semibold text-amber-900">Recommended Actions</p>
              {(selected.recommendations || []).map((rec: string, idx: number) => (
                <p key={idx} className="text-xs text-slate-700 leading-relaxed">• {rec}</p>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
