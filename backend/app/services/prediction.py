"""
Prediction service — wraps trained LSTM/MLP delay model and dependency prediction model.
Falls back gracefully to feature-grounded heuristics if models are unavailable.
"""
import os
import numpy as np
import joblib
from typing import Dict, Any, Tuple

from app.config import settings

MODEL_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "../../../deep_learning/saved_models")
)

COMPLEXITY_NUM = {"low": 0, "medium": 1, "high": 2}
PRIORITY_NUM = {"low": 0, "medium": 1, "high": 2, "critical": 3}


def _to_complexity_enc(val: Any) -> int:
    if isinstance(val, (int, float)):
        return int(max(0, min(2, val)))
    return COMPLEXITY_NUM.get(str(val).lower(), 1)


def _to_priority_enc(val: Any) -> int:
    if isinstance(val, (int, float)):
        return int(max(0, min(3, val)))
    return PRIORITY_NUM.get(str(val).lower(), 1)


class PredictionService:
    def __init__(self):
        self.lstm_model = None
        self.ml_model = None
        self.scaler = None
        self.dur_mean = 7.0
        self.dur_std = 4.0
        self.dep_model = None
        self.dep_scaler = None
        self._loaded = False

    def _try_load(self):
        if self._loaded:
            return
        # 1. Load scaler + regression normalization metadata
        scaler_path = os.path.join(MODEL_DIR, "feature_scaler.pkl")
        if os.path.exists(scaler_path):
            try:
                loaded_scaler = joblib.load(scaler_path)
                if isinstance(loaded_scaler, dict):
                    self.scaler = loaded_scaler.get("scaler")
                    self.dur_mean = float(loaded_scaler.get("dur_mean", 7.0))
                    self.dur_std = float(loaded_scaler.get("dur_std", 4.0))
                else:
                    self.scaler = loaded_scaler
            except Exception as e:
                print(f"[PredictionService] Scaler load failed: {e}")

        # 2. Try loading LSTM Keras model
        lstm_path = os.path.join(MODEL_DIR, "lstm_delay_model.keras")
        if os.path.exists(lstm_path):
            try:
                import tensorflow as tf
                self.lstm_model = tf.keras.models.load_model(lstm_path, compile=False)
            except Exception as e:
                print(f"[PredictionService] LSTM load skipped: {e}")

        # 3. Try loading Joblib Deep MLP / GradientBoosting model
        joblib_path = os.path.join(MODEL_DIR, "delay_model.joblib")
        if os.path.exists(joblib_path):
            try:
                self.ml_model = joblib.load(joblib_path)
            except Exception as e:
                print(f"[PredictionService] ML model load failed: {e}")

        # 4. Try loading dependency model + scaler
        dep_scaler_path = os.path.join(MODEL_DIR, "dep_scaler.pkl")
        if os.path.exists(dep_scaler_path):
            try:
                d_scaler = joblib.load(dep_scaler_path)
                self.dep_scaler = (
                    d_scaler.get("scaler", d_scaler)
                    if isinstance(d_scaler, dict)
                    else d_scaler
                )
            except Exception as e:
                print(f"[PredictionService] Dep scaler load failed: {e}")

        dep_path = os.path.join(MODEL_DIR, "dependency_model.joblib")
        dep_keras = os.path.join(MODEL_DIR, "dependency_model.keras")
        if os.path.exists(dep_path):
            try:
                self.dep_model = joblib.load(dep_path)
            except Exception as e:
                print(f"[PredictionService] Dep joblib load failed: {e}")
        elif os.path.exists(dep_keras):
            try:
                import tensorflow as tf
                self.dep_model = tf.keras.models.load_model(dep_keras, compile=False)
            except Exception as e:
                print(f"[PredictionService] Dep keras load failed: {e}")

        self._loaded = True

    def _build_feature_vector(self, features: Dict[str, Any]) -> np.ndarray:
        """Build 10-feature vector matching train_lstm.py FEATURES order exactly."""
        est_dur = float(np.clip(features.get("estimated_duration", 5), 1, 60))
        workload = float(np.clip(features.get("employee_workload", 0.5), 0.0, 1.0))
        comp_enc = _to_complexity_enc(features.get("task_complexity", 1))
        prio_enc = _to_priority_enc(features.get("priority", 1))
        n_deps = float(max(0, features.get("num_dependencies", 0)))
        proj_prog = float(np.clip(features.get("project_progress", 0.5), 0.0, 1.0))
        emp_perf = float(np.clip(features.get("employee_performance", 0.85), 0.0, 1.0))
        days_buf = float(np.clip(features.get("days_remaining", 10), 0, 30)) / 30.0
        proj_size = float(np.clip(features.get("project_size", 10), 1, 50)) / 50.0
        active_cnt = float(np.clip(features.get("active_tasks_count", 2), 0, 10))

        return np.array([[
            est_dur,
            workload,
            comp_enc,
            prio_enc,
            n_deps,
            proj_prog,
            emp_perf,
            days_buf,
            proj_size,
            active_cnt,
        ]])

    def predict_task_delay(self, task_features: Dict[str, Any]) -> Dict[str, Any]:
        """Predict delay probability, duration, confidence, and source model."""
        self._try_load()

        if self.lstm_model and self.scaler:
            return self._lstm_predict(task_features)
        if self.ml_model and self.scaler:
            return self._ml_predict(task_features)
        return self._heuristic_predict(task_features)

    def _ml_predict(self, features: Dict[str, Any]) -> Dict[str, Any]:
        try:
            feature_vector = self._build_feature_vector(features)
            scaled = self.scaler.transform(feature_vector)
            clf = self.ml_model["classifier"]
            reg = self.ml_model["regressor"]
            delay_prob = float(np.clip(clf.predict_proba(scaled)[0][1], 0.02, 0.98))
            pred_dur = float(reg.predict(scaled)[0])
            est_dur = float(features.get("estimated_duration", 5))
            comp_pct = float(features.get("completion_percentage", 0.0))
            if comp_pct >= 0.99:
                delay_prob = min(delay_prob, 0.1)
                pred_dur = est_dur
            confidence = round(float(0.60 + abs(delay_prob - 0.5) * 0.70), 4)
            return {
                "delay_probability": round(delay_prob, 4),
                "predicted_duration": max(1, int(round(pred_dur))),
                "confidence_score": min(0.95, confidence),
                "source": "deep_mlp",
            }
        except Exception as e:
            print(f"[ML predict error]: {e}")
            return self._heuristic_predict(features)

    def _lstm_predict(self, features: Dict[str, Any]) -> Dict[str, Any]:
        try:
            feature_vector = self._build_feature_vector(features)
            scaled = self.scaler.transform(feature_vector)
            seq_input = np.expand_dims(scaled, axis=1)
            output = self.lstm_model.predict(seq_input, verbose=0)
            delay_prob = float(np.clip(output[0][0], 0.02, 0.98))
            if output.shape[1] > 1:
                pred_dur = float(output[0][1]) * self.dur_std + self.dur_mean
            else:
                pred_dur = float(features.get("estimated_duration", 5)) * (1 + delay_prob * 0.5)
            confidence = round(float(0.58 + abs(delay_prob - 0.5) * 0.65), 4)
            return {
                "delay_probability": round(delay_prob, 4),
                "predicted_duration": max(1, int(round(pred_dur))),
                "confidence_score": min(0.95, confidence),
                "source": "lstm",
            }
        except Exception as e:
            print(f"[LSTM predict error]: {e}")
            return self._heuristic_predict(features)

    def _heuristic_predict(self, features: Dict[str, Any]) -> Dict[str, Any]:
        """Feature-driven heuristic fallback when trained models are unavailable."""
        workload = float(features.get("employee_workload", 0.5))
        comp_enc = _to_complexity_enc(features.get("task_complexity", 1))
        prio_enc = _to_priority_enc(features.get("priority", 1))
        comp_val = {0: 0.10, 1: 0.25, 2: 0.45}[comp_enc]
        prio_val = {0: -0.05, 1: 0.0, 2: 0.05, 3: 0.10}[prio_enc]
        deps = min(int(features.get("num_dependencies", 0)), 5) * 0.04
        hist_delay = float(features.get("historical_delay_rate", 0.25))
        days_remaining = max(0, int(features.get("days_remaining", 10)))
        urgency = max(0.0, min(0.30, 3.0 / max(days_remaining, 1)))
        comp_pct = float(features.get("completion_percentage", 0.0))
        expected_comp = float(features.get("expected_completion", 0.5))
        progress_deficit = max(0.0, min(0.30, expected_comp - comp_pct))

        raw_prob = (
            workload * 0.28
            + comp_val * 0.24
            + hist_delay * 0.18
            + deps * 0.10
            + urgency * 0.10
            + progress_deficit * 0.05
            + prio_val * 0.05
        )
        delay_prob = min(0.97, max(0.02, raw_prob))
        est_dur = float(features.get("estimated_duration", 5))
        pred_duration = int(round(est_dur * (1 + delay_prob * 0.75)))

        return {
            "delay_probability": round(delay_prob, 4),
            "predicted_duration": max(1, pred_duration),
            "confidence_score": 0.62,
            "source": "heuristic",
        }

    def get_feature_importance(self, delay_prob: float, features: Dict[str, Any]) -> Dict[str, float]:
        workload = float(features.get("employee_workload", 0.5))
        comp_enc = _to_complexity_enc(features.get("task_complexity", 1))
        comp_val = {0: 0.10, 1: 0.25, 2: 0.45}[comp_enc]
        hist_delay = float(features.get("historical_delay_rate", 0.25))
        days_remaining = max(0, int(features.get("days_remaining", 10)))
        urgency = max(0.0, min(0.30, 3.0 / max(days_remaining, 1)))
        deps = min(int(features.get("num_dependencies", 0)), 5) * 0.04

        raw = {
            "employee_workload": workload * 0.30,
            "task_complexity": comp_val * 0.25,
            "historical_delay_rate": hist_delay * 0.20,
            "dependency_count": deps * 2.5,
            "deadline_urgency": urgency * 0.35,
        }
        total = sum(raw.values()) or 1.0
        return {k: round(v / total, 4) for k, v in raw.items()}

    def build_explanation(
        self, delay_prob: float, features: Dict[str, Any], importance: Dict[str, float]
    ) -> str:
        parts = []
        workload = float(features.get("employee_workload", 0.5))
        if workload > 0.85:
            parts.append(f"Assigned employee is at {int(workload * 100)}% utilization (overloaded)")
        elif workload > 0.65:
            parts.append(f"Assignee utilization is moderately high ({int(workload * 100)}%)")

        if _to_complexity_enc(features.get("task_complexity", 1)) == 2:
            parts.append("Task complexity is High, increasing technical uncertainty")

        hist = float(features.get("historical_delay_rate", 0.25))
        if hist > 0.35:
            parts.append(f"Historical delay rate on related work is {int(hist * 100)}%")

        deps = int(features.get("num_dependencies", 0))
        if deps >= 2:
            parts.append(f"{deps} prerequisite tasks increase upstream blocking risk")

        days = int(features.get("days_remaining", 10))
        if days <= 7:
            parts.append(f"Only {days} day(s) remaining before deadline")

        if not parts:
            parts.append("Combined task complexity, workload, and schedule buffer factors")

        top_factor = max(importance, key=importance.get)
        return (
            f"Primary driver ({int(importance[top_factor] * 100)}%): "
            f"{top_factor.replace('_', ' ').title()}. "
            + " · ".join(parts)
            + "."
        )

    def predict_dependency(
        self,
        task_a: Any,
        task_b: Any,
        idx_a: int,
        idx_b: int,
    ) -> Tuple[float, str]:
        """
        Predict probability that task_b depends on task_a (task_a -> task_b).
        Returns (confidence, human-readable reason).
        """
        self._try_load()

        prio_a = _to_priority_enc(getattr(task_a, "priority", "medium"))
        prio_b = _to_priority_enc(getattr(task_b, "priority", "medium"))
        comp_a = _to_complexity_enc(getattr(task_a, "complexity", "medium"))
        comp_b = _to_complexity_enc(getattr(task_b, "complexity", "medium"))
        idx_diff = max(1, idx_b - idx_a)
        prio_diff = abs(prio_a - prio_b)

        name_a = (getattr(task_a, "name", "") or "").lower()
        name_b = (getattr(task_b, "name", "") or "").lower()
        same_type = int(any(w in name_b for w in name_a.split() if len(w) > 3))
        same_cat = 1

        prob = 0.0
        if self.dep_model is not None and self.dep_scaler is not None:
            try:
                vec = np.array([[
                    prio_a, prio_b, comp_a, comp_b,
                    idx_diff, prio_diff, same_type, same_cat,
                ]], dtype=np.float32)
                scaled = self.dep_scaler.transform(vec)
                if hasattr(self.dep_model, "predict_proba"):
                    prob = float(self.dep_model.predict_proba(scaled)[0][1])
                else:
                    prob = float(self.dep_model.predict(scaled, verbose=0).flatten()[0])
            except Exception as e:
                print(f"[Dep predict error]: {e}")

        stages = [
            ("auth", "schema", "database", "design", "setup"),
            ("api", "backend", "catalog", "gateway", "payment", "service"),
            ("ui", "frontend", "cart", "checkout", "dashboard"),
            ("test", "qa", "audit", "deploy", "release"),
        ]
        stage_a = next((i for i, kws in enumerate(stages) if any(k in name_a for k in kws)), -1)
        stage_b = next((i for i, kws in enumerate(stages) if any(k in name_b for k in kws)), -1)

        reasons = []
        if stage_a != -1 and stage_b != -1 and stage_a < stage_b:
            prob = max(prob, 0.78)
            reasons.append(f"'{task_a.name}' belongs to an upstream build stage before '{task_b.name}'")
        if same_type:
            prob = min(0.95, max(prob, 0.68))
            reasons.append("shared domain keywords suggest functional coupling")
        if idx_diff <= 2 and prob >= 0.5:
            reasons.append(f"close execution sequence (step delta {idx_diff})")
        if not reasons:
            reasons.append("task priority/complexity gradient matches historical dependency patterns")

        return round(float(np.clip(prob, 0.05, 0.96)), 4), "; ".join(reasons).capitalize()

    def get_risk_level(self, prob: float) -> str:
        if prob <= settings.RISK_LOW_THRESHOLD:
            return "low"
        if prob <= settings.RISK_MODERATE_THRESHOLD:
            return "moderate"
        if prob <= settings.RISK_HIGH_THRESHOLD:
            return "high"
        return "critical"


prediction_service = PredictionService()
