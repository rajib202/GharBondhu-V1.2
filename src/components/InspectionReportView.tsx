import React, { useState } from 'react';
import { Printer, Upload } from 'lucide-react';
import type { InspectionCondition, InspectionReportRecord, PropertyRecord } from '../shared/types.ts';
import { apiFetch, formatDateShort, uploadSinglePhoto } from '../lib/api.ts';
import { SafeImage, StatusLabel } from './ui/Primitives.tsx';

export const InspectionReportCard: React.FC<{ report: InspectionReportRecord }> = ({ report }) => (
  <article className="rounded-xl border border-slate-200 bg-white overflow-hidden">
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 bg-slate-50/70 px-5 py-4">
      <div>
        <p className="text-xs text-slate-500">
          {report.propertyLocality} · Inspected {formatDateShort(report.inspectionDate)} · Inspector: {report.inspectorName}
        </p>
        <h3 className="mt-0.5 font-display text-base font-bold text-[#0F2342]">{report.propertyLabel}</h3>
      </div>
      <div className="flex items-center gap-3">
        <StatusLabel status={report.overallCondition} />
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 print:hidden"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print
        </button>
      </div>
    </div>

    <div className="p-5 space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
        <div className="border-b border-slate-100 pb-3">
          <p className="text-xs font-semibold text-slate-500">Doors &amp; Windows</p>
          <p className="mt-1 text-slate-800">{report.doorsWindowsStatus}</p>
        </div>
        <div className="border-b border-slate-100 pb-3">
          <p className="text-xs font-semibold text-slate-500">Visible Electrical Issues</p>
          <p className="mt-1 text-slate-800">{report.electricalIssues}</p>
        </div>
        <div className="border-b border-slate-100 pb-3">
          <p className="text-xs font-semibold text-slate-500">Visible Plumbing Issues</p>
          <p className="mt-1 text-slate-800">{report.plumbingIssues}</p>
        </div>
        <div className="border-b border-slate-100 pb-3">
          <p className="text-xs font-semibold text-slate-500">Water Leakage</p>
          <p className="mt-1 text-slate-800">{report.waterLeakageStatus}</p>
        </div>
        <div className="border-b border-slate-100 pb-3">
          <p className="text-xs font-semibold text-slate-500">Cleanliness</p>
          <p className="mt-1 text-slate-800">{report.cleanlinessStatus}</p>
        </div>
        <div className="border-b border-slate-100 pb-3">
          <p className="text-xs font-semibold text-slate-500">Inspection Date</p>
          <p className="mt-1 font-mono text-slate-800">{formatDateShort(report.inspectionDate)}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
        <div>
          <p className="text-xs font-semibold text-slate-500">General Observations</p>
          <p className="mt-1 leading-relaxed text-slate-700">{report.generalObservations}</p>
        </div>
        {report.inspectorNotes && (
          <div>
            <p className="text-xs font-semibold text-slate-500">Inspector Notes</p>
            <p className="mt-1 leading-relaxed text-slate-700">{report.inspectorNotes}</p>
          </div>
        )}
      </div>

      {report.photos.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-slate-500 mb-2">Site Photographs ({report.photos.length})</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {report.photos.map((photo) => (
              <figure key={photo.id} className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
                <div className="aspect-[4/3]">
                  <SafeImage src={photo.photoUrl} alt={photo.caption || report.propertyLabel} className="h-full w-full object-cover" />
                </div>
                {photo.caption && (
                  <figcaption className="px-2.5 py-1.5 text-[11px] text-slate-600">{photo.caption}</figcaption>
                )}
              </figure>
            ))}
          </div>
        </div>
      )}
    </div>
  </article>
);

export const CreateInspectionForm: React.FC<{
  properties: { id: number; label: string; bookingId?: number | null }[] | PropertyRecord[];
  onCreated: () => void;
}> = ({ properties, onCreated }) => {
  const [propertyId, setPropertyId] = useState<string>(properties[0] ? String(properties[0].id) : '');
  const [inspectionDate, setInspectionDate] = useState(new Date().toISOString().slice(0, 10));
  const [overallCondition, setOverallCondition] = useState<InspectionCondition>('Good');
  const [doorsWindowsStatus, setDoorsWindowsStatus] = useState('');
  const [electricalIssues, setElectricalIssues] = useState('');
  const [plumbingIssues, setPlumbingIssues] = useState('');
  const [waterLeakageStatus, setWaterLeakageStatus] = useState('');
  const [cleanlinessStatus, setCleanlinessStatus] = useState('');
  const [generalObservations, setGeneralObservations] = useState('');
  const [inspectorNotes, setInspectorNotes] = useState('');
  const [photos, setPhotos] = useState<{ photoUrl: string; caption: string }[]>([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const url = await uploadSinglePhoto(file);
      setPhotos((prev) => [...prev, { photoUrl: url, caption: file.name.replace(/\.[^.]+$/, '') }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!propertyId) {
      setError('Select a property.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await apiFetch('/api/inspections', {
        method: 'POST',
        body: JSON.stringify({
          propertyId: Number(propertyId),
          inspectionDate,
          overallCondition,
          doorsWindowsStatus,
          electricalIssues,
          plumbingIssues,
          waterLeakageStatus,
          cleanlinessStatus,
          generalObservations,
          inspectorNotes,
          photos,
        }),
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</div>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Property</label>
          <select
            required
            value={propertyId}
            onChange={(e) => setPropertyId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="">Select property...</option>
            {properties.map((p) => (
              <option key={p.id} value={p.id}>{p.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Inspection Date</label>
          <input
            type="date"
            required
            value={inspectionDate}
            onChange={(e) => setInspectionDate(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Property Condition</label>
          <select
            value={overallCondition}
            onChange={(e) => setOverallCondition(e.target.value as InspectionCondition)}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          >
            <option value="Excellent">Excellent</option>
            <option value="Good">Good</option>
            <option value="Needs Attention">Needs Attention</option>
            <option value="Urgent Repair">Urgent Repair</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Doors &amp; Windows</label>
          <input
            required
            value={doorsWindowsStatus}
            onChange={(e) => setDoorsWindowsStatus(e.target.value)}
            placeholder="Locks, hinges, frames, grills..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Visible Electrical Issues</label>
          <input
            required
            value={electricalIssues}
            onChange={(e) => setElectricalIssues(e.target.value)}
            placeholder="DB box, switches, inverter, wiring..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Visible Plumbing Issues</label>
          <input
            required
            value={plumbingIssues}
            onChange={(e) => setPlumbingIssues(e.target.value)}
            placeholder="Taps, sinks, overhead tank valves..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Water Leakage</label>
          <input
            required
            value={waterLeakageStatus}
            onChange={(e) => setWaterLeakageStatus(e.target.value)}
            placeholder="Damp patches, seepage, terrace drainage..."
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Cleanliness</label>
        <input
          required
          value={cleanlinessStatus}
          onChange={(e) => setCleanlinessStatus(e.target.value)}
          placeholder="Rooms, balconies, courtyard condition..."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">General Observations</label>
        <textarea
          required
          rows={2}
          value={generalObservations}
          onChange={(e) => setGeneralObservations(e.target.value)}
          placeholder="Perimeter, meter readings, overall summary..."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 mb-1">Inspector Notes / Recommendations</label>
        <textarea
          rows={2}
          value={inspectorNotes}
          onChange={(e) => setInspectorNotes(e.target.value)}
          placeholder="Recommended preventive repairs before next visit..."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </div>

      <div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
          {uploading ? 'Uploading photo...' : 'Attach Inspection Photo'}
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoUpload} className="hidden" disabled={uploading} />
        </label>
        {photos.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {photos.map((p, idx) => (
              <div key={p.photoUrl} className="flex items-center gap-2 rounded-lg border border-slate-200 p-1.5 bg-white text-xs">
                <img src={p.photoUrl} alt="Uploaded" className="h-10 w-10 rounded object-cover" />
                <input
                  value={p.caption}
                  onChange={(e) =>
                    setPhotos((prev) => prev.map((item, i) => (i === idx ? { ...item, caption: e.target.value } : item)))
                  }
                  placeholder="Caption"
                  className="w-28 border-b border-slate-200 text-xs focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-rose-600 px-1"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="rounded-lg bg-[#EA580C] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#C2410C] disabled:opacity-60"
      >
        {submitting ? 'Publishing Report...' : 'Publish Inspection Report'}
      </button>
    </form>
  );
};
