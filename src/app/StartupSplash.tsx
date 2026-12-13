import { useCallback, useEffect, useRef, useState } from 'react';

const STILL_MS = 1100;
const FALLBACK_MS = 9000;

function markInline(video: HTMLVideoElement) {
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', 'true');
  video.volume = 1;
}

/** Phones only autoplay when the muted attribute is set, not just the property. */
function playMuted(video: HTMLVideoElement): Promise<void> {
  video.muted = true;
  video.defaultMuted = true;
  video.setAttribute('muted', '');
  markInline(video);
  return video.play();
}

/**
 * iOS rejects a second play() after an unmuted attempt was denied.
 * Reloading with the muted attribute set lets the same clip start.
 */
async function playMutedFresh(video: HTMLVideoElement): Promise<void> {
  video.muted = true;
  video.defaultMuted = true;
  video.setAttribute('muted', '');
  markInline(video);
  await new Promise<void>((resolve) => {
    let timer = 0;
    const done = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', done);
      video.removeEventListener('error', done);
      resolve();
    };
    video.addEventListener('loadeddata', done);
    video.addEventListener('error', done);
    timer = window.setTimeout(done, 1500);
    video.load();
  });
  await playMuted(video);
}

/**
 * Full-screen intro. A vertical street clip plays once, horn included,
 * then the app appears. A still stands in when motion is reduced.
 */
export const StartupSplash: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const [leaving, setLeaving] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const finished = useRef(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const reduced =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
    if (!video) return;
    let cancelled = false;
    let soundDenied = false;
    let soundSettled = false;
    const fallback = window.setTimeout(() => finish(), FALLBACK_MS);

    const start = async () => {
      if (cancelled) return;
      markInline(video);
      // The horn is this clip's own audio. Ask for it on load.
      video.muted = false;
      video.removeAttribute('muted');
      try {
        await video.play();
        if (cancelled) return;
        if (video.paused) {
          soundDenied = true;
          await playMuted(video);
        }
      } catch (err) {
        if (cancelled) return;
        // A strict-mode remount pauses the element and aborts the in-flight play.
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // Phones block unmuted autoplay. Play muted so the poster does not stay up.
        soundDenied = true;
        try {
          await playMuted(video);
        } catch (mutedErr) {
          if (cancelled) return;
          if (mutedErr instanceof DOMException && mutedErr.name === 'AbortError') return;
          try {
            await playMutedFresh(video);
          } catch {
            // Last resort: the 9s fallback still lets the app open.
          }
        }
      } finally {
        soundSettled = true;
      }
    };
    void start();

    // A play() promise that never settles would leave the poster on screen.
    const nudge = window.setInterval(() => {
      if (cancelled || finished.current || !soundDenied || !video.paused) return;
      void playMuted(video).catch(() => {});
    }, 400);
    const hung = window.setInterval(() => {
      if (cancelled || finished.current || soundSettled || !video.paused) return;
      if (video.readyState < 2 || video.currentTime > 0) return;
      soundDenied = true;
      soundSettled = true;
      void playMuted(video).catch(() => {});
    }, 350);

    const dropPoster = () => {
      video.removeAttribute('poster');
    };
    video.addEventListener('playing', dropPoster);

    // The horn can start on the first tap while this splash is still up.
    const unmute = () => {
      if (cancelled || finished.current) return;
      soundDenied = false;
      video.muted = false;
      video.defaultMuted = false;
      video.removeAttribute('muted');
      video.volume = 1;
      void video.play().catch(() => {
        video.muted = true;
        video.defaultMuted = true;
        video.setAttribute('muted', '');
        void video.play().catch(() => {});
      });
    };
    document.addEventListener('pointerdown', unmute, true);
    document.addEventListener('touchend', unmute, true);

    return () => {
      cancelled = true;
      window.clearTimeout(fallback);
      window.clearInterval(nudge);
      window.clearInterval(hung);
      document.removeEventListener('pointerdown', unmute, true);
      document.removeEventListener('touchend', unmute, true);
      video.removeEventListener('playing', dropPoster);
      video.pause();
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
      className={`startup-splash fixed inset-0 z-[120] transition-opacity duration-300 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
      role="img"
      aria-label="Layton's Taxi. Ride With Us."
    >
      <div className="startup-frame">
        {reduced ? (
          <img src="/startup-poster.jpg" alt="" className="startup-clip" />
        ) : (
          <video
            ref={videoRef}
            className="startup-clip"
            src="/startup.mp4"
            poster="/startup-poster.jpg"
            playsInline
            preload="auto"
            disablePictureInPicture
            onEnded={finish}
            onError={() => {
              const mediaError = videoRef.current?.error;
              // load() aborts the previous fetch. That is not a broken file.
              if (!mediaError || mediaError.code === MediaError.MEDIA_ERR_ABORTED) return;
              finish();
            }}
          />
        )}
      </div>
    </div>
  );
};
