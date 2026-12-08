import {notFound} from 'next/navigation';
import {EditorInspection} from '@/components/qa/EditorInspection';
import {GameProgressInspection} from '@/components/qa/GameProgressInspection';
export default function EditorQA(){if(process.env.NODE_ENV!=='development')notFound();return <><GameProgressInspection/><EditorInspection/></>;}
