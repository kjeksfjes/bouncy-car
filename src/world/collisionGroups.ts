/**
 * Rapier collision groups (memberships in the high 16 bits, the groups it meets in the low 16;
 * two colliders meet when each is in a group the other meets). Everything is in and meets every
 * group, except that a car's own body is only in CAR, and a part just come off a car meets
 * everything but CAR (see Debris.spawn): it starts out inside the car's boxes, and meeting them,
 * the two would be shoved apart, flinging the car.
 */
const ALL = 0xffff;
const CAR = 0x0002;

export const EVERYTHING = (ALL << 16) | ALL;
export const CAR_BODY = (CAR << 16) | ALL;
export const OFF_A_CAR = (ALL << 16) | (ALL & ~CAR);
