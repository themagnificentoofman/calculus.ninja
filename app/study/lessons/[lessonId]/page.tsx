import {StudyReaderLayout} from '@/components/study/StudyReaderLayout';
import {studyNavigation} from '@/lib/study/navigation';
import {env} from 'cloudflare:workers';
import {lessonPracticeAvailability} from '@/lib/server/study-practice-availability.mjs';
import {notFound} from 'next/navigation';
import {prerequisiteReturn, publicStudyLesson, studyPathIndex, studyPathPosition, studyTierIndex} from '@/lib/study/catalog';
import {StudyLessonReader} from '@/components/study/StudyLessonReader';

type Search = {path?: string; fromReadiness?: string; fromLesson?: string; fromPath?:string;syllabus?:string;result?:string;fromSection?:string};

export default async function StudyLessonPage({params, searchParams}: {
 params: Promise<{lessonId: string}>; searchParams: Promise<Search>;
}) {
 const [{lessonId}, query] = await Promise.all([params, searchParams]);
 const [lesson,paths,tiers] = await Promise.all([publicStudyLesson(lessonId),studyPathIndex(),studyTierIndex()]);
 if (!lesson) notFound();
 const [pathway, returnLesson] = await Promise.all([
   studyPathPosition(lessonId, query.path, paths), prerequisiteReturn(lessonId, query.fromLesson, query.fromPath,query.fromSection,query.syllabus,query.result),
 ]);
 const practiceFormats=await lessonPracticeAvailability(env.DB,lesson,pathway);
 return <StudyReaderLayout navigation={studyNavigation(paths,tiers)} lessonId={lesson.id} pathId={pathway?.id} syllabus={query.syllabus} result={query.result}>
   <StudyLessonReader lesson={lesson} pathway={pathway} returnLesson={returnLesson} practiceFormats={practiceFormats}
   syllabus={query.syllabus} result={query.result} fromReadiness={query.fromReadiness === '1'}/>
 </StudyReaderLayout>;
}
