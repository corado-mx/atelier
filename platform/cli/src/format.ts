// Human-readable formatters for Atelier Platform domain objects. Never renders secret values.

import type {
  Deployment,
  EndpointCheck,
  Environment,
  Flag,
  PlatformEvent,
  Release,
} from './domain.ts';

/**
 * Formats an endpoint probe result.
 * @param check Endpoint check.
 * @returns Short status text (e.g. `/ready ok (200)`).
 */
function formatCheck(check: EndpointCheck): string {
  const status = check.status === null ? 'unreachable' : String(check.status);
  return `${check.path} ${check.ok ? 'ok' : 'fail'} (${status})`;
}

/**
 * Formats a `Release` domain object for human output.
 * @param release The release.
 * @returns Single summary line.
 */
export function formatRelease(release: Release): string {
  const reqs = release.requirements.length > 0 ? release.requirements.join(',') : 'none';
  const secrets = release.secrets.length > 0 ? release.secrets.join(',') : 'none';
  return `Release ${release.app}@${release.version} digest=${release.digest} health=${release.health} ready=${release.ready} migrations=${release.migrations ? 'yes' : 'no'} requirements=${reqs} secrets=${secrets}`;
}

/**
 * Formats a `Deployment` domain object for human output.
 * @param deployment The deployment.
 * @returns Single summary line.
 */
export function formatDeployment(deployment: Deployment): string {
  const prev = deployment.previousDigest ?? 'none';
  const urlPart = deployment.url === '' ? '' : ` url=${deployment.url}`;
  return `Deployment ${deployment.id} [${deployment.status}] env=${deployment.env}${urlPart} health=${formatCheck(deployment.health)} ready=${formatCheck(deployment.ready)} previous=${prev}`;
}

/**
 * Formats a `Flag` domain object for human output.
 * @param flag The flag.
 * @returns Single summary line.
 */
export function formatFlag(flag: Flag): string {
  const audit = flag.audit === undefined ? '' : ` audit="${flag.audit}"`;
  return `Flag ${flag.name}=${flag.state} env=${flag.env} updated=${flag.updatedAt}${audit}`;
}

/**
 * Formats a `PlatformEvent` domain object for human output.
 * @param event The event.
 * @returns Single summary line.
 */
export function formatEvent(event: PlatformEvent): string {
  const reqs = event.requirements.length > 0 ? event.requirements.join(',') : 'none';
  const digest = event.digest ?? 'none';
  return `Event ${event.kind} id=${event.id} env=${event.env} digest=${digest} requirements=${reqs} time=${event.time}`;
}

/**
 * Formats an `Environment` domain object and its nested domain objects for human output.
 * @param environment The environment.
 * @returns Multi-line summary.
 */
export function formatEnvironment(environment: Environment): readonly string[] {
  const lines: string[] = [`Environment ${environment.name} [${environment.status}]`];
  if (environment.active === null) {
    lines.push('  Deployment none');
  } else {
    lines.push(`  ${formatRelease(environment.active.release)}`);
    lines.push(`  ${formatDeployment(environment.active)}`);
  }
  if (environment.previous !== null) {
    lines.push(`  Previous ${formatRelease(environment.previous)}`);
  }
  if (environment.migrationBarrier !== null) {
    lines.push(
      `  MigrationBarrier blocked since ${environment.migrationBarrier.releaseVersion} (${environment.migrationBarrier.digest})`,
    );
  }
  if (environment.flags.length === 0) {
    lines.push('  Flags none');
  } else {
    for (const flag of environment.flags) lines.push(`  ${formatFlag(flag)}`);
  }
  if (environment.recentEvents.length > 0) {
    const latest = environment.recentEvents.at(-1);
    if (latest !== undefined) lines.push(`  Latest ${formatEvent(latest)}`);
  }
  return lines;
}
