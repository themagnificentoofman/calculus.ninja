import {StudyReaderLayout} from '@/components/study/StudyReaderLayout';
import {studyNavigation} from '@/lib/study/navigation';
import {notFound} from 'next/navigation';
import {studyPathIndex,studyTierIndex} from '@/lib/study/catalog';
import {StudyTierReader} from '@/components/study/StudyTierReader';

export default async function StudyTierPage({params}:{params:Promise<{tierId:string}>}){
 const {tierId}=await params;
 const [paths,tiers]=await Promise.all([studyPathIndex(),studyTierIndex()]);
 const tier=tiers.find(t=>t.id===tierId);
 if(!tier)notFound();
 return <StudyReaderLayout navigation={studyNavigation(paths,tiers)} tierHref={tier.href}>
   <StudyTierReader tier={tier} navigation={tiers.map(({id,title,href})=>({id,title,href}))}/>
 </StudyReaderLayout>;
}
