import React, { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Bot, Send, User, Sparkles, AlertCircle, CheckCircle2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Input';
import { assistantApi, projectsApi, employeesApi, getApiErrorMessage } from '../../services/api';
import type { Project } from '../../types';

interface SuggestedAction {
  id: string;
  type: string;
  title: string;
  reason: string;
  payload: { task_id: string; to_employee_id: string };
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  suggested_actions?: SuggestedAction[];
  timestamp: Date;
}

const suggestedQuestions = [
  'What should my team focus on today?',
  'Which tasks have the highest delay risk?',
  'Who is overloaded and how should we reassign tasks?',
  'What tasks are on the critical path?',
  'Why might this project fall behind schedule?',
  'How can we reduce project delay risk?',
];

export function AIInsightsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [messages, setMessages] = useState<Message[]>([
    {
      id: '0',
      role: 'assistant',
      content: `Hello! I'm your TASKWEAVER AI Copilot, grounded directly in your live database, Critical Path schedule, and ML delay predictions.\n\nSelect a project above and ask about delay risks, overloaded team members, critical-path blockers, or natural-language reassignment proposals.`,
      timestamp: new Date(),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    projectsApi.list({ page_size: 100 }).then(r => {
      const items: Project[] = r.data?.items || [];
      setProjects(items);
      if (items[0]) setSelectedProjectId(items[0].id);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const sendMessage = async (text: string) => {
    if (!text.trim() || loading) return;

    const userMsg: Message = { id: Date.now().toString(), role: 'user', content: text, timestamp: new Date() };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await assistantApi.chat(text, selectedProjectId ? { project_id: selectedProjectId } : undefined);
      const assistantMsg: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: res.data.response,
        sources: res.data.sources || [],
        suggested_actions: res.data.suggested_actions || [],
        timestamp: new Date(),
      };
      setMessages(prev => [...prev, assistantMsg]);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'AI Assistant request failed'));
    } finally {
      setLoading(false);
    }
  };

  const handleApproveAction = async (msgId: string, act: SuggestedAction) => {
    try {
      await employeesApi.applyRecommendation(act.payload.task_id, act.payload.to_employee_id);
      toast.success(`Approved & executed: ${act.title}`);
      setMessages(prev =>
        prev.map(m =>
          m.id === msgId
            ? { ...m, suggested_actions: (m.suggested_actions || []).filter(a => a.id !== act.id) }
            : m
        )
      );
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Manager approval required to execute action'));
    }
  };

  const formatContent = (content: string) =>
    content.split('\n').map((line, i) => {
      if (line.startsWith('**') && line.endsWith('**')) {
        return <p key={i} className="font-semibold text-slate-900 mt-2">{line.slice(2, -2)}</p>;
      }
      if (line.startsWith('- ') || line.startsWith('* ') || line.startsWith('• ')) {
        return <li key={i} className="ml-4 text-slate-700">{line.slice(2)}</li>;
      }
      if (line.match(/^\d+\./)) {
        return <li key={i} className="ml-4 text-slate-700">{line}</li>;
      }
      if (line.startsWith('#')) {
        return <p key={i} className="font-bold text-indigo-700 mt-2">{line.replace(/^#+\s/, '')}</p>;
      }
      if (line.trim() === '') return <br key={i} />;
      const parts = line.split(/\*\*(.*?)\*\*/g);
      return (
        <p key={i} className="text-slate-700">
          {parts.map((part, j) => j % 2 === 1 ? <strong key={j} className="text-slate-900 font-bold">{part}</strong> : part)}
        </p>
      );
    });

  return (
    <div className="space-y-6 h-full">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">AI Project Copilot</h1>
          <p className="text-sm text-slate-500 mt-1">Context-aware assistant grounded on live DB records, CPM & ML delay intelligence</p>
        </div>
        <div className="flex items-center gap-3">
          <Select
            value={selectedProjectId}
            onChange={e => setSelectedProjectId(e.target.value)}
            className="w-60"
            options={projects.map(p => ({ value: p.id, label: `Focus: ${p.name}` }))}
          />
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-indigo-50 border border-indigo-200 rounded-xl">
            <Sparkles size={14} className="text-indigo-600" />
            <span className="text-xs text-indigo-700 font-medium">Live DB Grounded</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6" style={{ height: 'calc(100vh - 260px)', minHeight: 480 }}>
        <div className="lg:col-span-3 bg-white border border-slate-200 rounded-2xl flex flex-col overflow-hidden shadow-xs">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.map((msg) => (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'assistant' && (
                  <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-sky-500 flex items-center justify-center flex-shrink-0 mt-1 shadow-xs">
                    <Bot size={15} className="text-white" />
                  </div>
                )}
                <div
                  className={`max-w-[82%] rounded-2xl px-4 py-3 ${
                    msg.role === 'user'
                      ? 'bg-indigo-600 text-white rounded-tr-sm shadow-xs'
                      : 'bg-slate-50 border border-slate-200 rounded-tl-sm text-slate-800'
                  }`}
                >
                  {msg.role === 'assistant' ? (
                    <div className="text-sm space-y-0.5">{formatContent(msg.content)}</div>
                  ) : (
                    <p className="text-sm">{msg.content}</p>
                  )}

                  {/* Manager-Approval Action Proposals */}
                  {(msg.suggested_actions || []).map(act => (
                    <div key={act.id} className="mt-3 p-3 bg-white border border-indigo-200 rounded-xl text-xs space-y-2">
                      <p className="font-bold text-indigo-900">Proposed Action (Approval Required): {act.title}</p>
                      <p className="text-slate-600">{act.reason}</p>
                      <div className="flex gap-2">
                        <Button size="sm" variant="success" icon={<CheckCircle2 size={12} />} onClick={() => handleApproveAction(msg.id, act)}>
                          Approve & Execute
                        </Button>
                      </div>
                    </div>
                  ))}

                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-2 pt-1.5 border-t border-slate-200/70 flex flex-wrap gap-1.5">
                      {msg.sources.map(s => (
                        <span key={s} className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-500">{s}</span>
                      ))}
                    </div>
                  )}
                </div>
                {msg.role === 'user' && (
                  <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center flex-shrink-0 mt-1 text-slate-600">
                    <User size={15} />
                  </div>
                )}
              </motion.div>
            ))}
            {loading && (
              <div className="flex gap-3">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-sky-500 flex items-center justify-center">
                  <Bot size={15} className="text-white" />
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-xs text-slate-500">
                  Querying live database & CPM schedule...
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <div className="p-4 border-t border-slate-200 bg-white">
            <div className="flex gap-2">
              <input
                type="text"
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && sendMessage(input)}
                placeholder="Ask about delays, critical path, overloaded members, or request a reassignment plan..."
                className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-indigo-600"
              />
              <Button onClick={() => sendMessage(input)} disabled={!input.trim() || loading} icon={<Send size={16} />}>
                Send
              </Button>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <Card padding="sm">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">Suggested Prompts</p>
            <div className="space-y-2">
              {suggestedQuestions.map((q) => (
                <button
                  key={q}
                  onClick={() => sendMessage(q)}
                  className="w-full text-left text-xs text-slate-600 hover:text-indigo-700 p-2.5 rounded-lg hover:bg-indigo-50 transition-all border border-transparent hover:border-indigo-100 font-medium"
                >
                  {q}
                </button>
              ))}
            </div>
          </Card>

          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
            <div className="flex items-start gap-2">
              <AlertCircle size={14} className="text-amber-600 mt-0.5 flex-shrink-0" />
              <p className="text-[10px] text-slate-700 font-medium leading-relaxed">
                Copilot separates live database facts from AI recommendations and never alters project data without manager approval.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
