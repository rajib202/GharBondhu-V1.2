import React, { useRef, useState } from 'react';
import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { ErrorBanner } from '../ui/index.ts';

interface Props {
  label?: string;
  value: string | null;
  onChange: (url: string | null) => void;
  disabled?: boolean;
  helperText?: string;
}

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function AttachmentUploadField({
  label = 'Attachment / Evidence Photo (optional)',
  value,
  onChange,
  disabled,
  helperText = 'JPG, PNG, or WebP · Max 5 MB',
}: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('Please select a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('Image exceeds the 5 MB limit.');
      return;
    }

    const formData = new FormData();
    formData.append('photo', file);

    setUploading(true);
    setProgress(0);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/upload-photo');
    xhr.setRequestHeader('X-Requested-With', 'GharBondhu');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        setProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      setUploading(false);
      setProgress(0);
      try {
        const data = JSON.parse(xhr.responseText || '{}') as { url?: string; error?: string };
        if (xhr.status >= 200 && xhr.status < 300 && data.url) {
          onChange(data.url);
        } else {
          setError(data.error || 'Upload failed. Please try again.');
        }
      } catch {
        setError('Upload failed. Please try again.');
      }
      if (inputRef.current) inputRef.current.value = '';
    };
    xhr.onerror = () => {
      setUploading(false);
      setProgress(0);
      setError('Network error while uploading image.');
      if (inputRef.current) inputRef.current.value = '';
    };
    xhr.send(formData);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-700">{label}</span>
        <span className="text-[11px] text-slate-500">{helperText}</span>
      </div>

      {value ? (
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2">
          <img
            src={value}
            alt="Uploaded attachment preview"
            className="h-14 w-14 rounded-lg border border-slate-200 object-cover bg-white"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[#0F2342]">Uploaded image ready</p>
            <p className="truncate text-[11px] text-slate-500">{value}</p>
          </div>
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => onChange(null)}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            disabled={disabled || uploading}
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-[#0F2342] hover:text-[#0F2342] disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Uploading {progress > 0 ? `${progress}%` : '...'}
              </>
            ) : (
              <>
                <ImagePlus className="h-3.5 w-3.5" />
                Choose Image
              </>
            )}
          </button>
          {uploading && (
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full bg-[#0F2342] transition-all"
                style={{ width: `${Math.max(8, progress)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {error && <ErrorBanner message={error} />}
    </div>
  );
}
