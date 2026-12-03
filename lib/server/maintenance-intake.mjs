// This bridge is compiled for one reviewed predecessor. Only recovery of a
// saved preparation uses the logical gate. Fresh writers see the physical gate.
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export function validPreparationBridge(bridge) {
  return !!bridge && digest(bridge.releaseId) && digest(bridge.predecessorPolicyHash) &&
    digest(bridge.registryHash) && Number.isSafeInteger(bridge.controlVersion) && bridge.controlVersion > 0;
}

export function pausedPreparationControl(bridge) {
  if (!validPreparationBridge(bridge)) throw Error('Unqualified preparation bridge');
  return {
    version: bridge.controlVersion, enabled: false,
    preparePause: bridge.releaseId, policyHash: bridge.predecessorPolicyHash,
  };
}

export function matchesPreparationPause(raw, bridge) {
  return validPreparationBridge(bridge) && !!raw && typeof raw === 'object' &&
    Object.keys(raw).length === 4 && raw.enabled === false &&
    raw.version === bridge.controlVersion && raw.preparePause === bridge.releaseId &&
    raw.policyHash === bridge.predecessorPolicyHash;
}

export function historicalActivationControl(raw, bridge) {
  return matchesPreparationPause(raw, bridge) ? {version: raw.version, enabled: true} : raw;
}

export function permitsFreshPreparation(raw, bridge) {
  return raw?.enabled === true && Object.keys(raw).length === 2 &&
    Number.isSafeInteger(raw.version) && raw.version > 0 &&
    !(validPreparationBridge(bridge) && raw.version === bridge.controlVersion);
}

export function savedActivationControl(raw, bridge, policy) {
  if (!validPreparationBridge(bridge) || policy?.selectionPolicyHash !== bridge.predecessorPolicyHash ||
      policy.registryHash !== bridge.registryHash) return raw;
  return historicalActivationControl(raw, bridge);
}

export function savedPreparationPolicy(current, context, bridge) {
  const saved = context.set.policy;
  if (validPreparationBridge(bridge) && context.control.version === bridge.controlVersion &&
      saved.selectionPolicyHash === bridge.predecessorPolicyHash &&
      saved.registryHash === bridge.registryHash && current.registryHash === bridge.registryHash) {
    return {...current, selectionPolicyHash: bridge.predecessorPolicyHash};
  }
  return current;
}
