import type { PublicStudyPath, PublicStudyTier, StudyLink } from './contracts';

type Group = { id: string; title: string; href: string; steps: number[] };
type Section = { title: string; href?: string; groups: Group[] };
export type StudyNavigation = { sections: Section[]; lessons: StudyLink[] };

// Share a single label and revision across every occurrence of a lesson. Only
// send navigation data to the browser, never objectives, hints or readiness text.
export function studyNavigation(paths: PublicStudyPath[], tiers: PublicStudyTier[]): StudyNavigation {
  const lessons: StudyLink[] = [];
  const indexes = new Map<string, number>();
  const remaining = new Map(paths.map(path => [path.id, path]));
  function group(path: PublicStudyPath, title = path.title): Group {
    remaining.delete(path.id);
    const steps = path.steps.map(({ id, title, revision, href }) => {
      if (!indexes.has(id)) {
        indexes.set(id, lessons.length);
        lessons.push({ id, title, revision, href: href.split('?')[0] });
      }
      return indexes.get(id)!;
    });
    return { id: path.id, title, href: path.href, steps };
  }

  const sections: Section[] = tiers.map(tier => ({
    title: tier.title,
    href: tier.href,
    groups: tier.topics.flatMap(topic => {
      const path = remaining.get(tier.id + '-' + topic.id);
      return path ? [group(path, topic.title)] : [];
    }),
  }));
  for (const path of paths) {
    if (path.kind === 'division') {
      sections.push({ title: path.title.split(':')[0], groups: [group(path)] });
    }
  }
  const foundations = paths.filter(path => path.kind === 'foundation');
  if (foundations.length) sections.push({ title: 'Foundations', groups: foundations.map(path => group(path)) });
  if (remaining.size) {
    sections.push({ title: 'Methods and connections', groups: [...remaining.values()].map(path => group(path)) });
  }
  return { sections, lessons };
}
