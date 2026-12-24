export const minute = 60_000;
export const maxPhotoBytes = 8 * 1024 * 1024;
export const roles = ['citizen', 'response_team', 'admin'];
export const severities = ['low', 'moderate', 'severe', 'unknown'];
export const statuses = ['active', 'assigned', 'in_progress', 'awaiting_verification', 'needs_confirmation', 'stale', 'resolved', 'rejected'];

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function check(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function uuid(value, label = 'ID') {
  check(typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value), 400, `Invalid ${label}.`);
  return value;
}

export function textField(value, label, max, required = false) {
  if (value == null) value = '';
  check(typeof value === 'string', 400, `${label} must be text.`);
  const trimmed = value.trim().replace(/\s+/g, ' ');
  check((!required || trimmed.length > 0) && trimmed.length <= max, 400, `${label} must have ${required ? '1–' : 'at most '}${max} characters.`);
  return trimmed || null;
}

function numberField(value, label, low, high) {
  const present = typeof value === 'number' || (typeof value === 'string' && value.trim());
  const number = present ? Number(value) : NaN;
  check(Number.isFinite(number) && number >= low && number <= high, 400, `Provide valid ${label}.`);
  return number;
}

export function roadKey(name, direction = '') {
  if (!name) return null;
  const key = name.normalize('NFKC').toLowerCase()
    .replace(/\brd\b/g, 'road').replace(/\bst\b/g, 'street')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return key ? `${key}|${direction}` : null;
}

export function submissionFields(fields) {
  const latitude = numberField(fields.latitude, 'latitude', -90, 90);
  const longitude = numberField(fields.longitude, 'longitude', -180, 180);
  const accuracy = numberField(fields.gps_accuracy_m, 'GPS accuracy', 0, 100_000);
  const captured = textField(fields.client_capture_time, 'Capture time', 50);
  const captureTime = captured ? new Date(captured) : null;
  check(!captureTime || Number.isFinite(captureTime.valueOf()), 400, 'Provide a valid capture time.');
  return { latitude, longitude, accuracy, captureTime, requestId: uuid(fields.request_id, 'request ID') };
}

export function distanceMetres(a, b) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function freshness(last, now, config) {
  if (!last || now - new Date(last) >= config.staleMinutes * minute) return 'stale';
  if (now - new Date(last) >= config.confirmationMinutes * minute) return 'needs_confirmation';
  return 'recent';
}

export function effectiveStatus(workflow, last, now, config) {
  if (['awaiting_verification', 'resolved', 'rejected'].includes(workflow)) return workflow;
  if (!last) return workflow;
  const age = freshness(last, now, config);
  return age === 'recent' ? workflow : age;
}

export function chooseIncident(candidates, input, config) {
  if (input.accuracy > config.accuracy) return { reason: `GPS accuracy exceeds ${config.accuracy} m. Verify the location.` };
  const nearby = candidates.filter(row => distanceMetres(row, input) <= config.radius);
  const sameRoad = nearby.filter(row => input.key && row.road_key === input.key);
  if (sameRoad.length === 1) return { incident: sameRoad[0] };
  const ambiguous = nearby.some(row => {
    if (!input.key || !row.road_key) return true;
    const [road, side] = row.road_key.split('|');
    const [reportedRoad, reportedSide] = input.key.split('|');
    return road === reportedRoad && (!side || !reportedSide);
  });
  if (sameRoad.length > 1 || ambiguous) return { reason: 'Nearby reports may be on different roads or carriageways. Review the grouping.' };
  return {};
}
