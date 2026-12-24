'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { apiRequest } from '@/lib/game-session';
import { StudyLearnerContext, type StudyState } from '@/lib/study/learner-context';
import { useStudySignIn } from '@/lib/study/use-study-sign-in';
import { legacyStudy, legacyBatches, emptyStudy } from '@/lib/study/account.mjs';
import { dayKey } from '@/lib/study/dashboard.mjs';

export default function StudyLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  return (
    <StudySession key={user?.uid ?? ''} uid={user?.uid} loading={loading && !user}>
      {children}
    </StudySession>
  );
}

function StudySession({
  uid,
  loading,
  children,
}: {
  uid?: string;
  loading: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [state, setState] = useState<StudyState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const signIn = useStudySignIn(!uid);
  const current = useRef<StudyState | null>(null);
  const pending = useRef(false);
  const mounted = useRef(false);
  const migrated = useRef(false);

  const sync = useCallback(
    async (item?: Record<string, unknown>) => {
      if (!uid || pending.current || !mounted.current) return;
      pending.current = true;
      setBusy(true);
      setMessage('');
      try {
        let result;
        if (!migrated.current) {
          let rows: ReturnType<typeof legacyStudy> = [];
          try {
            rows = legacyStudy(window.localStorage, uid);
          } catch {
            /* Account access works without browser storage. */
          }
          for (const batch of legacyBatches(rows)) {
            if (!mounted.current) return;
            result = await apiRequest('study', { action: 'import', items: batch.map((r) => r.item) }, uid);
            if (!result.state || !Array.isArray(result.accepted)) throw Error();
            for (const index of result.accepted) {
              const row = batch[index];
              try {
                if (window.localStorage.getItem(row.key) === row.raw) window.localStorage.removeItem(row.key);
              } catch {
                /* A repeat import is safe. */
              }
            }
          }
          migrated.current = true;
        }
        if (!mounted.current) return;
        if (!result || item) result = await apiRequest('study', item ?? { action: 'load' }, uid);
        if (!mounted.current) return;
        const data = result.state;
        if (
          !Number.isSafeInteger(data?.revision) ||
          !data.marks ||
          !data.days ||
          data.revision < (current.current?.revision ?? 0)
        )
          throw Error();
        current.current = data;
        setState(data);
        if (result.conflict)
          setMessage(
            'Progress changed on another device. Check the latest progress before making another change.'
          );
      } catch {
        setMessage(
          item
            ? 'We couldn’t confirm your update. Reload progress before trying again.'
            : 'We couldn’t load your study progress.'
        );
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [uid]
  );

  useEffect(() => {
    mounted.current = true;
    const refresh = () => void sync();
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      mounted.current = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [sync, pathname]);
  const save = useCallback(
    (item: Record<string, unknown>) => {
      const data = current.current;
      if (!data) return;
      const version =
        item.action === 'visit' ? data.visitVersion : data.marks[String(item.resource)]?.version;
      void sync({ ...item, version: version ?? 0, date: dayKey(new Date()) });
    },
    [sync]
  );
  return (
    <StudyLearnerContext.Provider
      value={{ state: uid || loading ? state : emptyStudy(), busy: busy || !uid || !!message, save }}
    >
      {!loading && !uid && (
        <a className="block px-4 py-3 text-center text-emerald-300 underline" href={signIn}>
          Sign in to save your study progress
        </a>
      )}
      {message && (
        <div role="alert" className="sticky top-0 z-50 bg-zinc-900 px-4 py-2 text-center text-amber-100">
          {message}{' '}
          <button className="min-h-11 underline" onClick={() => void sync()}>
            Reload progress
          </button>
        </div>
      )}
      {children}
    </StudyLearnerContext.Provider>
  );
}
