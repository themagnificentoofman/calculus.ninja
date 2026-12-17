import { env } from 'cloudflare:workers';
import config from '@/firebase-applet-config.json';
import { verifyFirebaseToken } from '@/lib/server/firebase-token.mjs';
import { firestoreStore, serviceAccountToken } from '@/lib/server/firestore-admin';
import { consumeMutationQuota } from '@/lib/server/quota';
import { studySearchIndex } from '@/lib/study/catalog';
import { createStudyApi, studyIndex } from '@/lib/server/study-api.mjs';

export const dynamic = 'force-dynamic';
let index: ReturnType<typeof studyIndex> | undefined;
export async function POST(request: Request) {
  const source = env.FIREBASE_SERVICE_ACCOUNT_JSON,
    db = env.DB;
  if (!source || !db) return Response.json({ error: 'Study progress is unavailable.' }, { status: 503 });
  return createStudyApi({
    verify: (token: string) => verifyFirebaseToken(token, config.projectId),
    quota: (uid: string) => consumeMutationQuota(db, 'study:' + uid),
    store: firestoreStore(config.projectId, config.firestoreDatabaseId, () =>
      serviceAccountToken(source, config.projectId)
    ),
    catalog: async () => (index ??= studyIndex(await studySearchIndex())),
  })(request);
}
