import { SetMetadata } from '@nestjs/common';

export const SKIP_AUDIT_KEY = 'skipAudit';

/** Keeps an admin endpoint out of the generic activity log (e.g. raw image uploads). */
export const SkipAudit = () => SetMetadata(SKIP_AUDIT_KEY, true);
