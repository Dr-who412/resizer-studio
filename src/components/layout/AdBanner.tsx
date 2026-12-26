import React, { useEffect, useState, useRef } from 'react';
import { X, Settings, ExternalLink, Info, Check } from 'lucide-react';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

interface AdBannerProps {
  placementKey?: 'topLeaderboard' | 'inlineSection' | 'bottomBanner';
  className?: string;
  defaultClient?: string;
  defaultSlot?: string;
}

export const AdBanner: React.FC<AdBannerProps> = ({
  className = '',
  defaultClient,
  defaultSlot,
}) => {
  const [isDismissed, setIsDismissed] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [clientId, setClientId] = useState<string>(() => {
    try {
      return (
        defaultClient ||
        localStorage.getItem('adsense_client_id') ||
        (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GOOGLE_ADSENSE_CLIENT_ID ||
        ''
      );
    } catch {
      return defaultClient || '';
    }
  });

  const [slotId, setSlotId] = useState<string>(() => {
    try {
      return (
        defaultSlot ||
        localStorage.getItem('adsense_slot_id') ||
        (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GOOGLE_ADSENSE_SLOT_ID ||
        ''
      );
    } catch {
      return defaultSlot || '';
    }
  });

  const [tempClientId, setTempClientId] = useState(clientId);
  const [tempSlotId, setTempSlotId] = useState(slotId);
  const [isLiveAdLoaded, setIsLiveAdLoaded] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const adRef = useRef<HTMLModElement | null>(null);

  // Load Google AdSense Script when clientId is provided
  useEffect(() => {
    if (!clientId) {
      setIsLiveAdLoaded(false);
      return;
    }

    const scriptId = 'google-adsense-script';
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;

    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${clientId}`;
      script.async = true;
      script.crossOrigin = 'anonymous';
      document.head.appendChild(script);
    }

    // Attempt to push ad
    try {
      if (typeof window !== 'undefined' && adRef.current) {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
        setIsLiveAdLoaded(true);
      }
    } catch {
      // Ad blocker or script blocked
      setIsLiveAdLoaded(false);
    }
  }, [clientId, slotId]);

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanClient = tempClientId.trim();
    const cleanSlot = tempSlotId.trim();

    setClientId(cleanClient);
    setSlotId(cleanSlot);

    try {
      if (cleanClient) {
        localStorage.setItem('adsense_client_id', cleanClient);
      } else {
        localStorage.removeItem('adsense_client_id');
      }

      if (cleanSlot) {
        localStorage.setItem('adsense_slot_id', cleanSlot);
      } else {
        localStorage.removeItem('adsense_slot_id');
      }
    } catch {
      // ignore
    }

    setSaveSuccess(true);
    setTimeout(() => {
      setSaveSuccess(false);
      setShowConfig(false);
    }, 1200);
  };

  if (isDismissed) {
    return null;
  }

  const hasRealAd = Boolean(clientId && slotId);

  return (
    <div className={`relative w-full mx-auto max-w-4xl my-4 transition-all ${className}`}>
      {/* Container - constrained to small/compact height (max 90px on desktop, ~60px on mobile) */}
      <div className="relative overflow-hidden rounded-xl border border-zinc-200/90 dark:border-zinc-800/90 bg-white/95 dark:bg-zinc-900/95 shadow-xs backdrop-blur-xs">
        
        {/* Top micro metadata bar */}
        <div className="flex items-center justify-between px-3 py-1 bg-zinc-100/70 dark:bg-zinc-950/60 border-b border-zinc-200/60 dark:border-zinc-800/60 text-[10px] text-zinc-400">
          <div className="flex items-center gap-1.5 font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="font-semibold text-zinc-500 dark:text-zinc-400">Google Ads</span>
            <span className="text-zinc-300 dark:text-zinc-700">|</span>
            <span>Banner (Compact)</span>
            {hasRealAd && (
              <span className="text-emerald-600 dark:text-emerald-400 font-mono text-[9px] bg-emerald-50 dark:bg-emerald-950/50 px-1.5 py-0.2 rounded">
                Live
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setTempClientId(clientId);
                setTempSlotId(slotId);
                setShowConfig(!showConfig);
              }}
              title="Configure Google AdSense ID / Slot"
              className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors p-0.5 rounded"
            >
              <Settings className="w-3 h-3" />
            </button>
            <button
              onClick={() => setIsDismissed(true)}
              title="Hide banner"
              className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors p-0.5 rounded"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Ad Unit Area - strictly capped at 90px max height */}
        <div className="min-h-[55px] max-h-[90px] h-[75px] sm:h-[80px] flex items-center justify-center p-2 relative overflow-hidden">
          
          {hasRealAd ? (
            /* Real Google AdSense responsive ins tag */
            <div className="w-full h-full flex items-center justify-center overflow-hidden">
              <ins
                ref={adRef}
                className="adsbygoogle"
                style={{
                  display: 'inline-block',
                  width: '100%',
                  maxWidth: '728px',
                  height: '75px',
                  maxHeight: '80px',
                }}
                data-ad-client={clientId}
                data-ad-slot={slotId}
                data-ad-format="horizontal"
                data-full-width-responsive="true"
              />
              {!isLiveAdLoaded && (
                <div className="text-[11px] text-zinc-400 font-mono">
                  Loading Google Ad...
                </div>
              )}
            </div>
          ) : (
            /* Clean Compact Google Ads Default Banner Display */
            <a
              href="https://cloud.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="group w-full h-full flex items-center justify-between gap-4 px-3 py-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/40 rounded-lg transition-colors cursor-pointer"
            >
              {/* Left Logo / Icon */}
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 shrink-0 rounded-lg bg-gradient-to-br from-blue-500 via-amber-400 to-emerald-500 p-0.5 flex items-center justify-center shadow-xs">
                  <div className="w-full h-full bg-white dark:bg-zinc-900 rounded-[6px] flex items-center justify-center font-bold text-xs">
                    <span className="text-blue-500">G</span>
                    <span className="text-rose-500">o</span>
                    <span className="text-amber-500">o</span>
                    <span className="text-blue-500">g</span>
                    <span className="text-emerald-500">l</span>
                    <span className="text-rose-500">e</span>
                  </div>
                </div>

                {/* Ad Content */}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 bg-amber-500/10 dark:bg-amber-400/10 px-1 py-0.5 rounded">
                      Ad
                    </span>
                    <h4 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                      Google Cloud for Startups & Developers
                    </h4>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                    Scale your applications with $300 in free credits and high-performance developer infrastructure.
                  </p>
                </div>
              </div>

              {/* Action Button */}
              <div className="shrink-0 flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 px-3 py-1.5 rounded-lg border border-blue-200/50 dark:border-blue-800/50 transition-colors">
                <span>Learn More</span>
                <ExternalLink className="w-3 h-3" />
              </div>
            </a>
          )}
        </div>

        {/* Optional In-Banner Quick Settings Popdown */}
        {showConfig && (
          <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 text-xs">
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold text-zinc-800 dark:text-zinc-200 flex items-center gap-1">
                <Info className="w-3.5 h-3.5 text-blue-500" />
                Google AdSense Configuration
              </span>
              <button
                type="button"
                onClick={() => setShowConfig(false)}
                className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <form onSubmit={handleSaveConfig} className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] font-mono text-zinc-500 block mb-0.5">
                    Publisher Client ID (ca-pub-XXXXXXXXXXXX)
                  </label>
                  <input
                    type="text"
                    placeholder="ca-pub-1234567890123456"
                    value={tempClientId}
                    onChange={(e) => setTempClientId(e.target.value)}
                    className="w-full px-2.5 py-1 text-xs font-mono rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-mono text-zinc-500 block mb-0.5">
                    Ad Slot ID (10 digits)
                  </label>
                  <input
                    type="text"
                    placeholder="1234567890"
                    value={tempSlotId}
                    onChange={(e) => setTempSlotId(e.target.value)}
                    className="w-full px-2.5 py-1 text-xs font-mono rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[10px] text-zinc-400">
                  Settings are saved locally in browser storage.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTempClientId('');
                      setTempSlotId('');
                    }}
                    className="px-2 py-1 text-[11px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
                  >
                    Reset to Demo
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 rounded hover:opacity-90 transition-opacity"
                  >
                    {saveSuccess ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span>Saved</span>
                      </>
                    ) : (
                      <span>Apply AdSense IDs</span>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

      </div>
    </div>
  );
};
