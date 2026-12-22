/**
 * The ground draws after the other solid things (which keep renderOrder 0), and a car's cabin lid
 * (see carModel) between them: the lid, drawn after the car, hides the ground under it, so where
 * a car sinks into snow or sand the ground doesn't show inside its cabin.
 */
export const CABIN_LID_ORDER = 0.5;
export const GROUND_ORDER = 1;

/**
 * What lies see-through on the ground draws after everything solid, whatever its order, but among the
 * see-through things it counts: tracks in sand first, then fluid stains over them (a track pressed
 * across a stain doesn't paint it out), then what's in the air (0.5 and up).
 */
export const SAND_TRACKS_ORDER = 0;
export const STAINS_ORDER = 0.1;
