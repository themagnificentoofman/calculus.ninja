'use client';

import { useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { BookOpen, ChevronDown, ChevronsLeft, ChevronsRight, List, X } from 'lucide-react';
import { StudyLearnerContext } from '@/lib/study/learner-context';
import { studyStatuses } from '@/lib/study/marks.mjs';
import type { StudyNavigation } from '@/lib/study/navigation';
import { studySyllabusState, syllabusHref, withSyllabus } from '@/lib/study/syllabus.mjs';

type Location = {
  navigation: StudyNavigation;
  lessonId?: string;
  pathId?: string;
  tierHref?: string;
  syllabus?: string;
  result?: string;
};

const iconButton = 'size-11 shrink-0 place-items-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white';
const preference = 'calculus-ninja/study/sidebar-collapsed';

function savedPreference() {
  try {
    return sessionStorage.getItem(preference) === 'yes';
  } catch {
    return false;
  }
}
const noSubscription = () => () => {};
const expandedByDefault = () => false;

function PathGroup({ group, lessons, current, initialOpen, lessonId, syllabus, result }: {
  group: StudyNavigation['sections'][number]['groups'][number];
  lessons: StudyNavigation['lessons'];
  current: boolean;
  initialOpen: boolean;
} & Pick<Location, 'lessonId' | 'syllabus' | 'result'>) {
  const { state } = useContext(StudyLearnerContext);
  const [expanded, setExpanded] = useState(initialOpen);
  const filters = studySyllabusState(syllabus, result);
  return (
    <div className={`border-b border-zinc-800 ${current ? 'bg-[#181a20]' : ''}`}>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
        className="flex min-h-11 w-full items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-zinc-100 hover:bg-zinc-800">
        {group.title}<ChevronDown aria-hidden size={18} className={`shrink-0 text-zinc-400 ${expanded ? '' : '-rotate-90'}`}/>
      </button>
      {expanded && <ol className="pb-2">
        {[null, ...group.steps].map(index => {
          const lesson = index === null ? null : lessons[index];
          const active = current && (lesson ? lesson.id === lessonId : !lessonId);
          const mark = lesson && state?.marks[lesson.id + '@' + lesson.revision]?.value;
          const href = lesson
            ? withSyllabus(lesson.href + '?path=' + group.id, filters, result)
            : group.href;
          return (
            <li key={lesson?.id ?? group.href}
              className="relative before:pointer-events-none before:absolute before:inset-y-0 before:left-6 before:w-0.5 before:bg-emerald-400 first:before:top-1/2 last:before:bottom-1/2">
              <a href={href} aria-current={active ? 'page' : undefined}
                className="flex min-h-11 items-center gap-4 py-2 pl-[1.3125rem] pr-4 text-sm leading-5 text-zinc-400 hover:text-white aria-[current=page]:font-semibold aria-[current=page]:text-emerald-400">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-400"/>
                <span className="[overflow-wrap:anywhere]">
                  {lesson ? lesson.title : <>Pathway overview<span className="sr-only"> for {group.title}</span></>}
                  {mark && mark !== studyStatuses.module[0] && <span className="block text-xs font-normal text-zinc-300">{mark}</span>}
                </span>
              </a>
            </li>
          );
        })}
      </ol>}
    </div>
  );
}

function Contents({ navigation, lessonId, pathId, tierHref, syllabus, result, close, mobile }: Location & {
  close: () => void;
  mobile?: boolean;
}) {
  const { sections, lessons } = navigation;
  const [selected, select] = useState(() => Math.max(0, sections.findIndex(section =>
    (tierHref && section.href === tierHref) || section.groups.some(group => group.id === pathId)
  )));
  const section = sections[selected];
  const list = useRef<HTMLDivElement>(null);
  const viewingPath = section?.groups.some(group => group.id === pathId);

  useEffect(() => {
    // Scroll only the syllabus. A deep link may already have positioned the reader at an exercise.
    const panel = list.current;
    const active = panel?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!panel) return;
    if (!active) return;
    const reveal = () => {
      const rect = active.getBoundingClientRect();
      const top = rect.top - panel.getBoundingClientRect().top;
      if (top < 0 || top + rect.height > panel.clientHeight) {
        panel.scrollTop += top - (panel.clientHeight - rect.height) / 2;
      }
    };
    // The list can start hidden on phones or when a tab remembers a collapsed sidebar.
    const observer = new ResizeObserver(reveal);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [selected, pathId, lessonId]);

  return (
    <nav aria-label="Study Guide" data-link-style="control"
      className="flex h-full flex-col bg-[#111113] text-zinc-300 [&_:focus-visible]:outline-offset-[-3px]">
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <a href={syllabusHref(syllabus, result)} className="flex min-h-11 items-center gap-3 rounded-lg px-1 text-xl font-bold tracking-tight text-zinc-100 hover:text-emerald-300">
          <BookOpen aria-hidden size={26} className="shrink-0 text-emerald-400"/>Study Guide
        </a>
        <button type="button" className={`grid ${iconButton}`} onClick={close}
          aria-label={mobile ? 'Close study navigation' : 'Collapse study navigation'}>
          {mobile ? <X aria-hidden/> : <ChevronsLeft aria-hidden/>}
        </button>
      </div>
      {section && <>
        <div className="flex justify-center border-b border-zinc-800 px-3 py-2">
          <label className="relative flex min-h-11 max-w-full items-center rounded-lg hover:bg-zinc-800">
            <span aria-hidden className="flex items-center gap-2 px-3 text-center text-base font-medium">
              {section.title}<ChevronDown size={20} className="shrink-0 text-zinc-400"/>
            </span>
            <select aria-label="Study section" value={selected} onChange={event => select(Number(event.target.value))}
              className="absolute inset-0 size-full min-w-0 cursor-pointer appearance-none rounded-lg bg-transparent text-transparent">
              {sections.map((item, index) => <option key={item.title} className="bg-zinc-900 text-zinc-100" value={index}>{item.title}</option>)}
            </select>
          </label>
        </div>
        <div ref={list} key={section.title} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {section.href && <a href={section.href} aria-current={tierHref === section.href ? 'page' : undefined}
            className="flex min-h-11 items-center gap-2 border-b border-zinc-800 px-4 py-2 text-sm hover:bg-zinc-800 aria-[current=page]:font-semibold aria-[current=page]:text-emerald-400">
            <BookOpen aria-hidden size={16}/>{section.title} difficulty guide
          </a>}
          {section.groups.map((group, index) => (
            <PathGroup key={group.id} group={group} lessons={lessons} current={group.id === pathId}
              initialOpen={viewingPath ? group.id === pathId : index === 0}
              lessonId={lessonId} syllabus={syllabus} result={result}/>
          ))}
        </div>
      </>}
    </nav>
  );
}

export function StudyReaderLayout({ children, ...location }: Location & { children: ReactNode }) {
  const saved = useSyncExternalStore(noSubscription, savedPreference, expandedByDefault);
  const [override, setCollapsed] = useState<boolean>();
  const collapsed = override ?? saved;
  const [open, setOpen] = useState(false);
  const drawer = useRef<HTMLDialogElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const expand = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const wide = window.matchMedia('(min-width: 64rem)');
    const dismiss = () => { if (wide.matches) drawer.current?.close(); };
    wide.addEventListener('change', dismiss);
    return () => wide.removeEventListener('change', dismiss);
  }, []);

  useEffect(() => {
    if (!open) return;
    const dialog = drawer.current!;
    dialog.showModal();
    const previousGutter = document.documentElement.style.scrollbarGutter;
    document.documentElement.style.scrollbarGutter = 'stable';
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = previous;
      document.documentElement.style.scrollbarGutter = previousGutter;
    };
  }, [open]);

  useEffect(() => {
    // Hydration and math fonts can move a direct link behind the two sticky bars.
    // Stop following it as soon as the learner interacts or leaves the anchor.
    const hash = window.location.hash;
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (!hash || entry?.type !== 'navigate') return;
    const target = document.getElementById(hash.slice(1));
    const reader = target?.closest('main');
    if (!target || !reader) return;
    const controller = new AbortController();
    const observer = new ResizeObserver(() => {
      if (window.location.hash === hash) target.scrollIntoView({ block: 'start' });
    });
    observer.observe(reader);
    const timeout = window.setTimeout(stop, 5000);
    function stop() {
      observer.disconnect();
      controller.abort();
      window.clearTimeout(timeout);
    }
    for (const event of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'hashchange']) {
      window.addEventListener(event, stop, { signal: controller.signal, passive: true });
    }
    return stop;
  }, []);

  function toggle(hidden: boolean) {
    setCollapsed(hidden);
    try {
      sessionStorage.setItem(preference, hidden ? 'yes' : 'no');
    } catch { /* Keep the toggle usable for this page. */ }
    requestAnimationFrame(() => (hidden ? expand.current : sidebar.current?.querySelector('button'))?.focus());
  }

  return (
    <div className={collapsed ? '' : 'lg:pl-80'}>
      <aside ref={sidebar} className={collapsed ? 'hidden' : 'fixed bottom-0 left-0 top-[calc(4rem+1px)] z-20 hidden w-80 border-r border-zinc-800 lg:block'}>
        <Contents key={location.pathId ?? location.tierHref} {...location} close={() => toggle(true)}/>
      </aside>
      {collapsed && <button ref={expand} type="button" aria-label="Expand study navigation" onClick={() => toggle(false)}
        className={`${iconButton} fixed left-2 top-20 z-20 hidden border border-zinc-700 bg-zinc-950 lg:grid`}>
        <ChevronsRight aria-hidden/>
      </button>}
      <div className="sticky top-16 z-20 border-b border-zinc-800 bg-zinc-950 lg:hidden">
        <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className="flex min-h-11 w-full items-center gap-3 px-4 text-sm font-semibold text-zinc-200">
          <List size={20} aria-hidden className="text-emerald-400"/>Study navigation
        </button>
      </div>
      <dialog ref={drawer} aria-label="Study navigation" onClose={() => setOpen(false)}
        onClick={event => { if (event.target === event.currentTarget) drawer.current?.close(); }}
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-80 max-w-[calc(100%_-_2rem)] border-r border-zinc-800 bg-zinc-950 p-0 backdrop:bg-black/65">
        {open && <Contents {...location} mobile close={() => drawer.current?.close()}/>}
      </dialog>
      <div className="min-w-0 lg:px-6 max-lg:[&_[id]]:scroll-mt-32">{children}</div>
    </div>
  );
}
