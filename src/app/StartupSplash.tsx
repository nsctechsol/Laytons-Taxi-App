import { useCallback, useEffect, useRef, useState } from 'react';

const STILL_MS = 1100;
const FALLBACK_MS = 9000;

/**
 * Full-screen intro. The approved street clip plays once, horn included,
 * then the app appears. A still stands in when motion is reduced.
 */
export const StartupSplash: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [leaving, setLeaving] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const fillRef = useRef<HTMLVideoElement>(null);
  const finished = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A tall or very wide screen would crop the title under object-fit: cover.
  const needsFill =
    typeof window !== 'undefined' &&
    window.matchMedia('(max-aspect-ratio: 11/10), (min-aspect-ratio: 2/1)').matches;

  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    setLeaving(true);
    window.setTimeout(() => onDoneRef.current(), 300);
  }, []);

  useEffect(() => {
    if (reduced) {
      const leaveTimer = window.setTimeout(() => setLeaving(true), Math.max(400, STILL_MS - 280));
      const doneTimer = window.setTimeout(() => onDoneRef.current(), STILL_MS);
      return () => {
        window.clearTimeout(leaveTimer);
        window.clearTimeout(doneTimer);
      };
    }

    const video = videoRef.current;
    const fill = fillRef.current;
    let cancelled = false;
    const fallback = window.setTimeout(() => finish(), FALLBACK_MS);

    const start = async () => {
      if (!video || cancelled) return;
      // The horn is this clip's own audio. The blurred copy stays silent.
      video.muted = false;
      video.volume = 1;
      if (fill) {
        fill.muted = true;
        void fill.play().catch(() => {});
      }
      try {
        await video.play();
      } catch {
        if (cancelled || !video) return;
        video.muted = true;
        try {
          await video.play();
        } catch {
          if (!cancelled) finish();
        }
      }
    };
    void start();

    const sync = window.setInterval(() => {
      const main = videoRef.current;
      const backdrop = fillRef.current;
      if (!main || !backdrop || main.paused) return;
      if (Math.abs(backdrop.currentTime - main.currentTime) > 0.12) {
        backdrop.currentTime = main.currentTime;
      }
    }, 200);

    return () => {
      cancelled = true;
      window.clearInterval(sync);
      window.clearTimeout(fallback);
      video?.pause();
      fill?.pause();
    };
  }, [finish, reduced]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        if (!cancelled) await StatusBar.setStyle({ style: Style.Dark });
      } catch {
        // browser build has no status bar plugin
      }
    })();
    return () => {
      cancelled = true;
      void import('@capacitor/status-bar')
        .then(({ StatusBar, Style }) => StatusBar.setStyle({ style: Style.Light }))
        .catch(() => {});
    };
  }, []);

  return (
    <div
      className={`startup-splash fixed inset-0 z-[120] bg-[#0b1220] transition-opacity duration-300 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
      role="img"
      aria-label="Layton's Taxi. Ride With Us."
    >
      <img src="/startup-poster.jpg" alt="" className="startup-fill" />
      {reduced ? (
        <img src="/startup-poster.jpg" alt="" className="startup-clip" />
      ) : (
        <>
          {needsFill ? (
            <video
              ref={fillRef}
              className="startup-fill"
              src="/startup.mp4"
              poster="/startup-poster.jpg"
              muted
              playsInline
              preload="auto"
              aria-hidden="true"
            />
          ) : null}
          <video
            ref={videoRef}
            className="startup-clip"
            src="/startup.mp4"
            poster="/startup-poster.jpg"
            playsInline
            preload="auto"
            disablePictureInPicture
            onEnded={finish}
            onError={finish}
          />
        </>
      )}
    </div>
  );
};
