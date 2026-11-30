import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:4000';

const dashboardLatency = new Trend('cached_dashboard_duration', true);
const subeventsLatency = new Trend('uncached_subevents_duration', true);
const errorRate = new Rate('errors');

export const options = {
  stages: [
    { duration: '10s', target: 10 },
    { duration: '20s', target: 25 },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    cached_dashboard_duration: ['p(95)<300'],
    uncached_subevents_duration: ['p(95)<500'],
    errors: ['rate<0.01'],
  },
};

export function setup() {
  const unique = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const email = `k6_org_${unique}@iiita.ac.in`;
  const password = 'LoadTestPassword123!';

  const regRes = http.post(
    `${BASE_URL}/api/auth/register`,
    JSON.stringify({
      name: 'k6 Load Organizer',
      email,
      password,
      globalRole: 'organizer',
    }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  check(regRes, { 'setup register 201': r => r.status === 201 });
  const token = regRes.json('token');
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const evRes = http.post(
    `${BASE_URL}/api/events`,
    JSON.stringify({
      title: `k6 Benchmark Event ${unique}`,
      description: 'Automated load test benchmarking NodeCache vs uncached queries',
      venue: 'IIITA CC3',
      startDate: '2099-11-01',
      endDate: '2099-11-03',
    }),
    { headers }
  );

  check(evRes, { 'setup event 201': r => r.status === 201 });
  const eventId = evRes.json('id');

  for (let i = 1; i <= 5; i += 1) {
    http.post(
      `${BASE_URL}/api/events/${eventId}/subevents`,
      JSON.stringify({
        title: `Session ${i}`,
        date: '2099-11-01',
        startTime: '10:00',
        endTime: '11:00',
        assignedTeam: 'Tech Team',
      }),
      { headers }
    );
  }

  return { token, eventId };
}

export default function (data) {
  const headers = {
    Authorization: `Bearer ${data.token}`,
  };

  group('NodeCache-backed Dashboard Endpoint', () => {
    const res = http.get(`${BASE_URL}/api/events/${data.eventId}/dashboard`, { headers });
    dashboardLatency.add(res.timings.duration);
    const ok = check(res, {
      'dashboard status 200': r => r.status === 200,
      'dashboard has stats': r => r.json('stats.totalSubEvents') === 5,
    });
    errorRate.add(!ok);
  });

  group('Uncached SubEvents Endpoint', () => {
    const res = http.get(`${BASE_URL}/api/events/${data.eventId}/subevents`, { headers });
    subeventsLatency.add(res.timings.duration);
    const ok = check(res, {
      'subevents status 200': r => r.status === 200,
      'subevents count 5': r => Array.isArray(r.json()) && r.json().length === 5,
    });
    errorRate.add(!ok);
  });

  sleep(0.3);
}
