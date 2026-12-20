import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type {
  AdminActivityLogRecord,
  CityRecord,
  ComplaintRecord,
  InvoiceRecord,
  PropertyRecord,
  SafeUser,
} from '../../shared/types.ts';
import { formatDateShort, formatDateTimeShort, formatINR } from '../../lib/api.ts';
import {
  Button,
  DataTableShell,
  EmptyState,
  StatusLabel,
  SurfaceCard,
  inputClassName,
  selectClassName,
} from '../ui/index.ts';

const PaginationFooter: React.FC<{
  page: number;
  pageSize: number;
  total: number;
  label: string;
  onPageChange: (next: number) => void;
}> = ({ page, pageSize, total, label, onPageChange }) => {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  if (total === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="tabular-nums">
        Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, total)} of {total} {label}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={safePage <= 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Prev
        </Button>
        <span className="font-mono text-xs tabular-nums">
          Page {safePage} / {totalPages}
        </span>
        <Button
          variant="secondary"
          size="sm"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
};

export const AdminCustomersTab: React.FC<{ customers: SafeUser[] }> = ({ customers }) => {
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState<'all' | 'local' | 'nri'>('all');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (segment === 'nri' && !c.customerProfile?.isNriOrOutstation) return false;
      if (segment === 'local' && c.customerProfile?.isNriOrOutstation) return false;
      if (q) {
        const hay = `${c.fullName} ${c.email} ${c.phone} ${c.customerProfile?.city || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [customers, search, segment]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-4">
      <DataTableShell
        title="Customers Directory"
        description={`${filtered.length} customer account(s)`}
        toolbar={
          <>
            <div className="relative w-full sm:w-64">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder="Search name, email, city…"
                aria-label="Search customers"
                className={`${inputClassName} pl-8 py-1.5 text-xs`}
              />
            </div>
            <select
              value={segment}
              onChange={(e) => { setSegment(e.target.value as 'all' | 'local' | 'nri'); setPage(1); }}
              aria-label="Filter customer segment"
              className={`${selectClassName} py-1.5 text-xs w-auto`}
            >
              <option value="all">All Customers</option>
              <option value="local">Local Residents</option>
              <option value="nri">Outstation / NRI</option>
            </select>
          </>
        }
        footer={
          <PaginationFooter
            page={safePage}
            pageSize={pageSize}
            total={filtered.length}
            label="customer(s)"
            onPageChange={setPage}
          />
        }
      >
        {pageRows.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No customers match" description="Try adjusting your search query or segment filter." />
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3 font-semibold">Customer</th>
                <th className="px-5 py-3 font-semibold">Contact</th>
                <th className="px-5 py-3 font-semibold">Location</th>
                <th className="px-5 py-3 font-semibold text-right">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pageRows.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3 font-semibold text-[#0F2342]">{c.fullName}</td>
                  <td className="px-5 py-3 text-slate-600 font-mono">
                    <div>{c.email}</div>
                    <div className="text-[11px] text-slate-500">{c.phone}</div>
                  </td>
                  <td className="px-5 py-3 text-slate-700">
                    {c.customerProfile?.city || '—'}
                    {c.customerProfile?.isNriOrOutstation ? ' · Outstation / NRI' : ''}
                  </td>
                  <td className="px-5 py-3 font-mono text-slate-500 text-right tabular-nums whitespace-nowrap">
                    {formatDateShort(c.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DataTableShell>
    </div>
  );
};

export const AdminPropertiesTab: React.FC<{
  properties: PropertyRecord[];
  cities: CityRecord[];
}> = ({ properties, cities }) => {
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return properties.filter((p) => {
      if (cityFilter !== 'all' && String(p.cityId) !== cityFilter) return false;
      if (q) {
        const hay = `${p.label} ${p.customerName} ${p.city} ${p.addressLine} ${p.serviceAreaName || p.locality} ${p.pincode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [properties, search, cityFilter]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <DataTableShell
      title="Registered Properties"
      description={`${filtered.length} property record(s)`}
      toolbar={
        <>
          <div className="relative w-full sm:w-64">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              placeholder="Search property, owner, address…"
              aria-label="Search properties"
              className={`${inputClassName} pl-8 py-1.5 text-xs`}
            />
          </div>
          <select
            value={cityFilter}
            onChange={(e) => { setCityFilter(e.target.value); setPage(1); }}
            aria-label="Filter properties by city"
            className={`${selectClassName} py-1.5 text-xs w-auto`}
          >
            <option value="all">All Cities</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </>
      }
      footer={
        <PaginationFooter
          page={safePage}
          pageSize={pageSize}
          total={filtered.length}
          label="property(ies)"
          onPageChange={setPage}
        />
      }
    >
      {pageRows.length === 0 ? (
        <div className="p-6">
          <EmptyState title="No properties match" description="Try another search query or city filter." />
        </div>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-5 py-3 font-semibold">Property</th>
              <th className="px-5 py-3 font-semibold">Owner</th>
              <th className="px-5 py-3 font-semibold">Type &amp; Area</th>
              <th className="px-5 py-3 font-semibold">City &amp; Address</th>
              <th className="px-5 py-3 font-semibold">Occupancy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pageRows.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="px-5 py-3 font-semibold text-[#0F2342]">{p.label}</td>
                <td className="px-5 py-3 text-slate-700">{p.customerName}</td>
                <td className="px-5 py-3 text-slate-600 tabular-nums whitespace-nowrap">
                  <span className="capitalize">{p.propertyType.replace('_', ' ')}</span> · {p.areaSqft} sq ft
                </td>
                <td className="px-5 py-3 text-slate-600">
                  <strong className="text-[#0F2342]">{p.city}</strong> · {p.addressLine}, {p.serviceAreaName || p.locality} ({p.pincode})
                </td>
                <td className="px-5 py-3 text-slate-700 capitalize whitespace-nowrap">
                  {p.occupancyStatus.replace('_', ' ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </DataTableShell>
  );
};

export const AdminInvoicesTab: React.FC<{
  invoices: InvoiceRecord[];
  onVerifyPayment: (invoiceId: number, paymentId: number, approve: boolean) => void;
}> = ({ invoices, onVerifyPayment }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (q) {
        const hay = `${inv.invoiceNumber} ${inv.customerName} ${inv.description} ${inv.cityName || ''} ${inv.payments.map((p) => p.utrOrReference).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, search, statusFilter]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-4">
      <SurfaceCard className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search invoice #, customer, UTR reference…"
            aria-label="Search invoices"
            className={`${inputClassName} pl-8 py-1.5 text-xs`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
          aria-label="Filter invoices by status"
          className={`${selectClassName} py-1.5 text-xs w-auto`}
        >
          <option value="all">All Statuses</option>
          <option value="Unpaid">Unpaid</option>
          <option value="Verification Pending">Verification Pending</option>
          <option value="Paid">Paid</option>
          <option value="Void">Void</option>
        </select>
      </SurfaceCard>

      {pageRows.length === 0 ? (
        <EmptyState title="No invoices found" description="Adjust your search or invoice status filter." />
      ) : (
        <div className="space-y-3">
          {pageRows.map((inv) => (
            <SurfaceCard key={inv.id} className="space-y-3 p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="font-mono text-xs text-slate-500 tabular-nums">
                    {inv.invoiceNumber} · Due {formatDateShort(inv.dueDate)}
                  </p>
                  <h3 className="mt-0.5 font-display text-sm sm:text-base font-bold text-[#0F2342]">
                    {inv.description}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Customer: {inv.customerName}{inv.cityName ? ` · ${inv.cityName}` : ''}
                  </p>
                </div>
                <div className="text-right">
                  <StatusLabel status={inv.status} />
                  <p className="mt-1 font-mono text-base font-bold text-[#0F2342] tabular-nums">
                    {formatINR(inv.totalAmount)}
                  </p>
                </div>
              </div>

              {inv.payments.length > 0 && (
                <div className="border-t border-slate-100 pt-3 space-y-2">
                  {inv.payments.map((pay) => (
                    <div key={pay.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 border border-slate-200/70 px-3.5 py-2.5 text-xs">
                      <div className="space-y-0.5">
                        <span className="font-semibold text-[#0F2342]">
                          {pay.method === 'upi_manual' ? 'UPI' : 'Cash'} · <span className="font-mono tabular-nums">{formatINR(pay.amount)}</span>
                        </span>
                        <span className="mx-2 text-slate-300" aria-hidden="true">|</span>
                        <span className="font-mono text-slate-700">Ref: {pay.utrOrReference}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusLabel status={pay.verificationStatus} />
                        {pay.verificationStatus === 'Pending Verification' && (
                          <>
                            <Button
                              variant="navy"
                              size="sm"
                              onClick={() => onVerifyPayment(inv.id, pay.id, true)}
                            >
                              Verify Paid
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => onVerifyPayment(inv.id, pay.id, false)}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          ))}
        </div>
      )}

      {filtered.length > pageSize && (
        <SurfaceCard className="p-3.5 text-xs text-slate-600">
          <PaginationFooter
            page={safePage}
            pageSize={pageSize}
            total={filtered.length}
            label="invoice(s)"
            onPageChange={setPage}
          />
        </SurfaceCard>
      )}
    </div>
  );
};

export const AdminComplaintsTab: React.FC<{
  complaints: ComplaintRecord[];
  onRespond: (c: ComplaintRecord) => void;
}> = ({ complaints, onRespond }) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const hay = `${c.subject} ${c.description} ${c.customerName} ${c.bookingCode || ''} ${c.cityName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [complaints, search, statusFilter]);

  return (
    <div className="space-y-4">
      <SurfaceCard className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search complaint subject, customer, booking code…"
            aria-label="Search complaints"
            className={`${inputClassName} pl-8 py-1.5 text-xs`}
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter complaints by status"
          className={`${selectClassName} py-1.5 text-xs w-auto`}
        >
          <option value="all">All Statuses</option>
          <option value="Open">Open</option>
          <option value="In Review">In Review</option>
          <option value="Resolved">Resolved</option>
          <option value="Closed">Closed</option>
        </select>
      </SurfaceCard>

      {filtered.length === 0 ? (
        <EmptyState title="No complaints match" description="Customer support tickets in your scope will appear here." />
      ) : (
        <div className="space-y-3">
          {filtered.map((c) => (
            <SurfaceCard key={c.id} className="p-5 flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex flex-wrap items-center gap-3">
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#0F2342]">{c.subject}</h3>
                  <StatusLabel status={c.status} />
                </div>
                <p className="text-xs text-slate-500">
                  {c.customerName}
                  {c.cityName ? ` · ${c.cityName}` : ''}
                  {c.bookingCode ? ` · ${c.bookingCode}` : ''} · {formatDateTimeShort(c.createdAt)}
                </p>
                <p className="text-sm text-slate-700 leading-relaxed">{c.description}</p>
                {c.adminResponse && (
                  <p className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    <strong>Response:</strong> {c.adminResponse}
                  </p>
                )}
              </div>
              <Button variant="navy" size="sm" onClick={() => onRespond(c)}>
                Respond
              </Button>
            </SurfaceCard>
          ))}
        </div>
      )}
    </div>
  );
};

export const AdminLogsTab: React.FC<{ logs: AdminActivityLogRecord[] }> = ({ logs }) => {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (!q) return true;
      return `${l.adminName} ${l.action} ${l.details}`.toLowerCase().includes(q);
    });
  }, [logs, search]);

  const safePage = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <DataTableShell
      title="Audit & Activity Logs"
      description={`${filtered.length} recorded event(s)`}
      toolbar={
        <div className="relative w-full sm:w-72">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            placeholder="Search admin, action, details…"
            aria-label="Search audit logs"
            className={`${inputClassName} pl-8 py-1.5 text-xs`}
          />
        </div>
      }
      footer={
        <PaginationFooter
          page={safePage}
          pageSize={pageSize}
          total={filtered.length}
          label="event(s)"
          onPageChange={setPage}
        />
      }
    >
      {pageRows.length === 0 ? (
        <div className="p-6">
          <EmptyState title="No audit logs match" description="Try broadening your search filter." />
        </div>
      ) : (
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-5 py-3 font-semibold">Timestamp</th>
              <th className="px-5 py-3 font-semibold">Administrator</th>
              <th className="px-5 py-3 font-semibold">Action</th>
              <th className="px-5 py-3 font-semibold">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pageRows.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                <td className="px-5 py-3 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                  {formatDateTimeShort(l.createdAt)}
                </td>
                <td className="px-5 py-3 font-semibold text-[#0F2342] whitespace-nowrap">{l.adminName}</td>
                <td className="px-5 py-3 font-mono text-[#EA580C] whitespace-nowrap">{l.action}</td>
                <td className="px-5 py-3 text-slate-700">{l.details}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </DataTableShell>
  );
};
