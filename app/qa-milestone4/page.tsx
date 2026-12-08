import {notFound} from 'next/navigation';
import {EditorInspection} from '@/components/qa/EditorInspection';
import {GameProgressInspection} from '@/components/qa/GameProgressInspection';
import {SkipControlsInspection} from '@/components/qa/SkipControlsInspection';
export default function EditorQA(){if(process.env.NODE_ENV!=='development')notFound();return <><GameProgressInspection/><SkipControlsInspection/><EditorInspection/></>;}
