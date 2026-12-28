/**
 * Validates required runtime secrets when the Node.js server starts (skipped
 * during static build phase) so misconfigured deployments fail closed at boot.
 * While no staff account exists, it also logs whether owner setup is possible,
 * never the setup code; starting never waits for that.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { assertAppSecret } = await import('@/lib/secret');
    assertAppSecret();
    const { announceStaffSetup } = await import('@/lib/server/staff-setup');
    void announceStaffSetup();
  }
}
