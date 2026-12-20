import React, { useState } from 'react';
import { Camera, Info, Trash2 } from 'lucide-react';
import type { PartsExpectation } from '../../shared/types.ts';
import { uploadSinglePhoto } from '../../lib/api.ts';
import {
  FormField,
  NoticeBanner,
  SafeImage,
  inputClassName,
  textareaClassName,
} from '../ui/index.ts';

export const BookingRequirementsFields: React.FC<{
  problemDescription: string;
  onProblemChange: (val: string) => void;
  partsExpectation: PartsExpectation;
  onPartsExpectationChange: (val: PartsExpectation) => void;
  knownPartName: string;
  onKnownPartNameChange: (val: string) => void;
  requirementPhotoUrl: string | null;
  onRequirementPhotoChange: (val: string | null) => void;
  customerNotes: string;
  onCustomerNotesChange: (val: string) => void;
  onError: (msg: string) => void;
}> = ({
  problemDescription,
  onProblemChange,
  partsExpectation,
  onPartsExpectationChange,
  knownPartName,
  onKnownPartNameChange,
  requirementPhotoUrl,
  onRequirementPhotoChange,
  customerNotes,
  onCustomerNotesChange,
  onError,
}) => {
  const [uploading, setUploading] = useState(false);

  const handlePhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadSinglePhoto(file);
      onRequirementPhotoChange(url);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to upload photo.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h4 className="font-display text-sm font-bold text-[#0F2342]">
            Help Your Service Provider Prepare (Optional)
          </h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Sharing a quick note or photo helps your technician bring the right tools or parts.
          </p>
        </div>
      </div>

      <FormField label="What problem are you facing?" htmlFor="req-problem">
        <textarea
          id="req-problem"
          rows={2}
          value={problemDescription}
          onChange={(e) => onProblemChange(e.target.value)}
          placeholder="Example: Kitchen sink pipe is leaking slowly under the counter..."
          className={textareaClassName}
        />
      </FormField>

      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-700">
          Do you think replacement parts or materials might be needed?
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(
            [
              { value: 'no', label: 'No parts expected' },
              { value: 'yes', label: 'Yes, parts needed' },
              { value: 'unsure', label: 'Not sure yet' },
            ] as Array<{ value: PartsExpectation; label: string }>
          ).map((opt) => {
            const active = partsExpectation === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onPartsExpectationChange(opt.value)}
                className={`rounded-lg border px-3 py-2.5 text-left text-xs font-semibold transition-colors ${
                  active
                    ? 'border-[#0F2342] bg-[#0F2342] text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {partsExpectation !== 'no' && (
        <FormField
          label="If you know the part name, enter it here (optional)"
          htmlFor="req-known-part"
        >
          <input
            id="req-known-part"
            value={knownPartName}
            onChange={(e) => onKnownPartNameChange(e.target.value)}
            placeholder="Example: 1/2 inch brass valve, ceiling fan capacitor, flush tank siphon"
            className={inputClassName}
          />
        </FormField>
      )}

      <div className="space-y-2">
        <p className="text-xs font-semibold text-slate-700">
          Upload a photo of the issue (optional)
        </p>
        {requirementPhotoUrl ? (
          <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2.5">
            <div className="h-16 w-24 rounded-md overflow-hidden border border-slate-200 shrink-0 bg-slate-100">
              <SafeImage src={requirementPhotoUrl} alt="Uploaded issue preview" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#0F2342]">Issue photo attached</p>
              <p className="text-[11px] text-slate-500">
                Visible only to you, your assigned technician, and city support.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onRequirementPhotoChange(null)}
              className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 transition-colors"
              aria-label="Remove issue photo"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-[#0F2342] hover:border-[#0F2342] transition-colors">
            <Camera className="h-4 w-4 text-[#EA580C]" aria-hidden="true" />
            <span>{uploading ? 'Uploading photo...' : 'Choose Photo (JPG / PNG / WebP)'}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              disabled={uploading}
              onChange={(e) => handlePhotoUpload(e.target.files?.[0])}
            />
          </label>
        )}
      </div>

      <FormField label="Additional instructions for visit / access (optional)" htmlFor="req-notes">
        <input
          id="req-notes"
          value={customerNotes}
          onChange={(e) => onCustomerNotesChange(e.target.value)}
          placeholder="Gate code, contact person at home, parking note..."
          className={inputClassName}
        />
      </FormField>

      <NoticeBanner tone="info">
        <span className="inline-flex items-start gap-1.5">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Final parts and any extra work may only become clear after on-site inspection. Your technician must submit an itemized estimate and receive your approval before doing any chargeable extra work.
          </span>
        </span>
      </NoticeBanner>
    </div>
  );
};
