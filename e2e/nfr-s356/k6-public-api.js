/* global __ENV */
// Optional real load profile for an ISOLATED test environment only (k6 CLI required).
// Example: k6 run -e BASE_URL=http://localhost:5000 -e VUS=20 -e DURATION=10s e2e/nfr-s356/k6-public-api.js
// This measures public API response time; it is NOT a substitute for full 300-user user-journey load testing.
import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = { vus: Number(__ENV.VUS || 1), duration: __ENV.DURATION || '10s' };
const base = __ENV.BASE_URL || 'http://localhost:5000';
export default function () {
  const response = http.get(`${base}/api/public/projects`);
  check(response, { 'public projects responds 200': (r) => r.status === 200 });
  sleep(1);
}
