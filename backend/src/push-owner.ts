import { logJob } from './standard/jobs.js';

/**
 * A job has no signed-in user, so it sends to the owner's devices (OWNER_USER_ID, the owner's shared-auth user id, a
 * user step). Without it the jobs get no push channel and send nothing; one line says so and the app runs on.
 */
export function ownerPush<T extends object>(
  push: T | undefined,
  ownerUserId: string | undefined,
  log: typeof logJob = logJob,
): (T & { ownerUserId: string }) | undefined {
  if (!push) return undefined;
  const id = ownerUserId?.trim();
  if (!id) {
    log({
      level: 'warn',
      event: 'push_owner_missing',
      message: 'OWNER_USER_ID is not set: no push notification is sent by the jobs',
    });
    return undefined;
  }
  return { ...push, ownerUserId: id };
}
