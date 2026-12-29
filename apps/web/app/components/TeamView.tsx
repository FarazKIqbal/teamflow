"use client";
import { useState, useEffect } from "react";
import { api, Member, Invite } from "../../lib/api";
import { Users, Mail, ChevronDown, Trash2, UserPlus, Loader2, X, AlertCircle, CheckCircle } from "lucide-react";

interface TeamViewProps {
  canManage: boolean;
  workspaceId: string;
  token: string;
  onNotice: (msg: string) => void;
}

const roleOptions = ["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const;
const inviteRoleOptions = ["ADMIN", "MEMBER", "VIEWER"] as const;

export function TeamView({ canManage, workspaceId, token, onNotice }: TeamViewProps) {
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<typeof inviteRoleOptions[number]>("MEMBER");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [roleUpdating, setRoleUpdating] = useState<string | null>(null);

  useEffect(() => {
    void loadMembers();
    if (canManage) void loadInvites();
  }, [workspaceId,token,canManage]);

  async function loadMembers() {
    try {
      const data = await api<Member[]>(`/api/workspaces/${workspaceId}/members`, token);
      setMembers(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  async function loadInvites() {
    try {
      const data = await api<Invite[]>(`/api/workspaces/${workspaceId}/invites`, token);
      setInvites(data);
    } catch (e) {
      console.error(e);
    }
  }

  async function changeRole(memberId: string, newRole: string) {
    setRoleUpdating(memberId);
    try {
      await api(`/api/workspaces/${workspaceId}/members/${memberId}`, token, {
        method: "PATCH",
        body: JSON.stringify({ role: newRole })
      });
      setMembers(prev => prev.map(m => m.id === memberId ? { ...m, role: newRole } : m));
    } catch (e: any) {
      onNotice(e.message ?? "Failed to change role");
      loadMembers();
    } finally {
      setRoleUpdating(null);
    }
  }

  async function removeMember(memberId: string) {
    if (!confirm("Remove this member from the workspace?")) return;
    try {
      await api(`/api/workspaces/${workspaceId}/members/${memberId}`, token, { method: "DELETE" });
      setMembers(prev => prev.filter(m => m.id !== memberId));
    } catch (e: any) {
      onNotice(e.message ?? "Failed to remove member");
    }
  }

  async function createInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviteBusy(true);
    try {
      await api(`/api/workspaces/${workspaceId}/invites`, token, {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail, role: inviteRole })
      });
      setInviteEmail("");
      onNotice("Invite sent!");
      loadInvites();
    } catch (e: any) {
      onNotice(e.message ?? "Failed to send invite");
    } finally {
      setInviteBusy(false);
    }
  }

  async function resendInvite(inviteId: string) {
    try {
      await api(`/api/workspaces/${workspaceId}/invites/${inviteId}/resend`, token, { method: "POST" });
      onNotice("Invite resent!");
      loadInvites();
    } catch (e: any) {
      onNotice(e.message ?? "Failed to resend invite");
    }
  }

  async function revokeInvite(inviteId: string) {
    if (!window.confirm("Revoke this invite?")) return;
    try {
      await api(`/api/workspaces/${workspaceId}/invites/${inviteId}`, token, { method: "DELETE" });
      onNotice("Invite revoked");
      loadInvites();
    } catch (e: any) {
      onNotice(e.message ?? "Failed to revoke invite");
    }
  }

  return (
    <div className="team-view">
      <div className="view-header">
        <h2 className="text-xl font-semibold">Team</h2>
        <p className="text-sm text-slate-500">Manage workspace members and invitations</p>
      </div>

      {loading && <div className="loading">Loading team…</div>}

      <div className="card">
        <div className="card-header">
          <h3><Users size={18} /> Members ({members.length})</h3>
        </div>
        <div className="members-table">
          <table>
            <thead>
              <tr>
                <th>Member</th>
                <th>Role</th>
                <th>Joined</th>
                <th style={{width: 100}}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {members.map(m => (
                <tr key={m.id}>
                  <td>
                    <div className="member-cell">
                      <div className="avatar">{m.user.name.split(" ").map(n => n[0]).join("").slice(0, 2).toUpperCase()}</div>
                      <div>
                        <span className="member-name">{m.user.name}</span>
                        <span className="member-email">{m.user.email}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <select
                      value={m.role}
                      onChange={e => changeRole(m.id, e.target.value)}
                      disabled={!canManage || roleUpdating === m.id}
                    >
                      {roleOptions.map(r => <option key={r} value={r}>{r}</option>)}
                    </select>
                    {roleUpdating === m.id && <Loader2 size={14} className="loading-spinner" />}
                  </td>
                  <td>{new Date(m.joinedAt).toLocaleDateString()}</td>
                  <td>
                    <button
                      className="icon-btn danger"
                      onClick={() => removeMember(m.id)}
                      disabled={!canManage || roleUpdating === m.id}
                      title="Remove member"
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
              {members.length === 0 && (
                <tr>
                  <td colSpan={4} className="empty-row">No members yet</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {canManage && <div className="card">
        <div className="card-header">
          <h3><UserPlus size={18} /> Invite Members</h3>
        </div>
        <form onSubmit={createInvite} className="invite-form">
          <div className="form-row">
            <input
              type="email"
              value={inviteEmail}
              onChange={e => setInviteEmail(e.target.value)}
              placeholder="Email address"
              required
            />
            <select value={inviteRole} onChange={e => setInviteRole(e.target.value as typeof inviteRoleOptions[number])}>
              {inviteRoleOptions.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <button type="submit" className="primary" disabled={inviteBusy}>
              {inviteBusy ? <Loader2 size={16} /> : "Send Invite"}
            </button>
          </div>
        </form>

        {invites.length > 0 && (
          <div className="invites-list">
            <h4>Pending Invites ({invites.length})</h4>
            <table>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Expires</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {invites.map(inv => (
                  <tr key={inv.id}>
                    <td>{inv.email}</td>
                    <td>{inv.role}</td>
                    <td>{new Date(inv.expiresAt).toLocaleDateString()}</td>
                    <td>
                      <button className="icon-btn secondary" onClick={() => resendInvite(inv.id)} title="Resend">
                        <Mail size={16} />
                      </button>
                      <button className="icon-btn danger" onClick={() => revokeInvite(inv.id)} title="Revoke">
                        <X size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>}
    </div>
  );
}