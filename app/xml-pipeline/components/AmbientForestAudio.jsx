'use client';

import { useEffect, useRef } from 'react';
import { supabase } from '@/app/lib/supabaseClient';

const AUDIO_SRC = '/audio/ambient-forest.mp3';
const TARGET_VOLUME = 0.05;
const FADE_DURATION_MS = 2200;
const ENFORCE_AUTH = String(process.env.NEXT_PUBLIC_ENFORCE_AUTH || 'false').toLowerCase() === 'true';

export default function AmbientForestAudio() {
  const audioRef = useRef(null);
  const fadeRafRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    let isDisposed = false;
    let isSignedOut = false;
    let unlockBound = false;

    const audio = new Audio(AUDIO_SRC);
    audio.loop = true;
    audio.preload = 'auto';
    audio.volume = 0;
    audioRef.current = audio;

    const cancelFade = () => {
      if (fadeRafRef.current) {
        cancelAnimationFrame(fadeRafRef.current);
        fadeRafRef.current = null;
      }
    };

    const fadeInVolume = () => {
      cancelFade();
      const startTime = performance.now();
      const step = (now) => {
        if (isDisposed || isSignedOut || audio.paused) {
          fadeRafRef.current = null;
          return;
        }
        const progress = Math.min(1, (now - startTime) / FADE_DURATION_MS);
        audio.volume = Number((TARGET_VOLUME * progress).toFixed(4));
        if (progress < 1) {
          fadeRafRef.current = requestAnimationFrame(step);
        } else {
          audio.volume = TARGET_VOLUME;
          fadeRafRef.current = null;
        }
      };
      fadeRafRef.current = requestAnimationFrame(step);
    };

    const detachUnlockListeners = () => {
      if (!unlockBound) return;
      unlockBound = false;
      window.removeEventListener('pointerdown', handleUserUnlock, true);
      window.removeEventListener('keydown', handleUserUnlock, true);
      window.removeEventListener('touchstart', handleUserUnlock, true);
    };

    const stopAndReset = () => {
      cancelFade();
      detachUnlockListeners();
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.volume = 0;
      } catch {
        // Ignore media teardown errors
      }
    };

    const tryStartPlayback = async () => {
      if (isDisposed || isSignedOut) return;
      if (!audio.paused) return;
      try {
        audio.volume = 0;
        await audio.play();
        detachUnlockListeners();
        fadeInVolume();
      } catch {
        // Browser autoplay policy blocked playback until first user gesture
        if (!unlockBound && !isDisposed && !isSignedOut) {
          unlockBound = true;
          window.addEventListener('pointerdown', handleUserUnlock, true);
          window.addEventListener('keydown', handleUserUnlock, true);
          window.addEventListener('touchstart', handleUserUnlock, true);
        }
      }
    };

    function handleUserUnlock() {
      if (isDisposed || isSignedOut) {
        detachUnlockListeners();
        return;
      }
      tryStartPlayback();
    }

    const initAudioForSession = async () => {
      if (!ENFORCE_AUTH) {
        await tryStartPlayback();
        return;
      }
      try {
        const { data } = await supabase.auth.getSession();
        if (!isDisposed && data?.session?.user) {
          await tryStartPlayback();
        }
      } catch {
        // Ignore auth check errors
      }
    };

    initAudioForSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') {
        isSignedOut = true;
        stopAndReset();
        return;
      }
      if (event === 'SIGNED_IN' && session?.user) {
        isSignedOut = false;
        tryStartPlayback();
      }
    });

    const handlePageHide = () => {
      stopAndReset();
    };
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);

    return () => {
      isDisposed = true;
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handlePageHide);
      if (authListener?.subscription) {
        authListener.subscription.unsubscribe();
      }
      stopAndReset();
      audio.src = '';
      audioRef.current = null;
    };
  }, []);

  return null;
}
