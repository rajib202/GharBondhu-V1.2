import React, { useMemo, useState } from 'react';
import { Edit2, Plus, Search, ShieldCheck, Trash2, UserCheck, UserX } from 'lucide-react';
import type { CityAdminRecord, CityRecord } from '../../shared/types.ts';
import { apiFetch, formatDateShort } from '../../lib/api.ts';
import {
  Button,
  DataTableShell,
  EmptyState,
  FormField,
  KpiMetricCard,
  Modal,
  NoticeBanner,
  StatusLabel,
  SurfaceCard,
  inputClassName,
  selectClassName,
} from '../ui/index.ts';

interface AdminCityAdminsTabProps {
  cityAdmins: CityAdminRecord[];
  cities: CityRecord[];
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}

export const AdminCityAdminsTab: React.FC<AdminCityAdminsTabProps> = ({
  cityAdmins,
  cities,
  onRefresh,
  onNotify,
  onError,
}) => {
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Create form state
  const [createOpen, setCreateOpen] = useState(false);
  const [caName, setCaName] = useState('');
  const [caEmail, setCaEmail] = useState('');
  const [caPhone, setCaPhone] = useState('');
  const [caPassword, setCaPassword] = useState('');
  const [caCityId, setCaCityId] = useState<string>(String(cities[0]?.id || '1'));
  const [caCommissionRate, setCaCommissionRate] = useState('');
  const [caApprove, setCaApprove] = useState(true);
  const [caPricing, setCaPricing] = useState(false);
  const [caComplaints, setCaComplaints] = useState(true);
  const [creating, setCreating] = useState(false);

  // Edit modal state (only fields supported by PUT /api/admin/city-admins/:id)
  const [editing, setEditing] = useState<CityAdminRecord | null>(null);
  const [editCityId, setEditCityId] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editRate, setEditRate] = useState('');
  const [editApprove, setEditApprove] = useState(true);
  const [editPricing, setEditPricing] = useState(false);
  const [editComplaints, setEditComplaints] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<CityAdminRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cityAdmins.filter((ca) => {
      if (cityFilter !== 'all' && String(ca.cityId) !== cityFilter) return false;
      if (statusFilter === 'active' && !ca.isActive) return false;
      if (statusFilter === 'inactive' && ca.isActive) return false;
      if (q) {
        const hay = `${ca.fullName} ${ca.email} ${ca.phone} ${ca.cityName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [cityAdmins, search, cityFilter, statusFilter]);

  const activeCount = useMemo(() => cityAdmins.filter((c) => c.isActive).length, [cityAdmins]);
  const coveredCitiesCount = useMemo(
    () => new Set(cityAdmins.filter((c) => c.isActive).map((c) => c.cityId)).size,
    [cityAdmins]
  );
  const pricingEnabledCount = useMemo(
    () => cityAdmins.filter((c) => c.permissions.canManagePricing).length,
    [cityAdmins]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiFetch('/api/admin/city-admins', {
        method: 'POST',
        body: JSON.stringify({
          fullName: caName.trim(),
          email: caEmail.trim(),
          phone: caPhone.trim(),
          password: caPassword,
          cityId: Number(caCityId),
          commissionRate: caCommissionRate.trim() === '' ? null : Number(caCommissionRate),
          permissions: {
            canApproveProviders: caApprove,
            canManagePricing: caPricing,
            canManageComplaints: caComplaints,
          },
        }),
      });
      setCaName('');
      setCaEmail('');
      setCaPhone('');
      setCaPassword('');
      setCaCommissionRate('');
      setCaApprove(true);
      setCaPricing(false);
      setCaComplaints(true);
      setCreateOpen(false);
      onNotify('Area Manager created and scoped to city.');
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not create Area Manager.');
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (ca: CityAdminRecord) => {
    setEditing(ca);
    setEditCityId(String(ca.cityId));
    setEditActive(ca.isActive);
    setEditRate(ca.commissionRate === null ? '' : String(ca.commissionRate));
    setEditApprove(ca.permissions.canApproveProviders);
    setEditPricing(ca.permissions.canManagePricing);
    setEditComplaints(ca.permissions.canManageComplaints);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      await apiFetch(`/api/admin/city-admins/${editing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          cityId: Number(editCityId),
          isActive: editActive,
          commissionRate: editRate.trim() === '' ? null : Number(editRate),
          permissions: {
            canApproveProviders: editApprove,
            canManagePricing: editPricing,
            canManageComplaints: editComplaints,
          },
        }),
      });
      setEditing(null);
      onNotify(`Area Manager ${editing.fullName} updated.`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not update Area Manager.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (ca: CityAdminRecord) => {
    try {
      await apiFetch(`/api/admin/city-admins/${ca.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !ca.isActive }),
      });
      onNotify(`Area Manager ${ca.isActive ? 'deactivated' : 'activated'}.`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiFetch(`/api/admin/city-admins/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      onNotify(`Area Manager ${deleteTarget.fullName} removed.`);
      await onRefresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to remove Area Manager.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiMetricCard label="Total Area Managers" value={cityAdmins.length} icon={ShieldCheck} />
        <KpiMetricCard label="Active Managers" value={activeCount} icon={UserCheck} />
        <KpiMetricCard label="Cities Covered" value={coveredCitiesCount} helper={`of ${cities.length} launch cities`} />
        <KpiMetricCard label="Pricing-Enabled" value={pricingEnabledCount} helper="Can edit own city rates" />
      </div>

      <SurfaceCard className="p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search manager, email, phone…"
                aria-label="Search Area Managers"
                className={`${inputClassName} pl-9 py-2 text-xs`}
              />
            </div>
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              aria-label="Filter by city"
              className={`${selectClassName} py-2 text-xs`}
            >
              <option value="all">All Cities</option>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
              aria-label="Filter by status"
              className={`${selectClassName} py-2 text-xs`}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="inactive">Deactivated Only</option>
            </select>
          </div>
          <Button variant="primary" size="md" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add Area Manager
          </Button>
        </div>
      </SurfaceCard>

      {filtered.length === 0 ? (
        <EmptyState
          title="No Area Managers match your filters"
          description="Create a city-scoped manager account or adjust your search criteria."
          actionLabel="Add Area Manager"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <DataTableShell
          title="Area Managers Directory"
          description={`${filtered.length} manager(s) shown · Strictly scoped by backend city RBAC`}
        >
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3 font-semibold">Manager</th>
                <th className="px-5 py-3 font-semibold">Assigned City</th>
                <th className="px-5 py-3 font-semibold">Permitted Actions</th>
                <th className="px-5 py-3 font-semibold text-right">Commission Rate</th>
                <th className="px-5 py-3 font-semibold">Status</th>
                <th className="px-5 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((ca) => (
                <tr key={ca.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3.5">
                    <p className="font-semibold text-[#0F2342]">{ca.fullName}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{ca.email} · {ca.phone}</p>
                    <p className="text-[11px] text-slate-400">Added {formatDateShort(ca.createdAt)}</p>
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-[#0F2342] whitespace-nowrap">
                    {ca.cityName}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">
                    {[
                      ca.permissions.canApproveProviders && 'Approve Providers',
                      ca.permissions.canManagePricing && 'Edit City Pricing',
                      ca.permissions.canManageComplaints && 'Handle Complaints',
                    ].filter(Boolean).join(' · ') || 'View & Assign Only'}
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    <p className="font-mono font-semibold text-[#0F2342] tabular-nums">
                      {ca.effectiveCommissionRate ?? ca.commissionRate ?? 0}%
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {ca.commissionRate !== null ? 'Custom override' : 'City default'}
                    </p>
                  </td>
                  <td className="px-5 py-3.5 whitespace-nowrap">
                    <StatusLabel status={ca.isActive ? 'Active' : 'Offline'} />
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <Button variant="secondary" size="sm" onClick={() => openEditModal(ca)}>
                        <Edit2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => handleToggleActive(ca)}>
                        {ca.isActive ? (
                          <>
                            <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                            Deactivate
                          </>
                        ) : (
                          <>
                            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Activate
                          </>
                        )}
                      </Button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(ca)}
                        aria-label={`Remove ${ca.fullName}`}
                        className="rounded-lg border border-rose-200 p-2 text-rose-700 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTableShell>
      )}

      {/* Create Area Manager Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Area Manager Account" maxWidth="max-w-2xl">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Full Name" htmlFor="cm-name" required>
              <input id="cm-name" required value={caName} onChange={(e) => setCaName(e.target.value)} className={inputClassName} />
            </FormField>
            <FormField label="Mobile Number" htmlFor="cm-phone" required>
              <input id="cm-phone" required value={caPhone} onChange={(e) => setCaPhone(e.target.value)} placeholder="+91 98640 00000" className={inputClassName} />
            </FormField>
            <FormField label="Email Address" htmlFor="cm-email" required>
              <input id="cm-email" type="email" required value={caEmail} onChange={(e) => setCaEmail(e.target.value)} className={inputClassName} />
            </FormField>
            <FormField label="Temporary Password" htmlFor="cm-pass" required hint="Minimum 8 characters">
              <input id="cm-pass" type="password" required minLength={8} value={caPassword} onChange={(e) => setCaPassword(e.target.value)} className={inputClassName} />
            </FormField>
            <FormField label="Assigned City" htmlFor="cm-city" required>
              <select id="cm-city" value={caCityId} onChange={(e) => setCaCityId(e.target.value)} className={selectClassName}>
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </FormField>
            <FormField label="Commission Rate Override (%)" htmlFor="cm-rate" hint="Leave blank to use city default (0–50%)">
              <input id="cm-rate" type="number" min={0} max={50} step="0.5" value={caCommissionRate} onChange={(e) => setCaCommissionRate(e.target.value)} placeholder="City default" className={`${inputClassName} font-mono tabular-nums`} />
            </FormField>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs text-slate-700">
            <p className="font-semibold text-[#0F2342]">Permitted Operations</p>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={caApprove} onChange={(e) => setCaApprove(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              Approve or suspend providers within assigned city
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={caPricing} onChange={(e) => setCaPricing(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              Edit city-specific service pricing &amp; availability
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input type="checkbox" checked={caComplaints} onChange={(e) => setCaComplaints(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              Respond to and resolve customer complaints in assigned city
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={creating}>
              {creating ? 'Creating…' : 'Create Area Manager'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Area Manager Modal */}
      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing ? `Edit Area Manager — ${editing.fullName}` : 'Edit Area Manager'} maxWidth="max-w-xl">
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <NoticeBanner tone="info">
              The current backend endpoint supports updating city assignment, active status, commission override, and permissions. Name, email, phone, and password updates are not supported via this endpoint.
            </NoticeBanner>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Assigned City" htmlFor="edit-cm-city" required>
                <select id="edit-cm-city" value={editCityId} onChange={(e) => setEditCityId(e.target.value)} className={selectClassName}>
                  {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </FormField>
              <FormField label="Commission Rate Override (%)" htmlFor="edit-cm-rate" hint="Blank resets to city default">
                <input id="edit-cm-rate" type="number" min={0} max={50} step="0.5" value={editRate} onChange={(e) => setEditRate(e.target.value)} placeholder="City default" className={`${inputClassName} font-mono tabular-nums`} />
              </FormField>
            </div>

            <label className="flex items-center gap-2.5 text-sm font-medium text-[#0F2342] cursor-pointer">
              <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
              Account active (can sign in to Area Manager portal)
            </label>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs text-slate-700">
              <p className="font-semibold text-[#0F2342]">Permissions</p>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input type="checkbox" checked={editApprove} onChange={(e) => setEditApprove(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                Approve or suspend city providers
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input type="checkbox" checked={editPricing} onChange={(e) => setEditPricing(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                Edit city service pricing &amp; availability
              </label>
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input type="checkbox" checked={editComplaints} onChange={(e) => setEditComplaints(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
                Handle city customer complaints
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" variant="navy" disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} title="Remove Area Manager" maxWidth="max-w-md">
        {deleteTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Are you sure you want to remove <strong className="text-[#0F2342]">{deleteTarget.fullName}</strong> ({deleteTarget.cityName})? Their access to the Area Manager portal will be revoked immediately.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button variant="danger" disabled={deleting} onClick={handleConfirmDelete}>
                {deleting ? 'Removing…' : 'Confirm Remove'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
