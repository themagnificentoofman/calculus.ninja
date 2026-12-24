'use client';

import { useSyncExternalStore } from 'react';
import { studySignInReturn } from '@/lib/study/practice-link.mjs';

function subscribeStudyLocation(onChange: () => void) {
  const events = ['hashchange', 'popstate', 'study-syllabus-change'];
  for (const name of events) window.addEventListener(name, onChange);
  return () => {
    for (const name of events) window.removeEventListener(name, onChange);
  };
}
function currentSignInHref() {
  const here = window.location;
  const next = studySignInReturn(here.pathname + here.search + here.hash);
  return next ? '/auth?' + new URLSearchParams({ next }) : '/auth';
}
const ordinarySignInHref = () => '/auth';
const noLocationChanges = () => () => {};

export function useStudySignIn(inStudy: boolean) {
  return useSyncExternalStore(
    inStudy ? subscribeStudyLocation : noLocationChanges,
    inStudy ? currentSignInHref : ordinarySignInHref,
    ordinarySignInHref
  );
}
