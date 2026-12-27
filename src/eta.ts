const SPEED_MPS = 5.5, ROAD_FACTOR = 1.3, PREP_SECONDS = 15 * 60;
export type Point = { lat: number; lng: number };

export function travelSeconds(a: Point, b: Point) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
  return (2 * 6371000 * Math.asin(Math.sqrt(h)) * ROAD_FACTOR) / SPEED_MPS;
}

export function etaSeconds(status: string, acceptedAt: Date | null, restaurant: Point | null, customer: Point | null, rider: Point | null) {
  if (status === "DELIVERED" || status === "CANCELLED" || !restaurant || !customer) return null;
  if (status === "PICKED_UP") return rider ? Math.round(travelSeconds(rider, customer)) : null;
  const elapsed = acceptedAt ? (Date.now() - acceptedAt.getTime()) / 1000 : 0;
  const prep = status === "READY" ? 0 : Math.max(120, PREP_SECONDS - elapsed);
  const toRestaurant = rider ? travelSeconds(rider, restaurant) : 300;
  return Math.round(Math.max(prep, toRestaurant) + travelSeconds(restaurant, customer));
}
