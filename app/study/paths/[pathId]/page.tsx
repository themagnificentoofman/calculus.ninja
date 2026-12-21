import {StudyReaderLayout} from '@/components/study/StudyReaderLayout';
import {studyNavigation} from '@/lib/study/navigation';
import {notFound} from 'next/navigation';
import {studyPathIndex,studyTierIndex} from '@/lib/study/catalog';
import {StudyPathReader} from '@/components/study/StudyPathReader';

export default async function Page({params}:{params:Promise<{pathId:string}>}){
 const {pathId}=await params;
 const [paths,tiers]=await Promise.all([studyPathIndex(),studyTierIndex()]);
 const path=paths.find(p=>p.id===pathId);
 if(!path)notFound();
 return <StudyReaderLayout navigation={studyNavigation(paths,tiers)} pathId={path.id}>
   <StudyPathReader path={path}/>
 </StudyReaderLayout>;
}
