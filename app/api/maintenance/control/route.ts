import {env} from 'cloudflare:workers';
import config from '@/firebase-applet-config.json';
import plan from '@/lib/server/maintenance-plan.json';
import bridge from '@/lib/server/maintenance-bridge.json';
import policy from '@/lib/server/round-creation-policy.json';
import catalog from '@/lib/server/content-release-plan.json';
import {firestoreStore, serviceAccountToken} from '@/lib/server/firestore-admin';
import {qualifyMaintenanceIndexes} from '@/lib/server/maintenance-indexes.mjs';
import {m4ReleaseBudget} from '@/lib/server/content-release-budget.mjs';
import {maintenanceOperator} from '@/lib/server/maintenance-operator.mjs';
import {maintenanceTransition, validateMaintenanceTransition} from '@/lib/server/maintenance-transition.mjs';

export const dynamic = 'force-dynamic';
export function POST(request: Request) {
  const identity = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!identity) return Response.json({error: 'Unavailable'}, {status: 404, headers: {'Cache-Control':'no-store'}});
  const token = () => serviceAccountToken(identity, config.projectId);
  return maintenanceOperator(request, {
    plan, planHash: env.MAINTENANCE_PLAN_SHA256, publicKey: env.MAINTENANCE_PUBLIC_KEY,
    expiresAt: env.MAINTENANCE_EXPIRES_AT, db: env.DB,
    target: {siteProjectId: m4ReleaseBudget.projectId, firestoreProjectId: config.projectId,
      firestoreDatabaseId: config.firestoreDatabaseId, d1Binding:'DB'},
    makeStore: (beforeRequest: NonNullable<Parameters<typeof firestoreStore>[4]>) => {
      const indexes: Partial<Record<'roundIntents'|'questionSets', string>> = {};
      const store = firestoreStore(config.projectId, config.firestoreDatabaseId, token, undefined, beforeRequest, indexes);
      const check = qualifyMaintenanceIndexes({projectId:config.projectId, databaseId:config.firestoreDatabaseId, token, beforeRequest});
      return {...store, async qualifyIndexes(time: number, expected?: Record<string,string>) {
        const result = await check(time, expected);
        Object.assign(indexes, result);
        return result;
      }};
    },
    validateTransition: (source: Parameters<typeof validateMaintenanceTransition>[0]) => validateMaintenanceTransition(source, {policy, catalog, bridge}),
    execute: maintenanceTransition({policy, catalog, bridge}),
  });
}
