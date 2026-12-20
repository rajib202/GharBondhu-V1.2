import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Eye, Search } from 'lucide-react';
import type { CityRecord, PartnerApprovalStatus, SafeUser } from '../../shared/types.ts';
import {
  Button,
  DataTableShell,
  EmptyState,
  FormField,
  KpiMetricCard,
  Modal,
  StatusLabel,
  SurfaceCard,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';
import { AdminProviderProfileModal } from './AdminProviderProfileModal.tsx';

export const AdminProvidersTab: React.FC<{
  partners: SafeUser[];
  cities: CityRecord[];
  isSuperAdmin: boolean;
  onApproval: (partnerId: number, status: PartnerApprovalStatus, commissionRate?: number, remarks?: string) => Promise<void>;
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onError: (msg: string) => void;
}> = ({ partners, cities, isSuperAdmin, onApproval, onRefresh, onNotify, onError }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PartnerApprovalStatus>('all');
  const [cityFilter, setCityFilter] = useState('all');
  const [availFilter, setAvailFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const [profilePartnerId, setProfilePartnerId] = useState<number | null>(null);
  const [actionModal, setActionModal] = useState<{ partner: SafeUser; status: PartnerApprovalStatus } | null>(null);
  const [remarks, setRemarks] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return partners.filter((p) => {
      const pp = p.partnerProfile;
      if (statusFilter !== 'all' && pp?.approvalStatus !== statusFilter) return false;
      if (cityFilter !== 'all' && String(pp?.cityId) !== cityFilter) return false;
      if (availFilter !== 'all' && pp?.availabilityStatus !== availFilter) return false;
      if (q) {
        const hay = `${p.fullName} ${p.email} ${p.phone} ${pp?.businessName || ''} ${pp?.primarySkill || ''} ${pp?.serviceArea || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [partners, search, statusFilter, cityFilter, availFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleConfirmAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    await onApproval(actionModal.partner.id, actionModal.status, undefined, remarks);
    setActionModal(null);
    setRemarks('');
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiMetricCard label="Total Providers" value={partners.length} />
        <KpiMetricCard
          label="Approved"
          value={partners.filter((p) => p.partnerProfile?.approvalStatus === 'approved').length}
        />
        <KpiMetricCard
          label="Pending Approval"
          value={partners.filter((p) => p.partnerProfile?.approvalStatus === 'pending').length}
          helper="Requires verification"
        />
        <KpiMetricCard
          label="Available Now"
          value={partners.filter((p) => p.partnerProfile?.approvalStatus === 'approved' && p.partnerProfile.availabilityStatus === 'available').length}
        />
      </div>

      <SurfaceCard className="p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="relative sm:col-span-2">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search name, trade name, phone, email, skill…"
            aria-label="Search providers"
            className={`${inputClassName} pl-9 py-2 text-xs`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value as 'all' | PartnerApprovalStatus); setPage(1); }}
          aria-label="Filter by approval status"
          className={`${selectClassName} py-2 text-xs`}
        >
          <option value="all">All Approval States</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="suspended">Suspended</option>
        </select>
        <div className="grid grid-cols-2 gap-2">
          <select
            value={cityFilter}
            onChange={(e) => { setCityFilter(e.target.value); setPage(1); }}
            aria-label="Filter by city"
            className={`${selectClassName} py-2 text-xs`}
          >
            <option value="all">All Cities</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <select
            value={availFilter}
            onChange={(e) => { setAvailFilter(e.target.value); setPage(1); }}
            aria-label="Filter by availability"
            className={`${selectClassName} py-2 text-xs`}
          >
            <option value="all">Any Avail.</option>
            <option value="available">Available</option>
            <option value="busy">Busy</option>
            <option value="offline">Offline</option>
          </select>
        </div>
      </SurfaceCard>

      {pageRows.length === 0 ? (
        <EmptyState title="No providers match these filters" description="Adjust your search or status filter." />
      ) : (
        <DataTableShell
          footer={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="tabular-nums">
                Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of {filtered.length} provider(s)
              </span>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" disabled={safePage <= 1} onClick={() => setPage((p) => p - 1)}>
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Prev
                </Button>
                <span className="font-mono text-xs tabular-nums">Page {safePage} / {totalPages}</span>
                <Button variant="secondary" size="sm" disabled={safePage >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          }
        >
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-semibold">Provider / Skill</th>
                <th className="px-4 py-3 font-semibold">City &amp; Areas</th>
                <th className="px-4 py-3 font-semibold">Commission Split</th>
                <th className="px-4 py-3 font-semibold">Rating</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageRows.map((p) => {
                const pp = p.partnerProfile;
                return (
                  <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setProfilePartnerId(p.id)}
                        className="font-semibold text-[#0F2342] hover:text-[#EA580C] hover:underline text-left"
                      >
                        {p.fullName}
                      </button>
                      {pp?.businessName && <div className="text-[11px] font-medium text-slate-700">{pp.businessName}</div>}
                      <div className="text-[11px] text-slate-500">{pp?.primarySkill} · {pp?.experienceYears} yrs · {p.phone}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F2342]">{pp?.cityName || 'Unassigned'}</div>
                      <div className="text-[11px] text-slate-500 max-w-xs truncate">
                        {pp?.serviceAreas?.map((a) => a.serviceAreaName).join(', ') || pp?.serviceArea || '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {pp?.effectiveCommission ? (
                        <div>
                          <div className="font-mono font-semibold text-[#0F2342] tabular-nums">
                            {pp.effectiveCommission.providerPercent}% / {pp.effectiveCommission.platformPercent}%
                          </div>
                          <div className="text-[10px] text-slate-500">{pp.effectiveCommission.description}</div>
                        </div>
                      ) : (
                        <span className="text-slate-500">Rules-based</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#0F2342] tabular-nums whitespace-nowrap">
                      {pp?.ratingAvg ? `${pp.ratingAvg.toFixed(1)} / 5 (${pp.ratingCount || 0})` : 'New'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1 items-start">
                        <StatusLabel status={pp?.approvalStatus || 'pending'} />
                        <StatusLabel status={pp?.availabilityStatus || 'available'} />
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => setProfilePartnerId(p.id)}>
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          Profile
                        </Button>
                        {pp?.approvalStatus !== 'approved' && (
                          <Button
                            variant="navy"
                            size="sm"
                            onClick={() => { setActionModal({ partner: p, status: 'approved' }); setRemarks(''); }}
                          >
                            Approve
                          </Button>
                        )}
                        {pp?.approvalStatus !== 'suspended' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => { setActionModal({ partner: p, status: 'suspended' }); setRemarks(''); }}
                          >
                            Suspend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </DataTableShell>
      )}

      <AdminProviderProfileModal
        partnerId={profilePartnerId}
        isSuperAdmin={isSuperAdmin}
        onClose={() => setProfilePartnerId(null)}
        onRefresh={onRefresh}
        onNotify={onNotify}
        onError={onError}
      />

      <Modal
        open={Boolean(actionModal)}
        onClose={() => setActionModal(null)}
        title={`Update Provider — ${actionModal?.partner.fullName || ''}`}
      >
        <form onSubmit={handleConfirmAction} className="space-y-4">
          <p className="text-xs text-slate-600">
            Target status: <strong className="capitalize text-[#0F2342]">{actionModal?.status}</strong>
          </p>
          <FormField label="Remarks / Verification Notes" htmlFor="prov-remarks">
            <textarea
              id="prov-remarks"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional audit remarks saved to provider approval history…"
              className={textareaClassName}
            />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setActionModal(null)}>Cancel</Button>
            <Button type="submit" variant="navy">Confirm Update</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
