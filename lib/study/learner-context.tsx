'use client';
import { createContext } from 'react';

export type StudyState = {
  revision: number;
  visitVersion?: number;
  marks: Record<string, { value: string; version: number }>;
  recent: { id: string; href: string } | null;
  days: Record<string, Record<string, number[]>>;
  resources: string[];
};
type Learner = {
  state: StudyState | null;
  busy: boolean;
  save: (item: Record<string, unknown>) => void;
};
export const StudyLearnerContext = createContext<Learner>({ state: null, busy: true, save: () => {} });
