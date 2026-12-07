import React, { useEffect, useState } from 'react';
import { Users, Building2, Plus, Shield, UserPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { Card, CardHeader } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Badge } from '../../components/ui/Badge';
import { organizationsApi, employeesApi, getApiErrorMessage } from '../../services/api';
import type { Employee } from '../../types';

export function TeamsPage() {
  const [org, setOrg] = useState<any>(null);
  const [teams, setTeams] = useState<any[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [teamModal, setTeamModal] = useState(false);
  const [memberModalTeamId, setMemberModalTeamId] = useState<string | null>(null);
  const [teamForm, setTeamForm] = useState({ name: '', description: '', lead_id: '' });
  const [selectedEmpId, setSelectedEmpId] = useState('');
  const [selectedRole, setSelectedRole] = useState('member');

  const loadAll = async () => {
    try {
      const [orgRes, teamRes, empRes, usrRes] = await Promise.all([
        organizationsApi.me(),
        organizationsApi.teams(),
        employeesApi.list(),
        organizationsApi.users(),
      ]);
      setOrg(orgRes.data);
      setTeams(teamRes.data || []);
      setEmployees(empRes.data || []);
      setUsers(usrRes.data || []);
      if (empRes.data?.[0]) setSelectedEmpId(empRes.data[0].id);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to load organization & teams'));
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleCreateTeam = async () => {
    if (!teamForm.name.trim()) { toast.error('Team name is required'); return; }
    try {
      await organizationsApi.createTeam(teamForm);
      toast.success('Team created!');
      setTeamModal(false);
      setTeamForm({ name: '', description: '', lead_id: '' });
      await loadAll();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Only managers/admins can create teams'));
    }
  };

  const handleAddMember = async () => {
    if (!memberModalTeamId || !selectedEmpId) return;
    try {
      await organizationsApi.addTeamMember(memberModalTeamId, selectedEmpId, selectedRole);
      toast.success('Member added to team!');
      setMemberModalTeamId(null);
      await loadAll();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to add member'));
    }
  };

  const handleRoleChange = async (userId: string, role: string) => {
    try {
      await organizationsApi.updateUserRole(userId, role);
      toast.success(`Updated role to ${role}`);
      await loadAll();
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to update user role'));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Teams & Organization</h1>
          <p className="text-sm text-slate-500 mt-1">
            {org ? `${org.name} (${org.slug})` : 'Workspace'} · Manage squads, leads, and role-based permissions
          </p>
        </div>
        <Button icon={<Plus size={16} />} onClick={() => setTeamModal(true)}>New Team</Button>
      </div>

      {/* Organization Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
              <Building2 size={18} />
            </div>
            <div>
              <p className="text-xs text-slate-500">Organization</p>
              <p className="text-sm font-bold text-slate-900">{org?.name || 'TaskWeaver Engineering'}</p>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600">
              <Users size={18} />
            </div>
            <div>
              <p className="text-xs text-slate-500">Active Teams</p>
              <p className="text-sm font-bold text-slate-900">{teams.length} Teams · {employees.length} Engineers</p>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
              <Shield size={18} />
            </div>
            <div>
              <p className="text-xs text-slate-500">Registered Accounts</p>
              <p className="text-sm font-bold text-slate-900">{users.length} Users</p>
            </div>
          </div>
        </Card>
      </div>

      {/* Teams Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {teams.map(team => (
          <Card key={team.id}>
            <CardHeader
              title={team.name}
              subtitle={team.description || 'Delivery squad'}
              action={
                <Button size="sm" variant="outline" icon={<UserPlus size={14} />} onClick={() => setMemberModalTeamId(team.id)}>
                  Add Member
                </Button>
              }
            />
            {team.lead_name && (
              <p className="text-xs text-indigo-700 font-semibold mb-3">Team Lead: {team.lead_name}</p>
            )}
            <div className="space-y-2">
              {(team.members || []).map((m: any) => (
                <div key={m.id} className="flex items-center justify-between p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                  <div>
                    <span className="font-semibold text-slate-900">{m.name}</span>
                    <span className="text-slate-500 ml-2">{m.department}</span>
                  </div>
                  <Badge variant={m.role === 'team_leader' ? 'primary' : 'ghost'}>
                    {m.role.replace('_', ' ')}
                  </Badge>
                </div>
              ))}
              {(!team.members || team.members.length === 0) && (
                <p className="text-xs text-slate-400 text-center py-4">No members assigned yet.</p>
              )}
            </div>
          </Card>
        ))}
      </div>

      {/* RBAC Users Table */}
      <Card>
        <CardHeader title="Workspace Users & Role Permissions" subtitle="Role-based access control (Admin / Manager / Member)" icon={<Shield size={16} />} />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2.5 px-3">Name</th>
                <th className="py-2.5 px-3">Email</th>
                <th className="py-2.5 px-3">Role</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} className="border-b border-slate-100">
                  <td className="py-2.5 px-3 font-semibold text-slate-900">{u.name}</td>
                  <td className="py-2.5 px-3 text-slate-600">{u.email}</td>
                  <td className="py-2.5 px-3">
                    <Select
                      value={u.role}
                      onChange={e => handleRoleChange(u.id, e.target.value)}
                      className="w-36"
                      options={[
                        { value: 'admin', label: 'Admin' },
                        { value: 'manager', label: 'Manager' },
                        { value: 'member', label: 'Member' },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal isOpen={teamModal} onClose={() => setTeamModal(false)} title="Create Team" size="md"
        footer={<><Button variant="ghost" onClick={() => setTeamModal(false)}>Cancel</Button><Button onClick={handleCreateTeam}>Create Team</Button></>}>
        <div className="space-y-4">
          <Input label="Team Name *" value={teamForm.name} onChange={e => setTeamForm(f => ({ ...f, name: e.target.value }))} placeholder="E.g. Backend Core Squad" />
          <Input label="Description" value={teamForm.description} onChange={e => setTeamForm(f => ({ ...f, description: e.target.value }))} placeholder="Squad focus..." />
          <Select
            label="Team Lead"
            value={teamForm.lead_id}
            onChange={e => setTeamForm(f => ({ ...f, lead_id: e.target.value }))}
            options={[{ value: '', label: 'Select lead...' }, ...employees.map(e => ({ value: e.id, label: e.name }))]}
          />
        </div>
      </Modal>

      <Modal isOpen={!!memberModalTeamId} onClose={() => setMemberModalTeamId(null)} title="Add Team Member" size="md"
        footer={<><Button variant="ghost" onClick={() => setMemberModalTeamId(null)}>Cancel</Button><Button onClick={handleAddMember}>Add Member</Button></>}>
        <div className="space-y-4">
          <Select
            label="Employee"
            value={selectedEmpId}
            onChange={e => setSelectedEmpId(e.target.value)}
            options={employees.map(e => ({ value: e.id, label: `${e.name} (${e.role})` }))}
          />
          <Select
            label="Team Role"
            value={selectedRole}
            onChange={e => setSelectedRole(e.target.value)}
            options={[{ value: 'member', label: 'Team Member' }, { value: 'team_leader', label: 'Team Leader' }]}
          />
        </div>
      </Modal>
    </div>
  );
}
