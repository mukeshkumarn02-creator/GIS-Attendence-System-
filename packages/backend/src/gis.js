/**
 * GPS / GIS Geofence math utilities (Haversine formula on WGS-84 mean Earth radius).
 */
const EARTH_RADIUS_METERS = 6371000;

function toRadians(deg) {
  return (deg * Math.PI) / 180;
}

function isValidCoordinate(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  return (
    Number.isFinite(la) &&
    Number.isFinite(ln) &&
    la >= -90 &&
    la <= 90 &&
    ln >= -180 &&
    ln <= 180
  );
}

function haversineDistanceMeters(lat1, lng1, lat2, lng2) {
  if (!isValidCoordinate(lat1, lng1) || !isValidCoordinate(lat2, lng2)) {
    throw new Error('Invalid GPS coordinates');
  }
  const phi1 = toRadians(Number(lat1));
  const phi2 = toRadians(Number(lat2));
  const dPhi = toRadians(Number(lat2) - Number(lat1));
  const dLambda = toRadians(Number(lng2) - Number(lng1));

  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) * Math.sin(dLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_METERS * c * 100) / 100;
}

/**
 * Evaluate a user's GPS reading against one or more active geofence zones.
 * Returns the nearest zone and whether the reading is inside & accurate enough.
 */
function evaluateGeofence(userLat, userLng, accuracyMeters, zones = []) {
  if (!isValidCoordinate(userLat, userLng)) {
    return {
      ok: false,
      reason: 'INVALID_COORDINATES',
      message: 'Valid GPS latitude and longitude are required.',
    };
  }
  const activeZones = zones.filter((z) => z && Number(z.active) !== 0);
  if (!activeZones.length) {
    return {
      ok: false,
      reason: 'NO_GEOFENCE_ZONE',
      message: 'No office GPS geofence zone configured yet. Ask your Admin to set the office location.',
    };
  }

  const acc = Number(accuracyMeters);
  const hasAccuracy = Number.isFinite(acc) && acc >= 0;

  let best = null;
  for (const zone of activeZones) {
    const distance = haversineDistanceMeters(userLat, userLng, zone.latitude, zone.longitude);
    const radius = Math.max(1, Number(zone.radius_meters || zone.radius || 100));
    const maxAcc = Math.max(10, Number(zone.max_accuracy_meters || zone.maxAccuracy || 100));
    const inside = distance <= radius;
    const accuracyOk = !hasAccuracy || acc <= maxAcc;

    const candidate = {
      zoneId: zone.id,
      zoneName: zone.name,
      distanceMeters: distance,
      radiusMeters: radius,
      maxAccuracyMeters: maxAcc,
      accuracyMeters: hasAccuracy ? acc : null,
      inside,
      accuracyOk,
      ok: inside && accuracyOk,
    };

    if (!best || (candidate.ok && !best.ok) || (candidate.ok === best.ok && candidate.distanceMeters < best.distanceMeters)) {
      best = candidate;
    }
  }

  if (!best.accuracyOk) {
    return {
      ...best,
      reason: 'LOW_GPS_ACCURACY',
      message: `GPS accuracy (${best.accuracyMeters}m) is weaker than allowed (${best.maxAccuracyMeters}m). Move to an open area and retry.`,
    };
  }

  if (!best.inside) {
    return {
      ...best,
      reason: 'OUTSIDE_GEOFENCE',
      message: `You are ${Math.round(best.distanceMeters)}m away from ${best.zoneName} (allowed radius: ${best.radiusMeters}m).`,
    };
  }

  return {
    ...best,
    reason: 'INSIDE_GEOFENCE',
    message: `Verified inside ${best.zoneName} (${Math.round(best.distanceMeters)}m from center).`,
  };
}

module.exports = {
  EARTH_RADIUS_METERS,
  isValidCoordinate,
  haversineDistanceMeters,
  evaluateGeofence,
};
