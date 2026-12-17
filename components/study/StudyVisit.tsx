'use client';

import { useContext, useEffect, useRef } from 'react';
import { StudyLearnerContext } from '@/lib/study/learner-context';

import { studySignInReturn } from '@/lib/study/practice-link.mjs';

export function StudyVisit({ id }: { id: string }) {
  const { busy, save, state } = useContext(StudyLearnerContext);
  const last = useRef('');
  const ready = !!state && !busy;
  useEffect(() => {
    if (!ready) return;
    const visit = () => {
      const href =
        studySignInReturn(location.pathname + location.search + location.hash) ?? '/study/lessons/' + id;
      if (last.current === href) return;
      last.current = href;
      save({ action: 'visit', id, href });
    };
    visit();
    window.addEventListener('hashchange', visit);
    return () => window.removeEventListener('hashchange', visit);
  }, [id, ready, save]);
  return null;
}
