export const previewVersion = 'test-2026-12-v1';
export const previewTerms = [
  'Use only synthetic data and keep test credentials on your server. Revoke exposed keys promptly.',
  'Use the test endpoints for integration work. Respect rate limits and do not attempt to access other accounts.',
  'Test orders are simulated. They never deliver data or move real money. Access may be suspended for abuse.',
  'Mystery Hub records key events and limited request metadata for security and diagnostics.',
];
export const testRoot = '/api/developers/test/v1';
export const testFixtures = {
  ping: { environment: 'test', status: 'ok' },
  networks: { environment: 'test', networks: ['demo-north', 'demo-south'] },
  packages: {
    environment: 'test',
    packages: [
      { id: 'test_001', network: 'demo-north', allowance: '1 GB' },
      { id: 'test_002', network: 'demo-south', allowance: '2 GB' },
    ],
  },
};
export type DeveloperKey = {
  environment: string;
  id: string;
  label: string;
  prefix: string;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
};
export type DeveloperProfile = {
  id: string;
  name: string;
  contact: string;
  verified: boolean;
  verified_at: string | null;
  accepted_at: string | null;
  terms: string | null;
  suspended: boolean;
  active: boolean;
  admin: boolean;
  liveIssuance?: boolean;
  pending: boolean;
  sms: { available: boolean; resendIn: number; pending: boolean };
  keys: DeveloperKey[];
  activity: {
    environment: string;
    id: string;
    operation: string;
    duration_ms?: number;
    code?: string;
    order_id?: string;
    status: number;
    created_at: string;
    prefix: string;
  }[];
  events: { action: string; created_at: string; credential: string | null }[];
};
