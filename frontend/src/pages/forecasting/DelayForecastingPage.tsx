import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Brain, ChevronDown, ChevronUp, Info, RefreshCw } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { RiskBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Input';
import { predictionsApi, projectsApi, getApiErrorMessage } from '../../services/api';
import { getRiskColor } from '../../utils/design';
import type { Project } from '../../types';

interface PredictionItem {
  id: string;
  task_id: string;
  task_name: string;
  project_id: string;
  project_name: string;
  assigned_name: string;
  delay_probability: number;
  predicted_duration: number;
  estimated_duration: number;
  extra_days: number;
  confidence_score: number;
  risk_level: 'low' | 'moderate' | 'high' | 'critical';
  deadline?: string;
  explanation: string;
  feature_importance: Record<string, number>;
  model_version?: string;
}

function PredictionCard({ pred, index }: { pred: PredictionItem; index: number }) {
  const [expanded, setExpanded] = useState(index === 0);
  const rColor = getRiskColor(pred.delay_probability);

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.05 }}
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden hover:border-indigo-300 shadow-xs hover:shadow-sm transition-all"
      style={{ borderLeftColor: rColor, borderLeftWidth: 4 }}
    >
      <div className="p-5">
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 mb-0.5 truncate">{pred.task_name}</h3>
            <p className="text-xs text-slate-500">
              {pred.project_name} · {pred.assigned_name} · Engine: <span className="font-mono text-indigo-600">{pred.model_version || 'deep_mlp'}</span>
            </p>
          </div>
          <RiskBadge level={pred.risk_level} />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
          <div className="text-center p-3 bg-slate-50 border border-slate-100 rounded-xl">
            <div className="text-2xl font-bold mb-0.5" style={{ color: rColor }}>
              {(pred.delay_probability * 100).toFixed(0)}%
            </div>
            <div className="text-[10px] text-slate-500 font-medium">Delay Probability</div>
          </div>
          <div className="text-center p-3 bg-slate-50 border border-slate-100 rounded-xl">
            <div className="text-2xl font-bold text-sky-600 mb-0.5">{pred.predicted_duration}d</div>
            <div className="text-[10px] text-slate-500 font-medium">Predicted Duration (est {pred.estimated_duration}d)</div>
          </div>
          <div className="text-center p-3 bg-slate-50 border border-slate-100 rounded-xl">
            <div className="text-2xl font-bold mb-0.5" style={{ color: pred.extra_days > 0 ? rColor : '#059669' }}>
              {pred.extra_days > 0 ? `+${pred.extra_days}d` : 'On Time'}
            </div>
            <div className="text-[10px] text-slate-500 font-medium">Expected Delay</div>
          </div>
          <div className="text-center p-3 bg-slate-50 border border-slate-100 rounded-xl">
            <div className="text-2xl font-bold text-emerald-600 mb-0.5">{(pred.confidence_score * 100).toFixed(0)}%</div>
            <div className="text-[10px] text-slate-500 font-medium">Model Confidence</div>
          </div>
        </div>

        <div className="mb-3">
          <div className="flex justify-between text-xs mb-1 font-medium">
            <span className="text-slate-600">Delay Probability</span>
            <span style={{ color: rColor }}>{(pred.delay_probability * 100).toFixed(1)}%</span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden border border-slate-200/50">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${pred.delay_probability * 100}%` }}
              transition={{ duration: 0.7 }}
              className="h-full rounded-full"
              style={{ background: rColor }}
            />
          </div>
          <div className="flex justify-between text-[10px] text-slate-400 mt-1 font-medium">
            <span>LOW (0-25%)</span><span>MOD (26-50%)</span><span>HIGH (51-75%)</span><span>CRIT (76-100%)</span>
          </div>
        </div>

        <button
          onClick={() => setExpanded(e => !e)}
          className="w-full flex items-center justify-between text-xs text-indigo-600 hover:text-indigo-800 font-medium transition-colors mt-2"
        >
          <span>AI Explanation & Feature Attribution</span>
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </button>
      </div>

      {expanded && (
        <div className="border-t border-slate-200 p-5 bg-slate-50/70">
          <div className="flex items-start gap-2 mb-4 p-3 bg-indigo-50 rounded-xl border border-indigo-100">
            <Brain size={14} className="text-indigo-600 mt-0.5 flex-shrink-0" />
            <p className="text-xs text-indigo-950 leading-relaxed font-medium">{pred.explanation}</p>
          </div>
          {Object.keys(pred.feature_importance || {}).length > 0 && (
            <div>
              <p className="text-xs font-semibold text-slate-700 mb-3">Feature Importance Breakdown</p>
              <div className="space-y-2">
                {Object.entries(pred.feature_importance)
                  .sort(([, a], [, b]) => b - a)
                  .map(([feat, importance]) => (
                    <div key={feat}>
                      <div className="flex justify-between text-xs mb-1 font-medium">
                        <span className="text-slate-600 capitalize">{feat.replace(/_/g, ' ')}</span>
                        <span className="text-indigo-600 font-semibold">{(importance * 100).toFixed(1)}%</span>
                      </div>
                      <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-500"
                          style={{ width: `${Math.min(100, importance * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}

export function DelayForecastingPage() {
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [metrics, setMetrics] = useState<any>(null);
  const [filterRisk, setFilterRisk] = useState('all');
  const [filterProject, setFilterProject] = useState('all');
  const [runningBatch, setRunningBatch] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadData = async () => {
    setLoading(true);
    try {
      const [predRes, projRes, metRes] = await Promise.all([
        predictionsApi.latest(),
        projectsApi.list({ page_size: 100 }),
        predictionsApi.evaluationMetrics(),
      ]);
      setPredictions(predRes.data || []);
      setProjects(projRes.data?.items || []);
      setMetrics(metRes.data || null);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load delay forecasts'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filtered = predictions.filter(p => {
    const matchRisk = filterRisk === 'all' || p.risk_level === filterRisk;
    const matchProject = filterProject === 'all' || p.project_id === filterProject;
    return matchRisk && matchProject;
  });

  const riskCounts = filtered.reduce((acc, p) => {
    acc[p.risk_level] = (acc[p.risk_level] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const handleBatchPredict = async () => {
    setRunningBatch(true);
    try {
      const target = filterProject === 'all' ? 'all' : filterProject;
      const res = await predictionsApi.batchPredict(target);
      toast.success(`Predicted delay risk for ${res.data?.count ?? 0} task(s)!`);
      await loadData();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Batch prediction failed'));
    } finally {
      setRunningBatch(false);
    }
  };

  const dm = metrics?.delay_model;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">AI Delay Forecasting</h1>
          <p className="text-sm text-slate-500 mt-1">
            Live task delay probabilities, predicted durations & explainable feature attribution ({predictions.length} tasks evaluated)
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" icon={<RefreshCw size={14} />} onClick={loadData}>Refresh</Button>
          <Button icon={<Brain size={16} />} loading={runningBatch} onClick={handleBatchPredict}>
            Run Batch Prediction
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Critical Risk', count: riskCounts.critical || 0, color: '#DC2626', bg: 'bg-rose-50', border: 'border-rose-200' },
          { label: 'High Risk', count: riskCounts.high || 0, color: '#EA580C', bg: 'bg-amber-50', border: 'border-amber-200' },
          { label: 'Moderate Risk', count: riskCounts.moderate || 0, color: '#0284C7', bg: 'bg-sky-50', border: 'border-sky-200' },
          { label: 'Low Risk', count: riskCounts.low || 0, color: '#059669', bg: 'bg-emerald-50', border: 'border-emerald-200' },
        ].map((s) => (
          <div key={s.label} className={`${s.bg} border ${s.border} rounded-xl p-4 shadow-xs`}>
            <div className="text-3xl font-bold mb-1" style={{ color: s.color }}>{s.count}</div>
            <div className="text-sm text-slate-600 font-medium">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="flex items-start gap-2 p-3 bg-sky-50 border border-sky-200 rounded-xl">
        <Info size={15} className="text-sky-600 mt-0.5 flex-shrink-0" />
        <p className="text-xs text-slate-700">
          <span className="text-sky-800 font-bold">Probabilistic Forecast Note: </span>
          Predictions estimate likelihood rather than guaranteed outcomes. Confidence reflects model certainty; thresholds are LOW 0–25%, MODERATE 26–50%, HIGH 51–75%, CRITICAL 76–100%.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <Select
          value={filterProject}
          onChange={e => setFilterProject(e.target.value)}
          className="w-56"
          options={[{ value: 'all', label: 'All Projects' }, ...projects.map(p => ({ value: p.id, label: p.name }))]}
        />
        <Select
          value={filterRisk}
          onChange={e => setFilterRisk(e.target.value)}
          className="w-44"
          options={[
            { value: 'all', label: 'All Risk Levels' },
            { value: 'critical', label: 'Critical' },
            { value: 'high', label: 'High' },
            { value: 'moderate', label: 'Moderate' },
            { value: 'low', label: 'Low' },
          ]}
        />
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading predictions...</div>
      ) : filtered.length === 0 ? (
        <Card>
          <div className="py-12 text-center">
            <p className="text-sm text-slate-600 mb-4">No persisted predictions yet for this filter. Click Run Batch Prediction to evaluate tasks.</p>
            <Button onClick={handleBatchPredict} loading={runningBatch} icon={<Brain size={15} />}>Run Batch Prediction</Button>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          {filtered.map((p, i) => <PredictionCard key={p.id} pred={p} index={i} />)}
        </div>
      )}

      {/* Honest Model Evaluation Card */}
      {dm && (
        <Card>
          <CardHeader
            title={`Model Evaluation Benchmarks (Active Engine: ${dm.active_engine})`}
            subtitle={dm.dataset_note}
            icon={<Brain size={16} />}
          />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'Duration MAE', value: `${dm.regression.mae_days} days`, desc: 'Test Mean Absolute Error' },
              { label: 'Duration RMSE', value: `${dm.regression.rmse_days} days`, desc: 'Root Mean Squared Error' },
              { label: 'Duration R²', value: `${dm.regression.r2}`, desc: 'Regression fit (test set)' },
              { label: 'Delay ROC-AUC', value: `${dm.classification.roc_auc}`, desc: `RF Baseline: ${dm.baseline_rf.roc_auc}` },
              { label: 'Precision', value: `${(dm.classification.precision * 100).toFixed(1)}%`, desc: 'Test classification' },
              { label: 'Recall', value: `${(dm.classification.recall * 100).toFixed(1)}%`, desc: 'Test classification' },
              { label: 'F1-Score', value: `${(dm.classification.f1 * 100).toFixed(1)}%`, desc: `RF F1: ${(dm.baseline_rf.f1 * 100).toFixed(1)}%` },
              { label: 'Delta AUC vs RF', value: `${dm.baseline_rf.delta_auc}`, desc: 'RF currently leads on synthetic AUC' },
            ].map(m => (
              <div key={m.label} className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-center">
                <div className="text-lg font-bold text-indigo-600 mb-0.5">{m.value}</div>
                <div className="text-xs font-semibold text-slate-900">{m.label}</div>
                <div className="text-[10px] text-slate-500 mt-0.5">{m.desc}</div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
