export type RideAudience = 'customer' | 'driver' | 'office';

/** Plain status words for the customer, the driver, and the office. */
export function rideStatusLabel(status: string, audience: RideAudience, reason?: string | null): string {
  if (status === 'Searching for Driver' || status === 'No Driver Available') {
    return audience === 'customer' ? 'Waiting for the office' : 'Waiting for a driver';
  }
  if (
    status === 'Driver Assigned' ||
    status === 'Driver Accepted' ||
    status === 'Driver Arriving' ||
    status === 'Driver Arrived'
  ) {
    return audience === 'customer' ? 'Your driver is on the way' : 'Driver on the way';
  }
  if (status === 'Trip Started') {
    return audience === 'office' ? 'Customer picked up' : 'Ride started';
  }
  if (status === 'Trip Completed') return 'Ride finished';
  if (status === 'Cancelled') {
    if (reason && /didn.?t show/i.test(reason)) return "Customer didn't show up";
    if (reason && /customer canceled/i.test(reason)) return 'Customer canceled';
    return reason ? `Cancelled · ${reason}` : 'Cancelled';
  }
  return status;
}
