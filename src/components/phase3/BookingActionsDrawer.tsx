import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  Tag,
} from 'lucide-react';
import type {
  BookingMessageRecord,
  BookingRescheduleRecord,
  CancellationQuote,
  RefundDisputeRecord,
  UserRole,
} from '../../shared/types.ts';
import {
  Button,
  ErrorBanner,
  FormField,
  Modal,
  NoticeBanner,
  inputClassName,
  selectClassName,
  textareaClassName,
} from '../ui/index.ts';
import { AttachmentUploadField } from './AttachmentUploadField.tsx';

const SLOTS = [
  '08:00 AM – 10:00 AM',
  '10:00 AM – 12:00 PM',
  '12:00 PM – 02:00 PM',
  '02:00 PM – 04:00 PM',
  '04:00 PM – 06:00 PM',
  '06:00 PM – 08:00 PM',
];

interface Props {
  open: boolean;
  onClose: () => void;
  bookingId: number;
  bookingCode: string;
  bookingStatus: string;
  quotedAmount: number;
  userRole: UserRole;
  onChanged?: () => void;
}

type DrawerTab = 'chat' | 'reschedule' | 'cancel' | 'noshow' | 'dispute' | 'coupon';

export function BookingActionsDrawer({
  open,
  onClose,
  bookingId,
  bookingCode,
  bookingStatus,
  quotedAmount,
  userRole,
  onChanged,
}: Props) {
  const [tab, setTab] = useState<DrawerTab>('chat');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [messages, setMessages] = useState<BookingMessageRecord[]>([]);
  const [msgText, setMsgText] = useState('');
  const [msgAttachmentUrl, setMsgAttachmentUrl] = useState<string | null>(null);
  const [reschedules, setReschedules] = useState<BookingRescheduleRecord[]>([]);
  const [newDate, setNewDate] = useState('');
  const [newSlot, setNewSlot] = useState(SLOTS[1]);
  const [rescheduleReason, setRescheduleReason] = useState('');

  const [quote, setQuote] = useState<CancellationQuote | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const [noShowDesc, setNoShowDesc] = useState('');
  const [noShowEvidenceUrl, setNoShowEvidenceUrl] = useState<string | null>(null);
  const [disputes, setDisputes] = useState<RefundDisputeRecord[]>([]);
  const [disputeType, setDisputeType] = useState('refund_request');
  const [disputeAmt, setDisputeAmt] = useState(String(quotedAmount || 0));
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeEvidenceUrl, setDisputeEvidenceUrl] = useState<string | null>(null);

  const [couponCode, setCouponCode] = useState('');

  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'GharBondhu' };

  const loadAll = async () => {
    setError('');
    try {
      const [mRes, rRes, qRes, dRes] = await Promise.all([
        fetch(`/api/bookings/${bookingId}/messages`),
        fetch(`/api/bookings/${bookingId}/reschedules`),
        fetch(`/api/bookings/${bookingId}/cancellation-quote`),
        fetch(`/api/disputes?bookingId=${bookingId}`),
      ]);
      if (mRes.ok) setMessages(((await mRes.json()) as { messages: BookingMessageRecord[] }).messages || []);
      if (rRes.ok) setReschedules(((await rRes.json()) as { reschedules: BookingRescheduleRecord[] }).reschedules || []);
      if (qRes.ok) setQuote(((await qRes.json()) as { quote: CancellationQuote }).quote || null);
      if (dRes.ok) setDisputes(((await dRes.json()) as { disputes: RefundDisputeRecord[] }).disputes || []);
    } catch {
      setError('Unable to load booking actions.');
    }
  };

  useEffect(() => {
    if (open && bookingId) {
      setNotice('');
      setError('');
      setDisputeAmt(String(quotedAmount || 0));
      void loadAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bookingId]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgText.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/messages`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ body: msgText, attachmentUrl: msgAttachmentUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Message failed.');
      setMsgText('');
      setMsgAttachmentUrl(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/reschedules`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ newDate, newSlot, reason: rescheduleReason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Reschedule request failed.');
      setNotice('Reschedule request sent.');
      setRescheduleReason('');
      await loadAll();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reschedule request failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRespondReschedule = async (requestId: number, action: 'accept' | 'reject' | 'cancel') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/reschedules/${requestId}/respond`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Action failed.');
      setNotice(`Reschedule request ${action}ed.`);
      await loadAll();
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelWithPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/cancel-with-policy`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason: cancelReason }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Cancellation failed.');
      setNotice('Booking cancelled under policy.');
      onChanged?.();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cancellation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleNoShow = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const absentParty = userRole === 'partner' ? 'customer' : 'partner';
      const res = await fetch(`/api/bookings/${bookingId}/no-show`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ absentParty, description: noShowDesc, evidenceUrl: noShowEvidenceUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Report failed.');
      setNotice('No-show report submitted for admin review.');
      setNoShowDesc('');
      setNoShowEvidenceUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/disputes`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          disputeType,
          reason: disputeReason,
          requestedAmount: Number(disputeAmt || 0),
          evidenceUrl: disputeEvidenceUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Dispute failed.');
      setNotice('Refund / dispute request submitted.');
      setDisputeReason('');
      setDisputeEvidenceUrl(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispute failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/bookings/${bookingId}/apply-coupon`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ code: couponCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Coupon failed.');
      setNotice(`${data.message} (${data.commissionImpactNote})`);
      setCouponCode('');
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Coupon failed.');
    } finally {
      setBusy(false);
    }
  };

  const tabs: Array<{ id: DrawerTab; label: string; icon: React.ReactNode }> = [
    { id: 'chat', label: 'Chat', icon: <MessageSquare className="h-4 w-4" /> },
    { id: 'reschedule', label: 'Reschedule', icon: <CalendarClock className="h-4 w-4" /> },
    { id: 'cancel', label: 'Cancel Policy', icon: <RotateCcw className="h-4 w-4" /> },
    { id: 'noshow', label: 'No-Show', icon: <AlertTriangle className="h-4 w-4" /> },
    { id: 'dispute', label: 'Refund / Dispute', icon: <ShieldAlert className="h-4 w-4" /> },
    ...(userRole === 'customer' ? [{ id: 'coupon' as DrawerTab, label: 'Coupon', icon: <Tag className="h-4 w-4" /> }] : []),
  ];

  return (
    <Modal open={open} onClose={onClose} title={`Booking ${bookingCode} · Actions & Chat`} maxWidth="max-w-2xl">
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setError('');
                setNotice('');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === t.id
                  ? 'bg-[#0F2342] text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>

        {error && <ErrorBanner message={error} />}
        {notice && <NoticeBanner tone="success">{notice}</NoticeBanner>}

        {tab === 'chat' && (
          <div className="space-y-3">
            <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
              {messages.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-500">No messages yet. Start coordinating below.</p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-lg p-2.5 text-sm ${
                      m.isSystem
                        ? 'border border-amber-200 bg-amber-50 text-amber-900'
                        : m.senderRole === userRole
                          ? 'ml-8 bg-[#0F2342] text-white'
                          : 'mr-8 border border-slate-200 bg-white text-slate-800'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between text-[11px] opacity-75">
                      <span className="font-semibold">{m.isSystem ? 'System' : m.senderName || m.senderRole}</span>
                      <span>{new Date(m.createdAt).toLocaleString()}</span>
                    </div>
                    <p>{m.body}</p>
                    {m.attachmentUrl && (
                      <a
                        href={m.attachmentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 block overflow-hidden rounded-lg border border-black/10"
                      >
                        <img
                          src={m.attachmentUrl}
                          alt="Chat attachment"
                          className="max-h-40 w-full object-cover"
                        />
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSendMessage} className="space-y-2">
              <div className="flex gap-2">
                <input
                  value={msgText}
                  onChange={(e) => setMsgText(e.target.value)}
                  placeholder="Write a message about this booking..."
                  className={inputClassName}
                  maxLength={1200}
                />
                <Button type="submit" disabled={busy || !msgText.trim()}>
                  <Send className="h-4 w-4" />
                </Button>
              </div>
              <AttachmentUploadField
                label="Attach photo (optional)"
                value={msgAttachmentUrl}
                onChange={setMsgAttachmentUrl}
                disabled={busy}
              />
            </form>
          </div>
        )}

        {tab === 'reschedule' && (
          <div className="space-y-4">
            {reschedules.length > 0 && (
              <div className="space-y-2">
                {reschedules.map((r) => (
                  <div key={r.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F2342]">
                        {r.oldDate} ({r.oldSlot}) → {r.newDate} ({r.newSlot})
                      </span>
                      <span className="text-xs font-semibold uppercase text-slate-600">{r.status}</span>
                    </div>
                    {r.reason && <p className="mt-1 text-xs text-slate-600">{r.reason}</p>}
                    {r.feeAmount > 0 && (
                      <p className="mt-1 text-xs font-medium text-amber-700">Reschedule fee: ₹{r.feeAmount}</p>
                    )}
                    {r.status === 'pending' && (
                      <div className="mt-2 flex gap-2">
                        {r.requestedRole !== userRole && (
                          <>
                            <Button size="sm" disabled={busy} onClick={() => handleRespondReschedule(r.id, 'accept')}>
                              Accept
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => handleRespondReschedule(r.id, 'reject')}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {r.requestedRole === userRole && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => handleRespondReschedule(r.id, 'cancel')}
                          >
                            Withdraw
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={handleReschedule} className="grid gap-3 sm:grid-cols-2">
              <FormField label="New Date" required>
                <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} className={inputClassName} required />
              </FormField>
              <FormField label="New Slot" required>
                <select value={newSlot} onChange={(e) => setNewSlot(e.target.value)} className={selectClassName}>
                  {SLOTS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </FormField>
              <div className="sm:col-span-2">
                <FormField label="Reason">
                  <textarea value={rescheduleReason} onChange={(e) => setRescheduleReason(e.target.value)} className={textareaClassName} rows={2} />
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy || !newDate}>Request Reschedule</Button>
              </div>
            </form>
          </div>
        )}

        {tab === 'cancel' && (
          <div className="space-y-4">
            {quote && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-1.5">
                <p className="font-semibold text-[#0F2342]">Applicable Policy: {quote.ruleName}</p>
                <p className="text-slate-600">{quote.ruleDescription}</p>
                <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
                  <div>Quoted Amount: <strong>₹{quote.quotedAmount}</strong></div>
                  <div>Cancellation Fee: <strong>₹{quote.cancellationFee}</strong></div>
                  <div>Refund Amount: <strong>₹{quote.refundAmount}</strong></div>
                  <div>Provider Compensation: <strong>₹{quote.providerCompensation}</strong></div>
                </div>
              </div>
            )}
            {['Completed', 'Cancelled', 'Rejected'].includes(bookingStatus) ? (
              <NoticeBanner>This booking is already {bookingStatus} and cannot be cancelled again.</NoticeBanner>
            ) : (
              <form onSubmit={handleCancelWithPolicy} className="space-y-3">
                <FormField label="Cancellation Reason" required>
                  <textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} className={textareaClassName} rows={2} required minLength={3} />
                </FormField>
                <Button type="submit" variant="danger" disabled={busy || cancelReason.trim().length < 3}>
                  Confirm Cancellation
                </Button>
              </form>
            )}
          </div>
        )}

        {tab === 'noshow' && (
          <form onSubmit={handleNoShow} className="space-y-3">
            <NoticeBanner>
              Report a {userRole === 'partner' ? 'customer' : 'service provider'} no-show. Administrators review timestamps and evidence before applying any penalty or refund.
            </NoticeBanner>
            <FormField label="Details & Arrival Notes" required>
              <textarea value={noShowDesc} onChange={(e) => setNoShowDesc(e.target.value)} className={textareaClassName} rows={3} required minLength={5} />
            </FormField>
            <AttachmentUploadField
              label="No-show evidence photo (optional)"
              value={noShowEvidenceUrl}
              onChange={setNoShowEvidenceUrl}
              disabled={busy}
            />
            <Button type="submit" disabled={busy || noShowDesc.trim().length < 5}>Submit No-Show Report</Button>
          </form>
        )}

        {tab === 'dispute' && (
          <div className="space-y-4">
            {disputes.length > 0 && (
              <div className="space-y-2">
                {disputes.map((d) => (
                  <div key={d.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                    <div className="flex justify-between">
                      <span className="font-semibold text-[#0F2342]">{d.disputeType.replace('_', ' ')}</span>
                      <span className="text-xs font-semibold uppercase text-slate-600">{d.status}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600">{d.reason}</p>
                    <p className="mt-1 text-xs">Requested: ₹{d.requestedAmount} · Approved: ₹{d.approvedAmount}</p>
                    {d.evidenceUrl && (
                      <a href={d.evidenceUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-[#0F2342] underline">
                        View attached evidence
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
            <form onSubmit={handleDispute} className="grid gap-3 sm:grid-cols-2">
              <FormField label="Type">
                <select value={disputeType} onChange={(e) => setDisputeType(e.target.value)} className={selectClassName}>
                  <option value="refund_request">Refund Request</option>
                  <option value="service_quality">Service Quality</option>
                  <option value="overcharge">Overcharge</option>
                  <option value="cancellation_fee">Cancellation Fee</option>
                  <option value="other">Other</option>
                </select>
              </FormField>
              <FormField label="Requested Amount (₹)">
                <input type="number" min={0} max={quotedAmount} value={disputeAmt} onChange={(e) => setDisputeAmt(e.target.value)} className={inputClassName} />
              </FormField>
              <div className="sm:col-span-2">
                <FormField label="Explanation" required>
                  <textarea value={disputeReason} onChange={(e) => setDisputeReason(e.target.value)} className={textareaClassName} rows={2} required minLength={5} />
                </FormField>
              </div>
              <div className="sm:col-span-2">
                <AttachmentUploadField
                  label="Evidence photo (optional)"
                  value={disputeEvidenceUrl}
                  onChange={setDisputeEvidenceUrl}
                  disabled={busy}
                />
              </div>
              <div className="sm:col-span-2">
                <Button type="submit" disabled={busy || disputeReason.trim().length < 5}>Submit Refund / Dispute</Button>
              </div>
            </form>
          </div>
        )}

        {tab === 'coupon' && userRole === 'customer' && (
          <form onSubmit={handleApplyCoupon} className="space-y-3">
            <FormField label="Coupon Code" required>
              <input value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} placeholder="e.g. WELCOME100" className={inputClassName} />
            </FormField>
            <Button type="submit" disabled={busy || !couponCode.trim()}>Apply Coupon</Button>
          </form>
        )}
      </div>
    </Modal>
  );
}
