"""
Project completion forecasting and delay propagation using NetworkX critical path analysis.
"""
import networkx as nx
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Any

from app.models.models import Task


def _enum_str(val) -> str:
    return val.value if hasattr(val, "value") else str(val or "")


def _naive(dt: Optional[datetime]) -> datetime:
    if dt is None:
        return datetime.now(timezone.utc).replace(tzinfo=None)
    return dt.replace(tzinfo=None) if dt.tzinfo else dt


class CriticalPathAnalyzer:
    """
    Implements PERT/CPM critical path analysis.
    Considers approved task dependencies, predicted durations, and parallel execution.
    """

    def build_graph(self, tasks: List[Any], extra_edges: Optional[List[tuple]] = None) -> nx.DiGraph:
        G = nx.DiGraph()
        task_map = {t.id: t for t in tasks}

        for t in tasks:
            status_val = _enum_str(t.status)
            if status_val == "completed":
                duration = 0
            else:
                duration = int(t.predicted_duration or t.estimated_duration or 5)
                duration = max(1, duration)
            G.add_node(
                t.id,
                name=t.name,
                duration=duration,
                status=status_val,
                completion=float(t.completion_percentage or 0.0),
            )

        for t in tasks:
            prereqs = t.prerequisite_tasks or []
            for dep_id in prereqs:
                if dep_id in task_map and dep_id != t.id:
                    G.add_edge(dep_id, t.id)

        if extra_edges:
            for src, dst in extra_edges:
                if src in task_map and dst in task_map and src != dst:
                    G.add_edge(src, dst)

        return G

    def detect_cycle(self, G: nx.DiGraph) -> Optional[List[str]]:
        """Return list of task IDs forming a cycle if one exists, else None."""
        try:
            cycle = nx.find_cycle(G, orientation="original")
            return [edge[0] for edge in cycle]
        except nx.NetworkXNoCycle:
            return None

    def would_create_cycle(
        self,
        tasks: List[Any],
        task_id: str,
        depends_on_task_id: str,
        extra_edges: Optional[List[tuple]] = None,
    ) -> bool:
        """Check whether adding dependency depends_on_task_id -> task_id creates a cycle."""
        if task_id == depends_on_task_id:
            return True
        G = self.build_graph(tasks, extra_edges=extra_edges)
        G.add_edge(depends_on_task_id, task_id)
        return self.detect_cycle(G) is not None

    def compute_schedule(self, G: nx.DiGraph) -> Dict[str, Dict[str, Any]]:
        """Forward and backward CPM pass returning ES, EF, LS, LF, Total Float, Free Float."""
        if not G.nodes():
            return {}

        cycle = self.detect_cycle(G)
        if cycle:
            raise ValueError(f"Circular dependency detected involving tasks: {', '.join(cycle)}")

        topo_order = list(nx.topological_sort(G))
        schedule: Dict[str, Dict[str, Any]] = {}

        # Forward pass
        for node in topo_order:
            duration = G.nodes[node].get("duration", 5)
            preds = list(G.predecessors(node))
            es = max((schedule[p]["ef"] for p in preds if p in schedule), default=0)
            ef = es + duration
            schedule[node] = {"es": es, "ef": ef, "duration": duration}

        project_end = max((v["ef"] for v in schedule.values()), default=0)

        # Backward pass
        for node in reversed(topo_order):
            duration = G.nodes[node].get("duration", 5)
            succs = list(G.successors(node))
            lf = min((schedule[s]["ls"] for s in succs if s in schedule), default=project_end)
            ls = lf - duration
            tf = round(ls - schedule[node]["es"], 4)
            if succs:
                min_succ_es = min(schedule[s]["es"] for s in succs)
                ff = round(max(0.0, min_succ_es - schedule[node]["ef"]), 4)
            else:
                ff = round(max(0.0, project_end - schedule[node]["ef"]), 4)

            schedule[node].update({
                "ls": ls,
                "lf": lf,
                "total_float": tf,
                "free_float": ff,
                "is_critical": abs(tf) < 0.01 and duration > 0,
            })

        return schedule

    def compute_earliest_times(self, G: nx.DiGraph) -> Dict[str, Dict]:
        schedule = self.compute_schedule(G)
        return {k: {"es": v["es"], "ef": v["ef"]} for k, v in schedule.items()}

    def compute_latest_times(self, G: nx.DiGraph, earliest: Dict) -> Dict[str, Dict]:
        schedule = self.compute_schedule(G)
        return {k: {"ls": v["ls"], "lf": v["lf"]} for k, v in schedule.items()}

    def get_critical_path(
        self, tasks: List[Any], extra_edges: Optional[List[tuple]] = None
    ) -> List[str]:
        G = self.build_graph(tasks, extra_edges=extra_edges)
        if not G.nodes():
            return []
        try:
            schedule = self.compute_schedule(G)
            return [nid for nid, m in schedule.items() if m.get("is_critical")]
        except ValueError:
            return []

    def forecast_completion(
        self,
        tasks: List[Any],
        project_start: Optional[datetime] = None,
        extra_edges: Optional[List[tuple]] = None,
    ) -> Dict[str, Any]:
        """
        Compute predicted project completion date and full CPM schedule.
        Accounts for parallel execution, completed tasks (0 remaining duration), and predicted durations.
        """
        if not tasks:
            return {
                "predicted_completion_date": _naive(project_start),
                "predicted_days_remaining": 0,
                "critical_path_task_ids": [],
                "critical_path_length": 0,
                "parallel_efficiency": 1.0,
                "schedule": {},
                "has_cycle": False,
            }

        G = self.build_graph(tasks, extra_edges=extra_edges)
        cycle = self.detect_cycle(G)
        if cycle:
            return {
                "predicted_completion_date": _naive(project_start),
                "predicted_days_remaining": 0,
                "critical_path_task_ids": [],
                "critical_path_length": 0,
                "parallel_efficiency": 1.0,
                "schedule": {},
                "has_cycle": True,
                "cycle_nodes": cycle,
            }

        schedule = self.compute_schedule(G)
        critical_ids = [nid for nid, m in schedule.items() if m.get("is_critical")]
        total_days = max((m["ef"] for m in schedule.values()), default=0)
        start = _naive(project_start)
        predicted_date = start + timedelta(days=int(total_days))

        return {
            "predicted_completion_date": predicted_date,
            "predicted_days_remaining": int(total_days),
            "critical_path_task_ids": critical_ids,
            "critical_path_length": len(critical_ids),
            "parallel_efficiency": self._parallel_efficiency(G, total_days),
            "schedule": schedule,
            "has_cycle": False,
        }

    def _parallel_efficiency(self, G: nx.DiGraph, total_days: int) -> float:
        if not G.nodes() or total_days == 0:
            return 1.0
        sum_durations = sum(G.nodes[n].get("duration", 0) for n in G.nodes())
        return round(sum_durations / max(total_days, 1), 2)

    def simulate_delay(
        self,
        tasks: List[Any],
        delayed_task_id: str,
        additional_days: int,
        project_start: Optional[datetime] = None,
        extra_edges: Optional[List[tuple]] = None,
    ) -> Dict[str, Any]:
        """
        Simulate a delay on a specific task and return accurate per-task CPM date impacts.
        """
        start = _naive(project_start)
        original = self.forecast_completion(tasks, start, extra_edges=extra_edges)
        if original.get("has_cycle"):
            raise ValueError(f"Circular dependency detected: {original.get('cycle_nodes')}")

        class _TaskProxy:
            def __init__(self, orig: Any, extra: int = 0):
                self.id = orig.id
                self.name = orig.name
                self.status = "in_progress" if orig.id == delayed_task_id and _enum_str(orig.status) == "completed" else orig.status
                self.completion_percentage = orig.completion_percentage
                self.prerequisite_tasks = list(orig.prerequisite_tasks or [])
                base_dur = int(orig.predicted_duration or orig.estimated_duration or 5)
                self.estimated_duration = int(orig.estimated_duration or 5) + extra
                self.predicted_duration = max(1, base_dur + extra)

        modified_tasks = [
            _TaskProxy(t, additional_days if t.id == delayed_task_id else 0)
            for t in tasks
        ]
        simulated = self.forecast_completion(modified_tasks, start, extra_edges=extra_edges)

        orig_days = original["predicted_days_remaining"]
        sim_days = simulated["predicted_days_remaining"]
        delay_impact = sim_days - orig_days

        orig_sched = original["schedule"]
        sim_sched = simulated["schedule"]

        G = self.build_graph(tasks, extra_edges=extra_edges)
        descendants = set(nx.descendants(G, delayed_task_id)) if delayed_task_id in G else set()
        # Shortest topological hop depth from delayed_task_id
        depths = {delayed_task_id: 0}
        if delayed_task_id in G:
            try:
                depths = nx.single_source_shortest_path_length(G, delayed_task_id)
            except Exception:
                pass

        affected_tasks = []
        for t in tasks:
            if t.id == delayed_task_id or t.id in descendants:
                o_ef = orig_sched.get(t.id, {}).get("ef", 0)
                n_ef = sim_sched.get(t.id, {}).get("ef", o_ef)
                n_es = sim_sched.get(t.id, {}).get("es", 0)
                shift = int(max(0, round(n_ef - o_ef)))
                if shift > 0 or t.id == delayed_task_id:
                    orig_end_dt = start + timedelta(days=int(o_ef))
                    new_end_dt = start + timedelta(days=int(n_ef))
                    new_start_dt = start + timedelta(days=int(n_es))
                    is_crit = bool(sim_sched.get(t.id, {}).get("is_critical", False))
                    affected_tasks.append({
                        "task_id": t.id,
                        "task_name": t.name,
                        "original_end_date": orig_end_dt.strftime("%Y-%m-%d"),
                        "new_start_date": new_start_dt.strftime("%Y-%m-%d"),
                        "new_end_date": new_end_dt.strftime("%Y-%m-%d"),
                        "delay_days": shift,
                        "is_critical": is_crit,
                        "depth": int(depths.get(t.id, 1)),
                    })

        affected_tasks.sort(key=lambda x: (x["depth"], -x["delay_days"]))

        return {
            "original_days": orig_days,
            "simulated_days": sim_days,
            "original_completion_date": original["predicted_completion_date"],
            "simulated_completion_date": simulated["predicted_completion_date"],
            "total_delay": delay_impact,
            "affected_task_ids": [a["task_id"] for a in affected_tasks],
            "affected_tasks": affected_tasks,
            "original_critical_path": original["critical_path_task_ids"],
            "simulated_critical_path": simulated["critical_path_task_ids"],
            "critical_path_changed": set(simulated["critical_path_task_ids"]) != set(original["critical_path_task_ids"]),
        }


critical_path_analyzer = CriticalPathAnalyzer()
