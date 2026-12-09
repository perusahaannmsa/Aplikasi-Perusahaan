import React, { useState } from 'react';
import { Download, Smartphone, Share, X, PlusSquare } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showInstructions, setShowInstructions] = useState(false);

  if (isInstalled) return null;
  if (!isInstallable && !isIOS) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await promptInstall();
    } else if (isIOS) {
      setShowInstructions(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`flex items-center gap-1.5 py-1.5 px-2.5 sm:px-3 rounded-xl bg-stone-900 hover:bg-stone-800 text-amber-300 border border-stone-700 transition cursor-pointer shadow-3xs text-xs font-bold font-sans whitespace-nowrap shrink-0 ${className}`}
        title={
          isIOS
            ? 'Cara pasang Portal NMSA ke Layar Utama iPhone / iPad'
            : 'Install Portal NMSA sebagai Aplikasi di HP atau Laptop'
        }
      >
        {isIOS ? <Smartphone size={14} className="shrink-0" /> : <Download size={14} className="shrink-0" />}
        <span className="hidden md:inline">Install App</span>
      </button>

      {showInstructions && isIOS && (
        <div
          className="fixed inset-0 z-[2000] bg-stone-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowInstructions(false)}
        >
          <div
            className="bg-white rounded-3xl max-w-sm w-full p-6 shadow-2xl border border-stone-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl bg-stone-900 text-amber-300">
                  <Smartphone size={18} />
                </div>
                <div>
                  <h3 className="text-sm font-black text-stone-900 font-sans">
                    Pasang ke Layar Utama (iOS)
                  </h3>
                  <p className="text-xs text-stone-500">
                    Buka penuh seperti aplikasi native di iPhone / iPad
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInstructions(false)}
                className="p-1.5 rounded-xl text-stone-400 hover:text-stone-800 hover:bg-stone-100 cursor-pointer"
                aria-label="Tutup"
              >
                <X size={16} />
              </button>
            </div>

            <ol className="space-y-3 text-xs text-stone-700 leading-relaxed">
              <li className="flex items-start gap-2.5 p-2.5 rounded-xl bg-stone-50 border border-stone-200">
                <span className="w-5 h-5 rounded-full bg-stone-900 text-amber-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                  1
                </span>
                <span>
                  Ketuk tombol <strong className="inline-flex items-center gap-1"><Share size={12} /> Bagikan (Share)</strong> di bar bawah Safari.
                </span>
              </li>
              <li className="flex items-start gap-2.5 p-2.5 rounded-xl bg-stone-50 border border-stone-200">
                <span className="w-5 h-5 rounded-full bg-stone-900 text-amber-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                  2
                </span>
                <span>
                  Pilih <strong className="inline-flex items-center gap-1"><PlusSquare size={12} /> Tambah ke Layar Utama</strong> (<em>Add to Home Screen</em>).
                </span>
              </li>
              <li className="flex items-start gap-2.5 p-2.5 rounded-xl bg-stone-50 border border-stone-200">
                <span className="w-5 h-5 rounded-full bg-stone-900 text-amber-300 text-[11px] font-bold flex items-center justify-center shrink-0">
                  3
                </span>
                <span>
                  Ketuk <strong>Tambah</strong> di pojok kanan atas untuk menyelesaikan pemasangan.
                </span>
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowInstructions(false)}
              className="w-full py-2.5 rounded-2xl bg-stone-900 hover:bg-stone-800 text-white text-xs font-bold transition cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
};
