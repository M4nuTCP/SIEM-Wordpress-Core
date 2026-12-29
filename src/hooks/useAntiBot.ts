import { useState, useRef, useCallback, useEffect } from 'react';
import i18n from '@/i18n';

interface AntiBotState {
  failedAttempts: number;
  lockedUntil: number | null;
  showCaptcha: boolean;
  captchaQuestion: string;
  captchaAnswer: number;
  honeypotValue: string;
  formLoadedAt: number;
}

interface AntiBotResult {
  failedAttempts: number;
  isLockedOut: boolean;
  lockoutSecondsLeft: number;
  showCaptcha: boolean;
  captchaQuestion: string;
  captchaInput: string;
  setCaptchaInput: (v: string) => void;
  honeypotValue: string;
  setHoneypotValue: (v: string) => void;
  validate: () => string | null;
  recordFailure: () => void;
  recordSuccess: () => void;
  progressiveDelay: number;
  resetFormTimer: () => void;
}

const CAPTCHA_THRESHOLD = 3; // Show CAPTCHA after 3 failures
const LOCKOUT_THRESHOLD = 6; // Lock after 6 failures
const LOCKOUT_DURATION_BASE = 30; // 30 seconds base lockout
const MIN_SUBMIT_TIME_MS = 400; // Min time to fill form (anti-bot) - reduced to avoid false positives with autofill
const STORAGE_KEY = 'siemwp_login_protection';

function generateCaptcha(): { operation: string; answer: number } {
  const a = Math.floor(Math.random() * 20) + 1;
  const b = Math.floor(Math.random() * 20) + 1;
  const ops = [
    { symbol: '+', fn: (x: number, y: number) => x + y },
    { symbol: '-', fn: (x: number, y: number) => x - y },
  ];
  const op = ops[Math.floor(Math.random() * ops.length)];
  // Ensure no negative results for subtraction
  const x = op.symbol === '-' ? Math.max(a, b) : a;
  const y = op.symbol === '-' ? Math.min(a, b) : b;
  return {
    operation: `${x} ${op.symbol} ${y}`,
    answer: op.fn(x, y),
  };
}

function getStoredState(): { failedAttempts: number; lockedUntil: number | null } {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { failedAttempts: 0, lockedUntil: null };
    const parsed = JSON.parse(raw);
    // Clear expired lockouts
    if (parsed.lockedUntil && Date.now() > parsed.lockedUntil) {
      return { failedAttempts: parsed.failedAttempts, lockedUntil: null };
    }
    return parsed;
  } catch {
    return { failedAttempts: 0, lockedUntil: null };
  }
}

function saveState(failedAttempts: number, lockedUntil: number | null) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ failedAttempts, lockedUntil }));
}

export function useAntiBot(): AntiBotResult {
  const stored = getStoredState();
  const [failedAttempts, setFailedAttempts] = useState(stored.failedAttempts);
  const [lockedUntil, setLockedUntil] = useState<number | null>(stored.lockedUntil);
  const [captcha, setCaptcha] = useState(generateCaptcha);
  const [captchaInput, setCaptchaInput] = useState('');
  const honeypotRef = useRef('');
  const [honeypotValue, setHoneypotValueState] = useState('');
  const [lockoutSecondsLeft, setLockoutSecondsLeft] = useState(0);
  const formLoadedAt = useRef(Date.now());
  
  const setHoneypotValue = useCallback((v: string) => {
    honeypotRef.current = v;
    setHoneypotValueState(v);
  }, []);

  const showCaptcha = failedAttempts >= CAPTCHA_THRESHOLD;
  const isLockedOut = lockedUntil !== null && Date.now() < lockedUntil;

  // Countdown timer for lockout
  useEffect(() => {
    if (!lockedUntil) {
      setLockoutSecondsLeft(0);
      return;
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
      setLockoutSecondsLeft(remaining);
      if (remaining <= 0) {
        setLockedUntil(null);
        saveState(failedAttempts, null);
      }
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [lockedUntil, failedAttempts]);

  const validate = useCallback((): string | null => {
    // Check lockout
    if (lockedUntil && Date.now() < lockedUntil) {
      const secs = Math.ceil((lockedUntil - Date.now()) / 1000);
      return i18n.t('antibot.locked', { ns: 'auth', seconds: secs });
    }

    // Honeypot check (bots fill hidden fields) - use ref to avoid false positives from password managers
    if (honeypotRef.current && honeypotRef.current.length > 0) {
      return i18n.t('antibot.validation_error', { ns: 'auth' });
    }

    // Timing check (too fast = bot)
    const elapsed = Date.now() - formLoadedAt.current;
    if (elapsed < MIN_SUBMIT_TIME_MS) {
      return i18n.t('antibot.validation_error', { ns: 'auth' });
    }

    // CAPTCHA check
    if (showCaptcha) {
      const userAnswer = parseInt(captchaInput, 10);
      if (isNaN(userAnswer) || userAnswer !== captcha.answer) {
        // Regenerate captcha on wrong answer
        setCaptcha(generateCaptcha());
        setCaptchaInput('');
        return i18n.t('antibot.wrong_answer', { ns: 'auth' });
      }
    }

    return null;
  }, [lockedUntil, showCaptcha, captchaInput, captcha.answer]);

  const recordFailure = useCallback(() => {
    const newCount = failedAttempts + 1;
    setFailedAttempts(newCount);

    let newLockedUntil: number | null = null;
    if (newCount >= LOCKOUT_THRESHOLD) {
      // Progressive lockout: 30s, 60s, 120s, 240s...
      const multiplier = Math.pow(2, Math.floor((newCount - LOCKOUT_THRESHOLD) / 2));
      const duration = LOCKOUT_DURATION_BASE * multiplier * 1000;
      newLockedUntil = Date.now() + duration;
      setLockedUntil(newLockedUntil);
    }

    // Regenerate captcha
    setCaptcha(generateCaptcha());
    setCaptchaInput('');
    saveState(newCount, newLockedUntil);

    // Reset form load time
    formLoadedAt.current = Date.now();
  }, [failedAttempts]);

  const recordSuccess = useCallback(() => {
    setFailedAttempts(0);
    setLockedUntil(null);
    sessionStorage.removeItem(STORAGE_KEY);
  }, []);

  // Progressive delay: 0, 0, 0, 1s, 2s, 4s...
  const progressiveDelay = failedAttempts >= CAPTCHA_THRESHOLD
    ? Math.min(Math.pow(2, failedAttempts - CAPTCHA_THRESHOLD) * 1000, 16000)
    : 0;

  const resetFormTimer = useCallback(() => {
    formLoadedAt.current = Date.now();
  }, []);

  return {
    failedAttempts,
    isLockedOut,
    lockoutSecondsLeft,
    showCaptcha,
    captchaQuestion: i18n.t('antibot.captcha_question', { ns: 'auth', operation: captcha.operation }),
    captchaInput,
    setCaptchaInput,
    honeypotValue,
    setHoneypotValue,
    validate,
    recordFailure,
    recordSuccess,
    progressiveDelay,
    resetFormTimer,
  };
}
